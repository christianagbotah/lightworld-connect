import { NextResponse } from 'next/server';
import { currentCustomer } from '@/lib/customer-auth';
import { beginMfaSetup } from '@/lib/mfa-service';
import { databaseConfigured } from '@/lib/database';
import { enforceSameOrigin, readLimitedJson } from '@/lib/http-security';
import { InputError } from '@/lib/auth-policy';

export async function POST(request: Request) {
  const headers = { 'Cache-Control': 'no-store' };
  if (!databaseConfigured()) return NextResponse.json({ error: 'Accounts are not enabled.' }, { status: 503, headers });
  try {
    enforceSameOrigin(request);
    const customer = await currentCustomer();
    if (!customer) return NextResponse.json({ error: 'Sign in to configure an authenticator.' }, { status: 401, headers });
    const payload = await readLimitedJson(request);
    const result = await beginMfaSetup(customer.account.id, customer.account.email, payload.currentPassword);
    return NextResponse.json({ setup: result }, { headers });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof InputError ? error.message : 'Unable to start authenticator setup.',
    }, { status: error instanceof InputError ? error.status : 503, headers });
  }
}
