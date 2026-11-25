#!/usr/bin/env node
// Fail-closed remote backup and independent restore verification for the
// *isolated* Lightworld Connect pilot PostgreSQL cluster, never other apps.
// No remote destination is configured by default; no auto-initialization.
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, lstatSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync, unlinkSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { join, basename } from 'node:path';
import {
  BACKUP_DIRECTORY, STATUS_FILE, isVerifiedReport,
  parsePilotOffsiteConfig, selectFreshPilotArchive,
} from './pilot-offsite-policy.mjs';

const CONFIG = '/etc/lightworld-connect/pilot-offsite.env';
const RECOVERY_ACK = '/etc/lightworld-connect/pilot-offsite-recovery-ack';
const RESTIC = '/usr/bin/restic';
const PG_RESTORE = '/usr/local/apps/pgsql18/bin/pg_restore';
const TAG = 'lightworld-connect-pilot';
const HOST = 'lightworld-connect-pilot';
const now = () => Date.now();

function fail(reason) { throw new Error(reason); }
function rootOwnedPrivate(path) {
  if (!path.startsWith('/') || !existsSync(path)) fail('Required private file is not configured.');
  const stats = lstatSync(path);
  if (!stats.isFile() || stats.isSymbolicLink() || stats.uid !== 0 || (stats.mode & 0o077)) {
    fail('Offsite credentials must be non-symlink root-owned files with mode 0600.');
  }
}
function readConfig() {
  rootOwnedPrivate(CONFIG);
  const cfg = parsePilotOffsiteConfig(readFileSync(CONFIG, 'utf8'));
  if (cfg.RESTIC_PASSWORD_FILE.startsWith('/home/lightworld/webapps') ||
      cfg.RESTIC_PASSWORD_FILE.startsWith(BACKUP_DIRECTORY)) {
    fail('Restic recovery password must never be kept with app code or database snapshots.');
  }
  rootOwnedPrivate(cfg.RESTIC_PASSWORD_FILE);
  if (!statSync(cfg.RESTIC_PASSWORD_FILE).size) fail('Restic recovery password file is empty.');
  // A VPS-only encryption key is not disaster recovery. A human operator must
  // separately acknowledge independent password custody before any upload.
  rootOwnedPrivate(RECOVERY_ACK);
  if (readFileSync(RECOVERY_ACK, 'utf8').trim() !== 'RECOVERY_PASSWORD_SAVED_OUTSIDE_VPS=yes') {
    fail('Off-VPS custody of the restic recovery password has not been acknowledged.');
  }
  if (!existsSync(RESTIC)) fail('Restic client is unavailable.');
  return { ...cfg, env: { ...process.env, ...cfg } };
}
function latestArchive() {
  const folder = lstatSync(BACKUP_DIRECTORY);
  if (folder.isSymbolicLink() || !folder.isDirectory() || (folder.mode & 0o007)) {
    fail('Pilot backup storage is not private.');
  }
  const name = selectFreshPilotArchive(readdirSync(BACKUP_DIRECTORY), now());
  const target = join(BACKUP_DIRECTORY, name);
  const stats = lstatSync(target);
  if (!stats.isFile() || stats.isSymbolicLink() || stats.size < 200 ||
      (stats.mode & 0o077)) fail('Pilot backup file is missing or insecure.');
  const check = spawnSync(PG_RESTORE, ['--list', target], { timeout: 25_000, stdio: 'ignore' });
  if (check.status !== 0) fail('Pilot backup did not pass PostgreSQL archive inspection.');
  return { target, name, bytes: stats.size };
}
function spawnChecked(command, args, env, timeoutMs=120_000, maxBytes=1_000_000) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', collected = 0, done = false;
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('error', () => { if (!done) { done=true; clearTimeout(timer); reject(new Error('Remote backup command could not start.')); } });
    child.stdout.on('data', chunk => {
      collected += chunk.length;
      if (collected > maxBytes) { child.kill('SIGKILL'); return; }
      output += chunk.toString('utf8');
    });
    child.stderr.on('data', () => {}); // no credential-bearing logs
    child.on('close', code => {
      clearTimeout(timer);
      if (done) return;
      done = true;
      if (code === 0 && collected <= maxBytes) resolve(output);
      else reject(new Error('Remote backup command did not complete securely.'));
    });
  });
}
async function hashFile(path) {
  const hash = createHash('sha256');
  let bytes=0;
  for await (const chunk of createReadStream(path)) { hash.update(chunk); bytes+=chunk.length; }
  return { digest:hash.digest('hex'), bytes };
}
async function hashRestoredArchive(snapshot, path, env, limit) {
  return new Promise((resolve,reject) => {
    const child = spawn(RESTIC, ['dump', snapshot, path], { env, stdio:['ignore','pipe','pipe'] });
    const hash=createHash('sha256');
    let bytes=0, done=false;
    const timer=setTimeout(() => child.kill('SIGKILL'),120_000);
    child.on('error', () => { if(!done){done=true;clearTimeout(timer);reject(new Error('Remote restore could not start.'));} });
    child.stdout.on('data',chunk => { bytes+=chunk.length; if(bytes>limit) child.kill('SIGKILL'); else hash.update(chunk); });
    child.stderr.on('data',()=>{}); // never echo remote config, account or tokens
    child.on('close', code => {
      clearTimeout(timer);
      if(done) return;
      done=true;
      if(code===0 && bytes<=limit) resolve({digest:hash.digest('hex'),bytes});
      else reject(new Error('Independent remote archive restore failed.'));
    });
  });
}
function loadReport() {
  if (!existsSync(STATUS_FILE)) return null;
  const data=lstatSync(STATUS_FILE);
  if (!data.isFile() || data.isSymbolicLink() || (data.mode&0o077) || data.size>8192) return null;
  try { return JSON.parse(readFileSync(STATUS_FILE,'utf8')); } catch { return null; }
}

