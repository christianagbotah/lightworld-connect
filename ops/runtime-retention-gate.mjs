#!/usr/bin/env node
// Read-only retention gate. No deletion, staging, deployment or database access.
// The deployment operator must hold the shared heavy-deploy lock for the entire
// capacity check, gate, artifact extraction, verification and atomic cutover.
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
const canonical = '/home/lightworld/webapps/lightworld-connect';
const managed = join(canonical, 'runtime-releases');
const legacy = join(canonical, '.next', 'standalone');
function checkDirectory(path) {
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.isSymbolicLink() || realpathSync(path) !== path)
    throw new Error('Unexpected directory or symbolic link: ' + path);
}
function checkManifest(path, expectedSha) {
  checkDirectory(path);
  const file = join(path, 'RELEASE_MANIFEST.json');
  if (!lstatSync(file).isFile() || lstatSync(file).isSymbolicLink())
    throw new Error('Unexpected manifest type: ' + path);
  const m = JSON.parse(readFileSync(file, 'utf8'));
  if (m.application !== 'lightworld-connect' || m.artifactKind !== 'development-demo-only' ||
      m.demoMode !== true || m.productionAllowed !== false || m.networkActivationAllowed !== false ||
      m.paymentCaptureAllowed !== false || m.esimDispatchAllowed !== false ||
      !/^[a-f0-9]{40}$/.test(m.sourceSha || '') || (expectedSha && expectedSha !== m.sourceSha))
    throw new Error('Unrecognized runtime provenance: ' + path);
  return m.sourceSha;
}
try {
  const action = process.argv[2] || 'audit';
  if (!['audit','prestage'].includes(action)) throw new Error('Expected audit or prestage');
  checkDirectory(canonical);
  const slots = [];
  if (existsSync(legacy)) slots.push({ path: legacy, sha: checkManifest(legacy) });
  if (existsSync(managed)) {
    checkDirectory(managed);
    for (const entry of readdirSync(managed)) {
      if (!/^[a-f0-9]{40}$/.test(entry)) throw new Error('Unknown managed runtime entry: ' + entry);
      const path = join(managed, entry);
      slots.push({ path, sha: checkManifest(path, entry) });
    }
  }
  const workingDirectory = execFileSync('systemctl', ['show','lightworld-connect-demo.service','-p','WorkingDirectory','--value'], {encoding:'utf8',timeout:5000}).trim();
  const active = slots.find(s => s.path === workingDirectory);
  if (!active) throw new Error('Active service path not in recognized runtime inventory');
  const state = execFileSync('systemctl', ['is-active','lightworld-connect-demo.service'], {encoding:'utf8',timeout:5000}).trim();
  if (state !== 'active') throw new Error('Demo service not active');
  if (slots.length > 2 || (action === 'prestage' && slots.length >= 2))
    throw new Error('Runtime slot limit reached; do not stage another copy. Verify remote recovery and explicitly retire a non-active rollback first.');
  console.log(JSON.stringify({ action, maxSlots:2, count:slots.length, active, slots, deletes:false }));
} catch(e) {
  console.error('Retention HOLD: ' + e.message);
  process.exitCode=10;
}
