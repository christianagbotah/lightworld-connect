import { NextResponse } from 'next/server';
import { databaseConfigured } from '@/lib/database';
import { InputError } from '@/lib/auth-policy';
import { enforceSameOrigin, } from '@/lib/http-security';
import { currentCustomer } from '@/lib/customer-auth';
import { dispatchVerificationEmail } from '@/lib/account-security';
export async function POST(request: Request) {
  const headers = { 'Cache-Control': 'no-store' };
  if (!databaseConfigured()) return NextResponse.json({ error: 'Accounts are unavailable.' }, { status: 503, headers });
  try {
    enforceSameOrigin(request);
    const current = await currentCustomer();
    if (!current) return NextResponse.json({ error: 'Sign in to verify your email.' }, { status: 401, headers });
    if (current.account.emailVerified) return NextResponse.json({ sent: false, verified: true }, { headers });
    const sent = await dispatchVerificationEmail(current.account.id, current.account.email);
    if (!sent) return NextResponse.json({ error: 'Email delivery is not configured yet.' }, { status: 503, headers });
    return NextResponse.json({ sent: true }, { headers });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof InputError ? error.message : 'This request could not be completed.',
    }, { status: error instanceof InputError ? error.status : 503, headers });
  }
}
