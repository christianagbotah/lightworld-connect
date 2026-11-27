import { randomBytes, scrypt as callbackScrypt, timingSafeEqual } from 'node:crypto';

const COST = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

async function derive(password: string, salt: Buffer): Promise<Buffer> {
  return await new Promise<Buffer>((resolve, reject) => {
    callbackScrypt(password, salt, 64, COST, (error, derived) => {
      if (error) reject(error);
      else resolve(derived);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(32);
  const digest = await derive(password, salt);
  return 'scrypt-v1$' + salt.toString('base64url') + '$' + digest.toString('base64url');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt-v1') return false;
  const salt = Buffer.from(parts[1], 'base64url');
  const expected = Buffer.from(parts[2], 'base64url');
  if (salt.length !== 32 || expected.length !== 64) return false;
  const derived = await derive(password, salt);
  return timingSafeEqual(derived, expected);
}

// A missing account still performs an expensive derivation to avoid simple timing leaks.
export async function spendPasswordWork(password: string): Promise<void> {
  await derive(password, Buffer.alloc(32));
}
