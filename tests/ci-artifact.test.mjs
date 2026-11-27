import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { materializeExternalBundleLinks, safeArchivePath, validateBundledTree, validateManifest, validateSourceLinks } from '../ops/ci-artifact.mjs';

const sha = 'a'.repeat(40);
const manifest = {
  schemaVersion: 1, application: 'lightworld-connect',
  artifactKind: 'development-demo-only', sourceSha: sha,
  demoMode: true, productionAllowed: false, networkActivationAllowed: false,
  paymentCaptureAllowed: false, esimDispatchAllowed: false,
};

test('artifact path validation rejects traversal, absolute paths and secrets', () => {
  for (const name of ['../outside', './folder/../../outside', '/etc/passwd', './.env.local', './.git/config', './.npmrc', './.ssh/key', 'abc\\outside', 'abc\noutside', '']) {
    assert.equal(safeArchivePath(name), false, name);
  }
  for (const name of ['./', './server.js', './.next/server/app.js', './node_modules/next/package.json']) {
    assert.equal(safeArchivePath(name), true, name);
  }
});

test('artifact manifest is irrevocably development-only and tied to exact source', () => {
  assert.equal(validateManifest(manifest, sha).sourceSha, sha);
  for (const change of [
    { productionAllowed: true }, { demoMode: false }, { paymentCaptureAllowed: true },
    { esimDispatchAllowed: true }, { networkActivationAllowed: true },
    { artifactKind: 'production' }, { sourceSha: '../not-a-commit' },
  ]) assert.throws(() => validateManifest({ ...manifest, ...change }, sha));
  assert.throws(() => validateManifest(manifest, 'b'.repeat(40)), /mismatch/);
});


test('only checkout-local traced symlinks may be dereferenced', () => {
  const checkout = mkdtempSync(join(tmpdir(), 'lwc-source-link-test-'));
  const outside = mkdtempSync(join(tmpdir(), 'lwc-outside-link-test-'));
  try {
    mkdirSync(join(checkout, 'standalone'));
    mkdirSync(join(checkout, 'dependencies'));
    writeFileSync(join(checkout, 'dependencies', 'safe.js'), 'safe');
    writeFileSync(join(outside, 'secret.txt'), 'not for packaging');
    symlinkSync('../dependencies/safe.js', join(checkout, 'standalone', 'inside'));
    validateSourceLinks(join(checkout, 'standalone'), checkout);
    symlinkSync(join(outside, 'secret.txt'), join(checkout, 'standalone', 'outside'));
    assert.throws(() => validateSourceLinks(join(checkout, 'standalone'), checkout), /escapes approved checkout/);
  } finally {
    rmSync(checkout, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});


test('bundled relative aliases must resolve inside their own release directory', () => {
  const bundle = mkdtempSync(join(tmpdir(), 'lwc-bundle-links-'));
  const outside = mkdtempSync(join(tmpdir(), 'lwc-bundle-outside-'));
  try {
    writeFileSync(join(bundle, 'real.js'), 'safe');
    symlinkSync('real.js', join(bundle, 'alias.js'));
    validateBundledTree(bundle);
    writeFileSync(join(outside, 'secrets.txt'), 'not packageable');
    symlinkSync(join(outside, 'secrets.txt'), join(bundle, 'external'));
    assert.throws(() => validateBundledTree(bundle), /External or absolute bundle dependency link/);
  } finally {
    rmSync(bundle, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});


test('trusted checkout module aliases are copied into the bundle without outside links', () => {
  const checkout = mkdtempSync(join(tmpdir(), 'lwc-checked-modules-'));
  const bundle = mkdtempSync(join(tmpdir(), 'lwc-output-modules-'));
  try {
    mkdirSync(join(checkout, 'node_modules', 'pg'), { recursive: true });
    writeFileSync(join(checkout, 'node_modules', 'pg', 'index.js'), 'no secrets');
    mkdirSync(join(bundle, '.next', 'node_modules'), { recursive: true });
    const alias = join(bundle, '.next', 'node_modules', 'pg-12345');
    symlinkSync(join(checkout, 'node_modules', 'pg'), alias);
    materializeExternalBundleLinks(bundle, bundle, checkout);
    assert.equal(lstatSync(alias).isDirectory(), true, 'external symlink becomes a real directory');
    validateBundledTree(bundle);
  } finally {
    rmSync(checkout, { recursive: true, force: true });
    rmSync(bundle, { recursive: true, force: true });
  }
});

test('CLI verification accepts matching synthetic bundle and rejects tampering', () => {
  const working = mkdtempSync(join(tmpdir(), 'lwc-artifact-test-'));
  const bundle = join(working, 'bundle');
  const archive = join(working, 'fixture.tar.gz');
  try {
    mkdirSync(join(bundle, '.next', 'server'), { recursive: true });
    mkdirSync(join(bundle, '.next', 'static'), { recursive: true });
    writeFileSync(join(bundle, 'server.js'), 'fixture only');
    writeFileSync(join(bundle, '.next', 'server', 'route.js'), 'fixture only');
    writeFileSync(join(bundle, '.next', 'static', 'app.js'), 'fixture only');
    writeFileSync(join(bundle, 'RELEASE_MANIFEST.json'), JSON.stringify(manifest));
    execFileSync('tar', ['-czf', archive, '-C', bundle, '.']);
    const checksum = createHash('sha256').update(readFileSync(archive)).digest('hex');
    writeFileSync(archive + '.sha256', checksum + '  fixture.tar.gz\n');
    writeFileSync(archive + '.manifest.json', JSON.stringify(manifest));
    const cli = resolve('ops/ci-artifact.mjs');
    const verify = (targetSha = sha) => spawnSync(process.execPath, [cli, 'verify', archive, targetSha], { encoding: 'utf8' });
    assert.equal(verify().status, 0, verify().stderr);
    assert.notEqual(verify('b'.repeat(40)).status, 0, 'wrong expected source');
    writeFileSync(archive, 'untrusted modification', { flag: 'a' });
    assert.notEqual(verify().status, 0, 'checksum detects modified archive');
  } finally {
    rmSync(working, { recursive: true, force: true });
  }
});

test('directory aliases cannot conceal nested external links, secret targets or cycles', () => {
  const checkout=mkdtempSync(join(tmpdir(),'lwc-nested-links-'));
  const outside=mkdtempSync(join(tmpdir(),'lwc-external-links-'));
  try {
    const standalone=join(checkout,'standalone');
    const module=join(checkout,'node_modules','fixture');
    mkdirSync(standalone);
    mkdirSync(module,{recursive:true});
    writeFileSync(join(module,'index.js'),'safe');
    writeFileSync(join(checkout,'.env.local'),'fixture secret');
    writeFileSync(join(outside,'private.txt'),'fixture external');
    symlinkSync(module,join(standalone,'fixture'));
    validateSourceLinks(standalone,checkout);
    const alias=join(module,'hidden');
    symlinkSync(join(outside,'private.txt'),alias);
    assert.throws(()=>validateSourceLinks(standalone,checkout),/escapes approved checkout/);
    rmSync(alias);
    symlinkSync(join(checkout,'.env.local'),alias);
    assert.throws(()=>validateSourceLinks(standalone,checkout),/Disallowed dependency link target/);
    rmSync(alias);
    symlinkSync(module,alias);
    assert.throws(()=>validateSourceLinks(standalone,checkout),/Cyclic source directory alias/);
  } finally {
    rmSync(checkout,{recursive:true,force:true});
    rmSync(outside,{recursive:true,force:true});
  }
});
