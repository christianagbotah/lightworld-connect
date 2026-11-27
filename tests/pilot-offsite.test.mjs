import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  BACKUP_DIRECTORY, ARCHIVE_PATTERN, STATUS_FILE, parsePilotOffsiteConfig,
  validateRemoteRepository, archiveTimestamp, selectFreshPilotArchive,
  isVerifiedReport,
} from '../ops/pilot-offsite-policy.mjs';

test('remote repository validator rejects local disks and untrusted loopback endpoints', () => {
  for (const uri of [
    '', '/var/backups', 'file:///backup', 'rest:http://backup.example/',
    'rest:https://127.0.0.1:8000/repo', 'sftp:root@localhost:/backup',
    'sftp:root@163.245.212.15:/backup', 'sftp:user@vps.lightworldtech.com:/data',
    's3:https://localhost:9000/bucket', 'rest:https://baduser:token@remote.example/',
    'sftp:user@anotheruser@remote.example:/repo', 'sftp:user:password@remote.example:/repo',
    's3:https://user:token@remote.example/bucket', 's3:region/path\nRESTIC_PASSWORD_FILE=x',
  ]) assert.throws(() => validateRemoteRepository(uri), /remote repository|required/);
  for (const uri of [
    'sftp:backup@independent.example:/secure/lwc',
    's3:s3.eu-west-1.amazonaws.com/a-private-bucket/lwc',
    'b2:a-separate-bucket:lwc', 'rest:https://backups.example.net/lwc',
  ]) assert.equal(validateRemoteRepository(uri),true);
});

test('offsite credential parser rejects duplicates, invalid keys, unsafe paths and no remote', () => {
  const valid='RESTIC_REPOSITORY=sftp:backup@independent.example:/secure/lwc\nRESTIC_PASSWORD_FILE=/etc/lightworld-connect/restic-secret\n';
  assert.equal(parsePilotOffsiteConfig(valid).RESTIC_PASSWORD_FILE,'/etc/lightworld-connect/restic-secret');
  assert.throws(()=>parsePilotOffsiteConfig('RESTIC_PASSWORD_FILE=/etc/secret'), /remote repository/);
  assert.throws(()=>parsePilotOffsiteConfig(valid+'RESTIC_REPOSITORY=sftp:other@host:/tmp\n'), /duplicated/);
  assert.throws(()=>parsePilotOffsiteConfig(valid+'EXFILTRATE_TO=/tmp/private\n'), /unapproved/);
  assert.throws(()=>parsePilotOffsiteConfig(valid.replace('/etc/lightworld-connect/restic-secret','relative-password')), /absolute/);
  assert.throws(()=>parsePilotOffsiteConfig(valid.replace('sftp:backup@independent.example:/secure/lwc','/mnt/backup')), /remote repository/);
});

test('archive selector uses only current, strictly timestamped pilot archive', () => {
  const now=Date.UTC(2026,10,25,14,0,0);
  const names=['lwc-pilot-20261125T123000Z.dump','lwc-pilot-20261125T114000Z.dump',
    'lwc-pilot-20261124T020000Z.dump','other-app-prod-20261125T133000Z.dump'];
  assert.equal(selectFreshPilotArchive(names,now),'lwc-pilot-20261125T123000Z.dump');
  assert.equal(archiveTimestamp('lwc-pilot-20261125T123000Z.dump'),Date.UTC(2026,10,25,12,30,0));
  assert.throws(()=>archiveTimestamp('lwc-pilot-20260230T190000Z.dump'), /Invalid/);
  assert.throws(()=>selectFreshPilotArchive(['lwc-pilot-20261123T123000Z.dump'],now), /stale/);
  assert.throws(()=>selectFreshPilotArchive(['lwc-pilot-20261125T180000Z.dump'],now), /stale/);
  assert.throws(()=>selectFreshPilotArchive(['irexpro-live.sql'],now), /No isolated/);
  assert.match(STATUS_FILE, /lightworld-connect-pilot-backups/);
  assert.equal(ARCHIVE_PATTERN.test('lwc-pilot-20261125T123000Z.dump'),true);
  assert.match(BACKUP_DIRECTORY,/pilot-backups$/);
});

test('offsite freshness requires a specific remote-restored checksum and recent evidence', () => {
  const now=Date.UTC(2026,10,25,14,0,0);
  const good={status:'offsite_restored_sha256_verified',
    verifiedAt:new Date(now-1_800_000).toISOString(),
    archive:'lwc-pilot-20261125T123000Z.dump',
    sha256:'f'.repeat(64),snapshotId:'a'.repeat(64)};
  assert.equal(isVerifiedReport(good,now),true);
  assert.equal(isVerifiedReport({...good,status:'local_backup_created'},now),false);
  assert.equal(isVerifiedReport({...good,sha256:'bad'},now),false);
  assert.equal(isVerifiedReport({...good,snapshotId:'bad'},now),false);
  assert.equal(isVerifiedReport({...good,verifiedAt:new Date(now-37*3600_000).toISOString()},now),false);
});

test('offsite CLI stays blocked when repository is unconfigured, without exporting credentials', () => {
  const tool=resolve(import.meta.dirname,'../ops/pilot-offsite.mjs');
  const result=spawnSync(process.execPath,[tool,'status'],{encoding:'utf8'});
  assert.equal(result.status,1);
  if (process.getuid?.() === 0) {
    assert.match(result.stdout,/BLOCKED: offsite restore not recently verified/);
  } else {
    // GitHub Actions runs without root; that must fail closed *before*
    // attempting to read private repository or backup credentials.
    assert.equal(result.stdout,'');
    assert.match(result.stderr,/BLOCKED: independent pilot offsite backup/);
  }
  const source=readFileSync(tool,'utf8');
  assert.match(source,/restic/);
  assert.match(source,/hashRestoredArchive/);
  assert.match(source,/rootOwnedPrivate/);
  assert.match(source,/process\.getuid/);
  assert.doesNotMatch(source,/execSync\(|\{\s*shell:\s*true/);
});
