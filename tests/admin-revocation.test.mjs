import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

test('offline platform revocation requires its distinct operator, explicit gate and database', () => {
  const { DATABASE_URL: _db, LWC_ADMIN_EMAIL: _target, LWC_REVOKE_BY_EMAIL: _operator,
    LWC_ALLOW_ADMIN_REVOKE: _gate, ...env } = process.env;
  const run = (extra) => spawnSync(process.execPath, ['scripts/revoke-platform-admin.mjs'], {
    env: { ...env, ...extra },
    encoding: 'utf8', timeout: 5000,
  });
  const noGate = run({
    DATABASE_URL: 'postgresql://example.invalid/not-run',
    LWC_ADMIN_EMAIL: 'target@example.invalid', LWC_REVOKE_BY_EMAIL: 'operator@example.invalid',
  });
  assert.equal(noGate.status,1);
  assert.match(noGate.stderr,/Refusing platform revocation/);
  const selfRevoke = run({
    DATABASE_URL: 'postgresql://example.invalid/not-run',
    LWC_ADMIN_EMAIL: 'same@example.invalid', LWC_REVOKE_BY_EMAIL: 'same@example.invalid',
    LWC_ALLOW_ADMIN_REVOKE: 'I_UNDERSTAND_THIS_REVOKES_PLATFORM_ACCESS',
  });
  assert.equal(selfRevoke.status,1);
  assert.match(selfRevoke.stderr,/Refusing platform revocation/);
});
