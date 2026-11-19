import { NextResponse } from 'next/server';
import { currentCustomer } from '@/lib/customer-auth';
import { databaseConfigured } from '@/lib/database';
import { createSandboxIntent, listSandboxIntents } from '@/lib/sandbox-payments';
import { sandboxPaymentEnabled, sandboxRequestIsLoopback } from '@/lib/sandbox-signature';
import { enforceSameOrigin, readLimitedJson } from '@/lib/http-security';
import { InputError } from '@/lib/auth-policy';

const headers = { 'Cache-Control': 'no-store' };
function preflight(): NextResponse | null {
  if (!sandboxPaymentEnabled()) {
    return NextResponse.json({ error: 'Internal payment sandbox is disabled.' }, { status: 403, headers });
  }
  if (!databaseConfigured()) {
    return NextResponse.json({ error: 'Account database is unavailable.' }, { status: 503, headers });
  }
  return null;
}

export async function GET() {
  const denied = preflight();
  if (denied) return denied;
  try {
    const current = await currentCustomer();
    if (!current) return NextResponse.json({ error: 'Sign in to view sandbox checkouts.' }, { status: 401, headers });
    return NextResponse.json({
      testOnly: true, realPayment: false, checkouts: await listSandboxIntents(current.account.id,current.tokenHash),
    }, { headers });
  } catch {
    return NextResponse.json({ error: 'Unable to load internal sandbox checkouts.' }, { status: 503, headers });
  }
}

export async function POST(request: Request) {
  const denied = preflight();
  if (denied) return denied;
  try {
    enforceSameOrigin(request);
    if (!sandboxRequestIsLoopback(request.url)) throw new InputError('Sandbox requires loopback access.', 403);
    const current = await currentCustomer();
    if (!current) return NextResponse.json({ error: 'Sign in to start a sandbox checkout.' }, { status: 401, headers });
    if (!current.account.emailVerified) throw new InputError('Verify email before starting a sandbox checkout.', 403);
    const input = await readLimitedJson(request);
    const result = await createSandboxIntent(current.account.id,input);
    return NextResponse.json({
      ...result, testOnly: true, realPayment: false, entitlementIssued: false,
    }, { status: result.replayed ? 200 : 201, headers });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof InputError ? error.message : 'Unable to start sandbox checkout.',
    }, { status: error instanceof InputError ? error.status : 503, headers });
  }
}