async function run() {
  const command=process.argv[2] || 'status';
  if (!['status','preflight','sync'].includes(command) || process.argv.length>3) {
    fail('Usage: node ops/pilot-offsite.mjs [status|preflight|sync]');
  }
  if (process.getuid?.()!==0) fail('Only an authorized root operator can inspect offsite pilot recovery.');
  if (command==='status') {
    const verified=isVerifiedReport(loadReport(),now());
    console.log(verified ? 'PREVIOUS_REMOTE_RESTORE_PROOF_FRESH' : 'BLOCKED: offsite restore not recently verified');
    if (!verified) process.exitCode=1;
    return;
  }
  const cfg=readConfig();
  const local=latestArchive();
  // No repo creation or password reset: ownership of independent recovery
  // credentials and disaster recovery must be handled by the operator.
  await spawnChecked(RESTIC,['snapshots','--json','--latest','1'],cfg.env);
  console.log('REMOTE_REPOSITORY_AUTHENTICATED; isolated pilot archive validated');
  if(command==='preflight') return;

  const sha=await hashFile(local.target);
  await spawnChecked(RESTIC,['backup','--quiet','--tag',TAG,'--host',HOST,local.target],cfg.env,600_000,100_000);
  const raw=await spawnChecked(RESTIC,['snapshots','--json','--tag',TAG,'--host',HOST],cfg.env);
  const snapshots=JSON.parse(raw);
  const matched=snapshots.filter(s => Array.isArray(s.paths) && s.paths.includes(local.target) &&
    Array.isArray(s.tags) && s.tags.includes(TAG) && /^[a-f0-9]{8,64}$/.test(s.id || '') &&
    Date.parse(s.time) > now()-30*60_000).sort((a,b)=>Date.parse(b.time)-Date.parse(a.time));
  if (!matched.length) fail('Offsite snapshot for this exact pilot backup was not found.');
  const restored=await hashRestoredArchive(matched[0].id,local.target,cfg.env,sha.bytes+1);
  if (restored.bytes!==sha.bytes || restored.digest!==sha.digest) {
    fail('Remote-restored pilot archive differs from source: offsite recovery NOT certified.');
  }
  const report={
    status:'offsite_restored_sha256_verified',
    verifiedAt:new Date().toISOString(), archive:basename(local.target),
    sha256:sha.digest, bytes:sha.bytes, snapshotId:matched[0].id,
    scope:'isolated-lightworld-connect-pilot-only', note:'Full remote dump checksum verified; no database migration execution on remote',
  };
  const tmp=STATUS_FILE+'.pending-'+process.pid;
  writeFileSync(tmp,JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600});
  try { renameSync(tmp, STATUS_FILE); }
  finally { if (existsSync(tmp)) unlinkSync(tmp); }
  console.log('OFFSITE_REMOTE_RESTORE_VERIFIED; checksum matched; no credentials printed');
}
run().catch(() => {
  // Do not echo exceptions: cloud storage tools and file paths may contain secrets.
  console.error('BLOCKED: independent pilot offsite backup or restore verification failed.');
  process.exitCode=1;
});
