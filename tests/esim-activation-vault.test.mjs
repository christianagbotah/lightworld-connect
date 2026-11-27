import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  sealEsimActivationData as seal,
  openEsimActivationData as open,
  inspectEsimActivationEnvelope as inspect,
} from '../src/lib/esim-activation-vault.ts';

const binding = {
  entitlementId: randomUUID(),
  supplierReference: 'sandbox-supplier-ref.001',
};
const key1 = randomBytes(32);
const key2 = randomBytes(32);
const secret = 'LPA:1$consumer.example.invalid$ACTIVATION-SECRET-XYZ';

test('eSIM secrets are authenticated, bound, randomized and absent from stored bytes', () => {
  const first = seal(secret, binding, 'key_2026_1', key1);
  const second = seal(secret, binding, 'key_2026_1', key1);
  assert.ok(Buffer.isBuffer(first));
  assert.notDeepEqual(first, second, 'nonce must be fresh');
  assert.ok(!first.includes(Buffer.from(secret)));
  assert.equal(first.subarray(0, 8).toString(), 'LWCESIM1');
  assert.deepEqual(inspect(first), {
    format: 'LWCESIM1',
    keyId: 'key_2026_1',
    ciphertextBytes: Buffer.byteLength(secret),
  });
  assert.equal(open(first, binding, { key_2026_1: key1 }), secret);
  assert.equal(open(second, binding, { key_2026_1: key1 }), secret);
});

test('entitlement/reference/key rotation scope cannot be bypassed', () => {
  const before = seal(secret, binding, 'old', key1);
  const after = seal(secret, binding, 'new', key2);
  assert.equal(open(before, binding, { old: key1, new: key2 }), secret);
  assert.equal(open(after, binding, { old: key1, new: key2 }), secret);
  assert.throws(() => open(before, binding, { new: key2 }), /key unavailable/);
  assert.throws(() => open(before, binding, { old: key2 }), /authentication failed/);
  assert.throws(() => open(before, {
    ...binding, entitlementId: randomUUID(),
  }, { old: key1 }), /authentication failed/);
  assert.throws(() => open(before, {
    ...binding, supplierReference: 'sandbox-supplier-ref.002',
  }, { old: key1 }), /authentication failed/);
  assert.throws(() => open(before, binding, Object.create(null)), /key unavailable/);
});

test('ciphertext, tag, nonce, header and truncation are fail-closed', () => {
  const ciphertext = seal(secret, binding, 'k1', key1);
  const failures = [
    Buffer.alloc(0),
    Buffer.from('unversioned-provider-payload'),
    ciphertext.subarray(0, -1),
    ciphertext.subarray(0, 15),
  ];
  for (const tamperIndex of [0, 8, 9, 11, 24, ciphertext.length - 1]) {
    const mutated = Buffer.from(ciphertext);
    mutated[tamperIndex] ^= 0x01;
    failures.push(mutated);
  }
  for (const bad of failures) {
    assert.throws(() => open(bad, binding, { k1: key1 }));
  }
  assert.throws(() => inspect(Buffer.alloc(15)));
  assert.throws(() => open(ciphertext, binding, { k1: Buffer.alloc(31) }));
});

test('invalid keys, secret payloads and context are rejected without echoing secrets', () => {
  for (const bad of ['', 'bad\nline', 'abc\u2028break', 'a'.repeat(4097), null, 15]) {
    assert.throws(() => seal(bad, binding, 'key1', key1));
  }
  for (const bad of ['', '.bad!', 'x'.repeat(33)]) {
    assert.throws(() => seal(secret, binding, bad, key1));
  }
  for (const bad of [null, Buffer.alloc(31), 'not-a-key']) {
    assert.throws(() => seal(secret, binding, 'key', bad));
  }
  for (const bad of [
    { ...binding, entitlementId: 'not-a-uuid' },
    { ...binding, supplierReference: 'reference with spaces' },
    { ...binding, supplierReference: 'reference\nsecret' },
    { ...binding, supplierReference: '' },
  ]) {
    assert.throws(() => seal(secret, bad, 'key', key1));
  }
  try {
    open(seal(secret, binding, 'key', key1), binding, { key: key2 });
    assert.fail('should reject mismatched key');
  } catch (error) {
    assert.ok(!String(error).includes(secret));
    assert.ok(!String(error).includes(binding.supplierReference));
  }
});

test('the envelope does not represent activation, permission or paid provisioning', () => {
  const result = inspect(seal(secret, binding, 'k1', key1));
  assert.deepEqual(Object.keys(result).sort(),
    ['ciphertextBytes', 'format', 'keyId'].sort());
  assert.ok(!JSON.stringify(result).includes(secret));
  assert.ok(!Object.hasOwn(result, 'activated'));
  assert.ok(!Object.hasOwn(result, 'paid'));
});
