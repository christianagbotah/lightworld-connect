import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function mfaConfigured(): boolean {
  try { return Boolean(mfaKey()); } catch { return false; }
}

function mfaKey(): Buffer {
  const raw = process.env.MFA_ENCRYPTION_KEY;
  if (!raw || !/^[A-Za-z0-9_-]{43}$/.test(raw)) {
    throw new Error('MFA encryption key is missing or malformed. Configure a dedicated 256-bit key.');
  }
  const key = Buffer.from(raw, 'base64url');
  if (key.length !== 32) throw new Error('MFA encryption key must contain 32 random bytes.');
  return key;
}

export function encryptMfaSecret(secret: string): string {
  const key = mfaKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const payload = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), payload.toString('base64url')].join('.');
}

export function decryptMfaSecret(value: string): string {
  const parts = value.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('Invalid encrypted MFA secret.');
  const iv = Buffer.from(parts[1], 'base64url');
  const tag = Buffer.from(parts[2], 'base64url');
  const payload = Buffer.from(parts[3], 'base64url');
  if (iv.length !== 12 || tag.length !== 16 || payload.length === 0) throw new Error('Invalid encrypted MFA secret.');
  const decipher = createDecipheriv('aes-256-gcm', mfaKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(payload), decipher.final()]).toString('utf8');
}

function base32Encode(value: Buffer): string {
  let buffer = 0, bits = 0, result = '';
  for (const byte of value) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      result += ALPHABET[(buffer >>> bits) & 31];
    }
  }
  if (bits > 0) result += ALPHABET[(buffer << (5 - bits)) & 31];
  return result;
}

function base32Decode(raw: string): Buffer {
  if (!/^[A-Z2-7]{32}$/.test(raw)) throw new Error('Invalid MFA secret');
  let buffer = 0, bits = 0;
  const bytes: number[] = [];
  for (const letter of raw) {
    buffer = (buffer << 5) | ALPHABET.indexOf(letter);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >>> bits) & 255);
    }
  }
  return Buffer.from(bytes);
}

export function generateMfaSecret(): string {
  return base32Encode(randomBytes(20));
}

export function totpAt(secret: string, counter: number): string {
  if (!Number.isSafeInteger(counter) || counter < 0) throw new Error('Invalid OTP time counter');
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac('sha1', base32Decode(secret)).update(buffer).digest();
  const offset = digest[digest.length - 1] & 15;
  const value = (digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return value.toString().padStart(6, '0');
}

export function matchingTotpCounter(secret: string, rawCode: unknown, now = Date.now(), lastUsedCounter: number | null = null): number | null {
  if (typeof rawCode !== 'string' || !/^\d{6}$/.test(rawCode)) return null;
  const counter = Math.floor(now / 30_000);
  // Only one step on either side permits limited, standard clock skew.
  for (let step = counter - 1; step <= counter + 1; step++) {
    if (step < 0 || (lastUsedCounter !== null && step <= lastUsedCounter)) continue;
    if (timingSafeEqual(Buffer.from(totpAt(secret, step)), Buffer.from(rawCode))) return step;
  }
  return null;
}

export function mfaProvisioningUri(secret: string, email: string): string {
  const label = encodeURIComponent('Lightworld Connect:' + email);
  return 'otpauth://totp/' + label + '?secret=' + secret + '&issuer=' + encodeURIComponent('Lightworld Connect') + '&algorithm=SHA1&digits=6&period=30';
}
