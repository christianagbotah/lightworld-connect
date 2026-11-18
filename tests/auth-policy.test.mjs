import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeEmail, validatePassword, validateDisplayName, InputError } from '../src/lib/auth-policy.ts';
import { hashPassword, verifyPassword } from '../src/lib/password.ts';
import { enforceSameOrigin, readLimitedJson } from '../src/lib/http-security.ts';

test('email canonicalization and field validation', () => {
  assert.equal(normalizeEmail('  Person@Example.COM '), 'person@example.com');
  assert.throws(() => normalizeEmail('not-an-email'), InputError);
  assert.equal(validateDisplayName('  Jane   Doe '), 'Jane Doe');
  assert.throws(() => validateDisplayName('x'), InputError);
  assert.throws(() => validatePassword('short'), InputError);
  assert.equal(validatePassword('a longer passphrase 123'), 'a longer passphrase 123');
});

test('scrypt hashes use random salt, can be verified, and reject wrong passwords', async () => {
  const first = await hashPassword('familiar pear orbit 2026');
  const second = await hashPassword('familiar pear orbit 2026');
  assert.notEqual(first, second);
  assert.equal(await verifyPassword('familiar pear orbit 2026', first), true);
  assert.equal(await verifyPassword('incorrect 12345', first), false);
  assert.equal(await verifyPassword('anything', 'invalid'), false);
});

test('browser mutations reject missing or foreign origins', () => {
  const local = new Request('http://localhost:3000/api/account', { headers: { Origin: 'http://localhost:3000' } });
  enforceSameOrigin(local);
  const foreign = new Request('http://localhost:3000/api/account', { headers: { Origin: 'https://other.example' } });
  assert.throws(() => enforceSameOrigin(foreign), /Cross-origin/);
  assert.throws(() => enforceSameOrigin(new Request('http://localhost:3000/api/account')), /Cross-origin/);
});

test('body reader accepts JSON objects only and enforces a hard byte limit', async () => {
  const request = new Request('http://localhost:3000/api/account', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ displayName: 'Jane Doe' }),
  });
  assert.deepEqual(await readLimitedJson(request), { displayName: 'Jane Doe' });
  const huge = new Request('http://localhost:3000/api/account', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'A'.repeat(9000) }),
  });
  await assert.rejects(readLimitedJson(huge), /too large/);
  const array = new Request('http://localhost:3000/api/account', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '[]',
  });
  await assert.rejects(readLimitedJson(array), /Invalid JSON object/);
});
