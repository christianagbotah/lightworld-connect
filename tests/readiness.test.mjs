import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

test('production readiness refuses mock providers, missing approvals and CI-key bypasses', () => {
  const result = spawnSync(process.execPath, ['ops/check-production.mjs', '--json'], {
    encoding: 'utf8',
    timeout: 10_000,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      APP_ORIGIN: 'https://connect.example.com',
      NEXT_PUBLIC_DEMO_MODE: 'false',
      DATABASE_URL: 'postgresql://secret:super-private@example.com:5432/prod',
      MFA_ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      SMTP_ENABLED: 'yes', SMTP_HOST: 'smtp.example.com', SMTP_PORT: '587',
      SMTP_USERNAME: 'ci', SMTP_PASSWORD: 'ci-secret', SMTP_FROM: 'no-reply@example.com',
      SMTP_ALLOW_INSECURE_LOOPBACK: 'no',
    },
  });
  assert.equal(result.status, 1);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ready, false);
  assert.ok(report.blocked > 5);
  assert.ok(report.checks.some(c => c.id === 'tenant_database_rls' && !c.passed));
  assert.ok(report.checks.some(c => c.id === 'separate_tenant_reader_login' && !c.passed));
  assert.ok(report.checks.some(c => c.id === 'separate_profile_writer_login' && !c.passed));
  assert.ok(report.checks.some(c => c.id === 'mfa_secret_key' && !c.passed));
  assert.ok(report.checks.some(c => c.id.startsWith('provider:') && !c.passed));
  assert.ok(!result.stdout.includes('super-private'));
  assert.ok(!result.stdout.includes('ci-secret'));
});
