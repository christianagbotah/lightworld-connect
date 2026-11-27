import { createHmac, timingSafeEqual } from 'node:crypto';

const MAX_SKEW_SECONDS = 300;
const HEADER_PATTERN = /^[a-f0-9]{64}$/;

export function sandboxPaymentEnabled(): boolean {
  const origin = process.env.APP_ORIGIN;
  const key = process.env.PAYMENT_SANDBOX_SIGNING_KEY || '';
  if (process.env.NEXT_PUBLIC_DEMO_MODE !== 'true'
      || process.env.PAYMENT_SANDBOX_ENABLED !== 'yes'
      || process.env.PAYMENT_SANDBOX_LOOPBACK_ONLY !== 'yes'
      || !origin || key.length < 32) return false;
  try {
    const url = new URL(origin);
    return url.protocol === 'http:'
      && ['localhost','127.0.0.1'].includes(url.hostname)
      && url.pathname === '/'
      && !url.username && !url.password;
  } catch { return false; }
}

export function signSandboxPayload(raw: Buffer, unixSeconds: number, key: string): string {
  return createHmac('sha256',key).update(String(unixSeconds)).update('.').update(raw).digest('hex');
}

export function verifySandboxPayload(
  raw: Buffer, timestamp: string | null, signature: string | null,
  key: string, nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  if (!timestamp || !/^[0-9]{10}$/.test(timestamp) || !signature || !HEADER_PATTERN.test(signature)) return false;
  const sent = Number(timestamp);
  if (!Number.isSafeInteger(sent) || Math.abs(nowSeconds - sent) > MAX_SKEW_SECONDS) return false;
  const expected = signSandboxPayload(raw,sent,key);
  return timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(signature,'hex'));
}

// Next.js may normalize 127.0.0.1 to localhost while running on an
// explicit loopback hostname. The port and loopback network boundary matter,
// not which of the two loopback labels the framework uses.
export function sandboxRequestIsLoopback(rawUrl: string): boolean {
  if (!sandboxPaymentEnabled()) return false;
  try {
    const request = new URL(rawUrl);
    const configured = new URL(process.env.APP_ORIGIN!);
    return request.protocol === 'http:'
      && ['localhost','127.0.0.1'].includes(request.hostname)
      && request.port === configured.port
      && !request.username && !request.password;
  } catch {
    return false;
  }
}
