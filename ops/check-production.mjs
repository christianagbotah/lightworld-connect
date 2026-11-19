#!/usr/bin/env node
// Read-only production preflight. Never provisions, charges or changes infrastructure.
import { providerStatus } from '../src/lib/provider-adapters.ts';

const checks = [];
function check(id, passed, reason) {
  checks.push({ id, passed: Boolean(passed), ...(passed ? {} : { blocker: reason }) });
}

const env = process.env;
const origin = (() => {
  try { return new URL(env.APP_ORIGIN || ''); } catch { return null; }
})();
const database = (() => {
  try { return new URL(env.DATABASE_URL || ''); } catch { return null; }
})();
const key = env.MFA_ENCRYPTION_KEY || '';
const keyBytes = /^[A-Za-z0-9_-]{43}$/.test(key) ? Buffer.from(key, 'base64url') : Buffer.alloc(0);

check('production_runtime', env.NODE_ENV === 'production', 'A production-specific runtime configuration is required.');
check('canonical_https_origin', Boolean(origin && origin.protocol === 'https:'
  && !['localhost','127.0.0.1'].includes(origin.hostname) && origin.pathname === '/' && !origin.username && !origin.password),
'APP_ORIGIN must be a canonical HTTPS origin outside loopback.');
check('demo_mode_disabled', env.NEXT_PUBLIC_DEMO_MODE === 'false',
  'Demo checkout and storefront simulation must be disabled for production.');
check('isolated_postgresql', Boolean(database && ['postgresql:','postgres:'].includes(database.protocol)
  && database.hostname !== 'localhost' && database.hostname !== '127.0.0.1'),
  'Require a dedicated, independently secured database rather than the shared development cluster.');
const readerDatabase = (() => {
  try { return new URL(env.LWC_TENANT_READER_DATABASE_URL || ''); } catch { return null; }
})();
check('separate_tenant_reader_login', Boolean(readerDatabase && database
  && ['postgres:','postgresql:'].includes(readerDatabase.protocol)
  && readerDatabase.hostname === database.hostname
  && readerDatabase.pathname === database.pathname
  && readerDatabase.username && readerDatabase.username !== database.username
  && readerDatabase.password && env.LWC_TENANT_READER_ROLE
  && decodeURIComponent(readerDatabase.username) === env.LWC_TENANT_READER_ROLE
  && env.LWC_TENANT_READER_DATABASE_URL !== env.DATABASE_URL),
  'Dedicated non-owner database reader credentials must be separate from the main connection.');
const profileWriterDatabase = (() => {
  try { return new URL(env.LWC_PROFILE_WRITER_DATABASE_URL || ''); } catch { return null; }
})();
check('separate_profile_writer_login', Boolean(profileWriterDatabase && database && readerDatabase
  && ['postgres:','postgresql:'].includes(profileWriterDatabase.protocol)
  && profileWriterDatabase.hostname === database.hostname
  && profileWriterDatabase.pathname === database.pathname
  && profileWriterDatabase.username && profileWriterDatabase.password
  && profileWriterDatabase.username !== database.username
  && profileWriterDatabase.username !== readerDatabase.username
  && env.LWC_PROFILE_WRITER_ROLE
  && decodeURIComponent(profileWriterDatabase.username) === env.LWC_PROFILE_WRITER_ROLE),
  'A separate, low-privilege profile writer login must execute the authenticated profile-update routine.');
check('mfa_secret_key', keyBytes.length === 32 && keyBytes.some((byte) => byte !== 0),
  'Set a unique, managed 256-bit MFA encryption key (never use the publicly known CI test key).');
check('smtp_delivery', env.SMTP_ENABLED === 'yes' && Boolean(env.SMTP_HOST && env.SMTP_PORT
  && env.SMTP_FROM && env.SMTP_USERNAME && env.SMTP_PASSWORD)
  && env.SMTP_ALLOW_INSECURE_LOOPBACK !== 'yes',
  'Configure authenticated, certificate-validated SMTP transport and verified sender.');
for (const provider of providerStatus) {
  check('provider:' + provider.name.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
    provider.status !== 'not_connected',
    provider.name + ' is not connected or independently verified.');
}
// Manual attestations must be integrated with the deployment governance workflow.
// These intentionally cannot be bypassed by arbitrary environment variables.
check('tenant_database_rls', false, 'App-scoped SQL is not a substitute for tenant RLS under a restricted DB role.');
check('signed_payment_reconciliation', false,
  'Do not process live funds until signed callbacks, ledger, refunds and provider reconciliation are independently tested.');
check('regulatory_commercial_approval', false,
  'Telecom, data-protection, wholesale and partner agreements require documented legal/regulatory sign-off.');
check('production_qa_and_recovery', false,
  'Dedicated hosting, backup/restore drills, performance tests, monitoring, incident response and independent pentest are incomplete.');

const report = {
  application: 'Lightworld Connect',
  ready: checks.every((item) => item.passed),
  passed: checks.filter((item) => item.passed).length,
  blocked: checks.filter((item) => !item.passed).length,
  checks,
};
if (process.argv.includes('--json')) process.stdout.write(JSON.stringify(report, null, 2) + '\n');
else {
  process.stdout.write('Lightworld Connect production preflight: ' + (report.ready ? 'PASS' : 'BLOCKED') + '\n');
  for (const item of checks) {
    process.stdout.write((item.passed ? '[OK] ' : '[BLOCKED] ') + item.id + (item.blocker ? ': ' + item.blocker : '') + '\n');
  }
}
if (!report.ready) process.exitCode = 1;
