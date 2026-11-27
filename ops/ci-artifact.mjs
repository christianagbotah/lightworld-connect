#!/usr/bin/env node
/**
 * Build and verify an immutable DEVELOPMENT-ONLY GitHub Actions artifact.
 * No remote transfer, deployment, deletion, migration or real provider access.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const app = 'lightworld-connect';
const kind = 'development-demo-only';
const root = process.cwd();
const outputDir = join(root, 'dist', 'ci-artifacts');

function assertSha(value) {
  if (!/^[a-f0-9]{40}$/.test(value || '')) throw new Error('Expected an exact 40-character Git commit SHA');
  return value;
}

export function safeArchivePath(member) {
  if (!member || member.startsWith('/') || member.includes('\\') || /[\x00-\x1f\x7f]/.test(member)) return false;
  const pieces = member.split('/');
  if (pieces.includes('..') || pieces.some((part) => part.startsWith('.env') || ['.git', '.ssh', '.npmrc'].includes(part))) return false;
  return true;
}

// Next.js can place traced dependency symlinks inside standalone. Only
// dereference those resolving to existing source files INSIDE this checkout.
export function validateSourceLinks(folder, checkoutRoot) {
  const checkout = realpathSync(checkoutRoot);
  const approvedRoot = checkout + sep;
  const ancestors = new Set();
  function walk(path) {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) {
      const target = realpathSync(path);
      if (!target.startsWith(approvedRoot)) {
        throw new Error('Standalone dependency link escapes approved checkout: ' + basename(path));
      }
      if (!safeArchivePath(relative(checkout, target))) {
        throw new Error('Disallowed dependency link target: ' + basename(path));
      }
      // A directory alias may conceal nested external or secret aliases.
      walk(target);
      return;
    }
    if (stat.isDirectory()) {
      const canonical = realpathSync(path);
      if (ancestors.has(canonical)) throw new Error('Cyclic source directory alias: ' + basename(path));
      ancestors.add(canonical);
      try {
        for (const entry of readdirSync(path, { withFileTypes: true })) {
          if (!safeArchivePath(entry.name)) throw new Error('Disallowed source entry: ' + entry.name);
          walk(join(path, entry.name));
        }
      } finally { ancestors.delete(canonical); }
    } else if (!stat.isFile()) throw new Error('Unsupported special source entry: ' + basename(path));
  }
  walk(folder);
}

/**
 * Next's output tracing may retain absolute links into checkout-local
 * node_modules. They would be broken and unsafe in a downloaded tarball.
 * Materialize only those checked, existing dependency targets; never follow
 * arbitrary links into /tmp, home directories, environment files or peers.
 */
export function materializeExternalBundleLinks(folder, bundleRoot, sourceRoot, depth = 0) {
  if (depth > 25) throw new Error('Excessive dependency-link nesting');
  const bundlePrefix = realpathSync(bundleRoot) + sep;
  const sourcePrefix = realpathSync(sourceRoot) + sep;
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (!safeArchivePath(entry.name)) throw new Error('Unsafe bundle entry: ' + entry.name);
    const full = join(folder, entry.name);
    const stat = lstatSync(full);
    if (stat.isSymbolicLink()) {
      const linked = readlinkSync(full);
      let target;
      try { target = realpathSync(full); } catch { throw new Error('Unresolved dependency alias: ' + entry.name); }
      if (!linked.startsWith('/') && target.startsWith(bundlePrefix)) continue;
      if (!target.startsWith(sourcePrefix)) throw new Error('Dependency alias points outside source checkout: ' + entry.name);
      const sourceRelative = relative(sourceRoot, target);
      const allowedDependencies = [
        'node_modules' + sep,
        '.next' + sep + 'standalone' + sep + 'node_modules' + sep,
        '.next' + sep + 'standalone' + sep + '.next' + sep + 'node_modules' + sep,
      ];
      if (!safeArchivePath(sourceRelative) || !allowedDependencies.some((prefix) => sourceRelative.startsWith(prefix))) {
        throw new Error('Dependency alias does not point to an approved module: ' + entry.name);
      }
      validateSourceLinks(target, sourceRoot);
      unlinkSync(full); // Only removes this disposable staging symlink.
      cpSync(target, full, { recursive: true, dereference: true, force: false });
      if (lstatSync(full).isDirectory()) materializeExternalBundleLinks(full, bundleRoot, sourceRoot, depth + 1);
      else if (!lstatSync(full).isFile()) throw new Error('Invalid copied dependency type: ' + entry.name);
    } else if (stat.isDirectory()) materializeExternalBundleLinks(full, bundleRoot, sourceRoot, depth + 1);
    else if (!stat.isFile()) throw new Error('Unsafe special file: ' + entry.name);
  }
}

export function validateBundledTree(folder, bundleRoot = folder) {
  const approvedRoot = realpathSync(bundleRoot) + sep;
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (!safeArchivePath(entry.name)) throw new Error('Disallowed artifact entry: ' + entry.name);
    const full = join(folder, entry.name);
    const stat = lstatSync(full);
    if (stat.isSymbolicLink()) {
      // Next.js traced module aliases (e.g. .next/node_modules/pg-*) are
      // legitimate only if their relative target resolves INSIDE the bundle.
      const linked = readlinkSync(full);
      let resolved;
      try { resolved = realpathSync(full); } catch { throw new Error('Broken bundle dependency link: ' + entry.name); }
      if (linked.startsWith('/') || !resolved.startsWith(approvedRoot)) {
        throw new Error('External or absolute bundle dependency link: ' + entry.name);
      }
    } else if (stat.isDirectory()) validateBundledTree(full, bundleRoot);
    else if (!stat.isFile()) throw new Error('Unsupported special artifact entry: ' + entry.name);
  }
}

