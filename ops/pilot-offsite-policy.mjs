import { basename } from 'node:path';

export const ARCHIVE_PATTERN = /^lwc-pilot-(\d{8})T(\d{6})Z\.dump$/;
export const BACKUP_DIRECTORY = '/var/lib/pgsql/lightworld-connect-pilot-backups';
export const STATUS_FILE = BACKUP_DIRECTORY + '/.offsite-verified.json';
const allowedConfig = new Set([
  'RESTIC_REPOSITORY', 'RESTIC_PASSWORD_FILE', 'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_DEFAULT_REGION',
  'B2_ACCOUNT_ID', 'B2_ACCOUNT_KEY', 'AZURE_ACCOUNT_NAME',
  'AZURE_ACCOUNT_KEY', 'GOOGLE_APPLICATION_CREDENTIALS',
]);

export function parsePilotOffsiteConfig(raw) {
  const result = {};
  for (const original of raw.split(/\r?\n/)) {
    const line = original.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (!match || !allowedConfig.has(match[1]) || match[1] in result) {
      throw new Error('Invalid, duplicated or unapproved pilot offsite setting.');
    }
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1,-1);
    if (!value || /[\r\n\0]/.test(value)) throw new Error('Empty or invalid offsite setting.');
    result[match[1]] = value;
  }
  validateRemoteRepository(result.RESTIC_REPOSITORY || '');
  if (!result.RESTIC_PASSWORD_FILE?.startsWith('/') ||
      result.RESTIC_PASSWORD_FILE.includes('..')) {
    throw new Error('Use a separate, absolute root-only restic password file.');
  }
  return result;
}

export function validateRemoteRepository(repo) {
  if (!/^(?:sftp:|s3:|b2:|azure:|gs:|swift:|rclone:|rest:https:\/\/)/.test(repo) ||
      repo.length > 1024 || /[\s\x00-\x1f]/.test(repo) ||
      /localhost|127\.0\.0\.1|\[::1\]|163\.245\.212\.15|vps\.lightworldtech\.com/i.test(repo) ||
      /^sftp:[^:@\s]+@[^:@\s]+@/i.test(repo) ||
      /^sftp:[^:@\s]+:[^@\s]+@/i.test(repo) ||
      /^(?:rest:|s3:|rclone:)https:\/\/[^/]*@/i.test(repo)) {
    throw new Error('A separate, authenticated remote repository is required.');
  }
  return true;
}

export function archiveTimestamp(name) {
  const match = ARCHIVE_PATTERN.exec(basename(name));
  if (!match) throw new Error('Not an isolated Lightworld Connect pilot archive.');
  const [y, m, d] = [Number(match[1].slice(0,4)), Number(match[1].slice(4,6)), Number(match[1].slice(6,8))];
  const [hh, mm, ss] = [Number(match[2].slice(0,2)), Number(match[2].slice(2,4)), Number(match[2].slice(4,6))];
  const time = Date.UTC(y,m-1,d,hh,mm,ss);
  if (new Date(time).toISOString() !==
      `${match[1].slice(0,4)}-${match[1].slice(4,6)}-${match[1].slice(6,8)}T${match[2].slice(0,2)}:${match[2].slice(2,4)}:${match[2].slice(4,6)}.000Z`) {
    throw new Error('Invalid pilot archive timestamp.');
  }
  return time;
}

export function selectFreshPilotArchive(names, nowMs, maxAgeHours=36) {
  const eligible = names.filter((name) => ARCHIVE_PATTERN.test(name)).sort().reverse();
  if (eligible.length === 0) throw new Error('No isolated pilot backup is available.');
  const chosen = eligible[0];
  const age = nowMs - archiveTimestamp(chosen);
  if (age < -5*60*1000 || age > maxAgeHours*3600*1000) {
    throw new Error('Latest local pilot backup is missing or stale.');
  }
  return chosen;
}

export function isVerifiedReport(report, nowMs, maxAgeHours=36) {
  if (!report || report.status !== 'offsite_restored_sha256_verified' ||
      !/^[a-f0-9]{64}$/.test(report.sha256 || '') ||
      !/^[a-f0-9]{8,64}$/.test(report.snapshotId || '') ||
      !ARCHIVE_PATTERN.test(report.archive || '')) return false;
  const at = Date.parse(report.verifiedAt);
  return Number.isFinite(at) && nowMs-at >= 0 && nowMs-at <= maxAgeHours*3600*1000;
}
