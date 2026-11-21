import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * AES-256-GCM storage envelope for supplier-delivered eSIM activation secrets.
 *
 * This is an offline, provider-neutral building block only. It does not
 * provision eSIMs, authorize customer access, or expose an HTTP delivery path.
 * The caller must authenticate/authorize any eventual reveal, keep keys out
 * of the database and logs, and never log the returned plaintext.
 */
const MAGIC = Buffer.from('LWCESIM1', 'ascii');
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const MAX_SECRET_BYTES = 4096;
const KEY_ID_PATTERN = /^[a-zA-Z0-9_-]{1,32}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const REFERENCE_PATTERN = /^[a-zA-Z0-9._:/@-]{1,160}$/;

export type EsimActivationBinding = {
  entitlementId: string;
  supplierReference: string;
};

export type EsimActivationEnvelopeInfo = {
  format: 'LWCESIM1';
  keyId: string;
  ciphertextBytes: number;
};

function validateBinding(binding: EsimActivationBinding): Buffer {
  if (!binding || typeof binding.entitlementId !== 'string' ||
      !UUID_PATTERN.test(binding.entitlementId) ||
      typeof binding.supplierReference !== 'string' ||
      !REFERENCE_PATTERN.test(binding.supplierReference)) {
    throw new TypeError('Invalid eSIM activation context.');
  }
  // Array encoding prevents ambiguous separators and binds ciphertext to the
  // exact entitlement and provider-assigned reference.
  return Buffer.from(JSON.stringify([
    'lightworld-connect/esim-activation/v1',
    binding.entitlementId.toLowerCase(),
    binding.supplierReference,
  ]), 'utf8');
}

function validateKey(key: unknown): asserts key is Buffer {
  if (!Buffer.isBuffer(key) || key.length !== 32) {
    throw new TypeError('A 32-byte eSIM vault key is required.');
  }
}

function headerFor(keyId: string): Buffer {
  if (!KEY_ID_PATTERN.test(keyId)) {
    throw new TypeError('Invalid eSIM vault key identifier.');
  }
  const id = Buffer.from(keyId, 'ascii');
  return Buffer.concat([MAGIC, Buffer.from([id.length]), id]);
}

function parseEnvelope(value: unknown): {
  header: Buffer;
  nonce: Buffer;
  tag: Buffer;
  ciphertext: Buffer;
  keyId: string;
} {
  if (!Buffer.isBuffer(value) || value.length < MAGIC.length + 1 + 1 +
      NONCE_BYTES + TAG_BYTES + 1 ||
      !value.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new TypeError('Invalid eSIM activation envelope.');
  }
  const keyIdLength = value[MAGIC.length];
  const headerEnd = MAGIC.length + 1 + keyIdLength;
  if (keyIdLength < 1 || keyIdLength > 32 ||
      value.length <= headerEnd + NONCE_BYTES + TAG_BYTES) {
    throw new TypeError('Invalid eSIM activation envelope.');
  }
  const keyId = value.toString('ascii', MAGIC.length + 1, headerEnd);
  if (!KEY_ID_PATTERN.test(keyId) ||
      value.length - headerEnd - NONCE_BYTES - TAG_BYTES > MAX_SECRET_BYTES) {
    throw new TypeError('Invalid eSIM activation envelope.');
  }
  return {
    header: value.subarray(0, headerEnd),
    nonce: value.subarray(headerEnd, headerEnd + NONCE_BYTES),
    tag: value.subarray(headerEnd + NONCE_BYTES, headerEnd + NONCE_BYTES + TAG_BYTES),
    ciphertext: value.subarray(headerEnd + NONCE_BYTES + TAG_BYTES),
    keyId,
  };
}

export function sealEsimActivationData(
  secret: string,
  binding: EsimActivationBinding,
  keyId: string,
  key: Buffer,
): Buffer {
  validateKey(key);
  const context = validateBinding(binding);
  const header = headerFor(keyId);
  if (typeof secret !== 'string' || !secret ||
      /[\x00-\x1f\x7f\u2028\u2029]/u.test(secret)) {
    throw new TypeError('Invalid eSIM activation secret.');
  }
  const plaintext = Buffer.from(secret, 'utf8');
  if (plaintext.length > MAX_SECRET_BYTES) {
    throw new TypeError('Invalid eSIM activation secret.');
  }
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.concat([header, context]));
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  plaintext.fill(0);
  return Buffer.concat([header, nonce, tag, encrypted]);
}

/**
 * Only use after a separately authorized, audited, re-authenticated reveal.
 * Never serialize this return value into general account, admin, telemetry or
 * error responses. A changed entitlement/reference/key fails authentication.
 */
export function openEsimActivationData(
  envelope: Buffer,
  binding: EsimActivationBinding,
  keys: Readonly<Record<string, Buffer>>,
): string {
  const context = validateBinding(binding);
  const parsed = parseEnvelope(envelope);
  const key = keys && Object.hasOwn(keys, parsed.keyId) ? keys[parsed.keyId] : null;
  if (!key) {
    throw new TypeError('eSIM vault key unavailable.');
  }
  validateKey(key);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, parsed.nonce);
    decipher.setAAD(Buffer.concat([parsed.header, context]));
    decipher.setAuthTag(parsed.tag);
    const plaintext = Buffer.concat([
      decipher.update(parsed.ciphertext), decipher.final(),
    ]);
    const secret = new TextDecoder('utf-8', { fatal: true }).decode(plaintext);
    plaintext.fill(0);
    return secret;
  } catch {
    throw new TypeError('eSIM activation authentication failed.');
  }
}

export function inspectEsimActivationEnvelope(
  envelope: Buffer,
): EsimActivationEnvelopeInfo {
  const parsed = parseEnvelope(envelope);
  return {
    format: 'LWCESIM1',
    keyId: parsed.keyId,
    ciphertextBytes: parsed.ciphertext.length,
  };
}
