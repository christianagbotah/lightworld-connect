import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decryptMfaSecret, encryptMfaSecret, generateMfaSecret,
  matchingTotpCounter, mfaProvisioningUri, totpAt,
} from '../src/lib/mfa-crypto.ts';

const KEY = Buffer.from('local-ci-test-key-not-for-production', 'utf8').subarray(0, 32).toString('base64url');

test('TOTP implementation matches SHA-1 RFC 6238 reference vector (six digits)', () => {
  // RFC 6238's 8-digit SHA-1 TOTP is 94287082 at 59 seconds.
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  assert.equal(totpAt(secret, 1), '287082');
  assert.equal(matchingTotpCounter(secret, '287082', 59_000), 1);
  assert.equal(matchingTotpCounter(secret, '287082', 59_000, 1), null);
  assert.equal(matchingTotpCounter(secret, '287082', 59_000, 0), 1);
  assert.equal(matchingTotpCounter(secret, '28708', 59_000), null);
  assert.equal(matchingTotpCounter(secret, 'not-a-code', 59_000), null);
  assert.throws(() => totpAt('INCOMPLETE', 1), /Invalid MFA secret/);
});

test('TOTP enrollment key uses authenticated encryption and avoids raw secrets', () => {
  const previous = process.env.MFA_ENCRYPTION_KEY;
  process.env.MFA_ENCRYPTION_KEY = KEY;
  try {
    const secret = generateMfaSecret();
    assert.match(secret, /^[A-Z2-7]{32}$/);
    const cipher = encryptMfaSecret(secret);
    assert.match(cipher, /^v1\./);
    assert.ok(!cipher.includes(secret));
    assert.equal(decryptMfaSecret(cipher), secret);
    assert.notEqual(encryptMfaSecret(secret), cipher, 'Unique random IV per encryption');
    const parts = cipher.split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    assert.throws(() => decryptMfaSecret(parts.join('.')));
    const uri = mfaProvisioningUri(secret, 'person@example.invalid');
    assert.ok(uri.startsWith('otpauth://totp/'));
    assert.ok(uri.includes('secret=' + secret));
    assert.ok(uri.includes('issuer=Lightworld%20Connect'));
  } finally {
    if (previous === undefined) delete process.env.MFA_ENCRYPTION_KEY;
    else process.env.MFA_ENCRYPTION_KEY = previous;
  }
});
