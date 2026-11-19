import { NextResponse } from 'next/server';
import { currentCustomer } from '@/lib/customer-auth';
import { confirmMfaSetup } from '@/lib/mfa-service';
import { databaseConfigured } from '@/lib/database';
import { enforceSameOrigin, readLimitedJson } from '@/lib/http-security';
import { InputError } from '@/lib/auth-policy';

export async function POST(request: Request) {
  const headers = { 'Cache-Control': 'no-store' };
  if (!databaseConfigured()) return NextResponse.json({ error: 'Accounts are not enabled.' }, { status: 503, headers });
  try {
    enforceSameOrigin(request);
    const customer = await currentCustomer();
    if (!customer) return NextResponse.json({ error: 'Sign in to enable an authenticator.' }, { status: 401, headers });
    const payload = await readLimitedJson(request);
    const result = await confirmMfaSetup(customer.account.id, customer.tokenHash, payload.code);
    return NextResponse.json({ enabled: true, recoveryCodes: result.recoveryCodes }, { headers });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof InputError ? error.message : 'Unable to confirm authenticator.',
    }, { status: error instanceof InputError ? error.status : 503, headers });
  }
}
