import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { InputError } from '@/lib/auth-policy';
import { databaseConfigured } from '@/lib/database';
import { receiveSandboxEvent } from '@/lib/sandbox-payments';
import { validateSandboxEvent } from '@/lib/sandbox-policy';
import { sandboxPaymentEnabled, sandboxRequestIsLoopback, verifySandboxPayload } from '@/lib/sandbox-signature';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'no-store' };

async function limitedRawBody(request: Request): Promise<Buffer> {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    throw new InputError('Expected application/json.', 415);
  }
  const reader = request.body?.getReader();
  if (!reader) throw new InputError('A signed JSON event is required.');
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 8192) throw new InputError('Sandbox event body is too large.', 413);
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks.map((part) => Buffer.from(part)),bytes);
}

export async function POST(request: Request) {
  if (!sandboxPaymentEnabled()) {
    return NextResponse.json({ error: 'Internal sandbox webhook is disabled.' }, { status: 403, headers });
  }
  if (!databaseConfigured()) return NextResponse.json({ error: 'Sandbox database unavailable.' }, { status: 503, headers });
  if (!sandboxRequestIsLoopback(request.url)) {
    return NextResponse.json({ error: 'Internal sandbox is loopback-only.' }, { status: 403, headers });
  }
  try {
    const raw = await limitedRawBody(request);
    const valid = verifySandboxPayload(
      raw,
      request.headers.get('x-lwc-sandbox-timestamp'),
      request.headers.get('x-lwc-sandbox-signature'),
      process.env.PAYMENT_SANDBOX_SIGNING_KEY!,
    );
    if (!valid) return NextResponse.json({ error: 'Sandbox signature rejected.' }, { status: 401, headers });
    let payload: unknown;
    try { payload = JSON.parse(raw.toString('utf8')); }
    catch { throw new InputError('Invalid sandbox JSON.'); }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new InputError('Invalid sandbox event object.');
    }
    const event = validateSandboxEvent(payload as Record<string, unknown>);
    const hash = createHash('sha256').update(raw).digest('hex');
    const result = await receiveSandboxEvent(event,hash);
    return NextResponse.json({
      testOnly: true, realPayment: false, entitlementIssued: false, ...result,
    }, { status: 200, headers });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof InputError ? error.message : 'Sandbox event could not be processed.',
    }, { status: error instanceof InputError ? error.status : 503, headers });
  }
}