function currentSha() {
  const gitSha = assertSha(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim());
  if (process.env.GITHUB_SHA && gitSha !== assertSha(process.env.GITHUB_SHA)) {
    throw new Error('Checked-out commit differs from GITHUB_SHA');
  }
  return gitSha;
}

function artifactPath(sha) {
  return join(outputDir, app + '-' + kind + '-' + sha.slice(0, 12) + '.tar.gz');
}

function hashFile(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

export function validateManifest(manifest, expectedSha) {
  if (!manifest || manifest.application !== app || manifest.artifactKind !== kind ||
      manifest.productionAllowed !== false || manifest.demoMode !== true ||
      manifest.networkActivationAllowed !== false || manifest.paymentCaptureAllowed !== false ||
      manifest.esimDispatchAllowed !== false || !/^[a-f0-9]{40}$/.test(manifest.sourceSha || '')) {
    throw new Error('Not an explicitly restricted development artifact');
  }
  if (expectedSha && manifest.sourceSha !== assertSha(expectedSha)) throw new Error('Artifact source SHA mismatch');
  return manifest;
}

function packageDevelopmentArtifact() {
  if (process.env.NEXT_PUBLIC_DEMO_MODE !== 'true') {
    throw new Error('Only NEXT_PUBLIC_DEMO_MODE=true can be packaged by this development-only job');
  }
  const sha = currentSha();
  const standalone = join(root, '.next', 'standalone');
  const staticFiles = join(root, '.next', 'static');
  if (!existsSync(join(standalone, 'server.js')) || !existsSync(join(standalone, '.next', 'server')) || !existsSync(staticFiles)) {
    throw new Error('Missing Next.js standalone server or static output; configure output: standalone and build first');
  }
  const staging = mkdtempSync(join(tmpdir(), 'lwc-ci-bundle-'));
  try {
    validateSourceLinks(standalone, root);
    cpSync(standalone, staging, { recursive: true, dereference: true, force: false });
    mkdirSync(join(staging, '.next'), { recursive: true });
    validateSourceLinks(staticFiles, root);
    cpSync(staticFiles, join(staging, '.next', 'static'), { recursive: true, dereference: true, force: false });
    if (existsSync(join(root, 'public'))) {
      validateSourceLinks(join(root, 'public'), root);
      cpSync(join(root, 'public'), join(staging, 'public'), { recursive: true, force: false });
    }
    const manifest = {
      schemaVersion: 1, application: app, artifactKind: kind, sourceSha: sha,
      demoMode: true, productionAllowed: false, networkActivationAllowed: false,
      paymentCaptureAllowed: false, esimDispatchAllowed: false,
    };
    writeFileSync(join(staging, 'RELEASE_MANIFEST.json'), JSON.stringify(manifest, null, 2) + '\n', { mode: 0o644 });
    materializeExternalBundleLinks(staging, staging, root);
    validateBundledTree(staging);
    mkdirSync(outputDir, { recursive: true });
    const archive = artifactPath(sha);
    execFileSync('tar', ['-czf', archive, '-C', staging, '.']);
    const digest = hashFile(archive);
    writeFileSync(archive + '.sha256', digest + '  ' + basename(archive) + '\n');
    writeFileSync(archive + '.manifest.json', JSON.stringify(manifest, null, 2) + '\n');
    process.stdout.write('DEVELOPMENT ONLY artifact created: ' + basename(archive) + '\nSHA256 ' + digest + '\n');
    return archive;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

function verifyDevelopmentArtifact(archive, expectedSha) {
  const checksum = readFileSync(archive + '.sha256', 'utf8').trim();
  const expectedLine = /^([a-f0-9]{64})  ([^\s]+)$/.exec(checksum);
  if (!expectedLine || expectedLine[2] !== basename(archive) || hashFile(archive) !== expectedLine[1]) {
    throw new Error('Archive checksum mismatch or malformed checksum file');
  }
  const listing = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 }).trim().split('\n');
  if (!listing.every(safeArchivePath) || !listing.includes('./server.js') ||
      !listing.some((file) => file.startsWith('./.next/server/')) ||
      !listing.some((file) => file.startsWith('./.next/static/'))) {
    throw new Error('Unsafe or incomplete standalone archive');
  }
  const embedded = JSON.parse(execFileSync('tar', ['-xzOf', archive, './RELEASE_MANIFEST.json'], { encoding: 'utf8' }));
  const sidecar = JSON.parse(readFileSync(archive + '.manifest.json', 'utf8'));
  validateManifest(embedded, expectedSha);
  if (JSON.stringify(embedded) !== JSON.stringify(sidecar)) throw new Error('Archive manifest and sidecar disagree');
  process.stdout.write('VERIFIED development-only artifact for ' + embedded.sourceSha +
    '\nNo production deployment, provider activation or payment authorization implied.\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const command = process.argv[2];
    if (command === 'package') packageDevelopmentArtifact();
    else if (command === 'verify') {
      const sha = process.env.GITHUB_SHA || (!process.argv[3] ? currentSha() : undefined);
      const archive = process.argv[3] ? resolve(process.argv[3]) : artifactPath(sha);
      verifyDevelopmentArtifact(archive, process.argv[4] || sha);
    } else throw new Error('Usage: node ops/ci-artifact.mjs package|verify [archive.tar.gz] [exact-source-sha]');
  } catch (error) {
    process.stderr.write('Artifact gate failed: ' + error.message + '\n');
    process.exitCode = 1;
  }
}
