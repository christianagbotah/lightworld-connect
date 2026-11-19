import { NextResponse } from 'next/server';
import { registerCustomer, setSessionCookie } from '@/lib/customer-auth';
import { databaseConfigured } from '@/lib/database';
import { InputError } from '@/lib/auth-policy';
import { enforceSameOrigin, readLimitedJson } from '@/lib/http-security';
import { dispatchVerificationEmail } from '@/lib/account-security';

export async function POST(request: Request) {
  if (!databaseConfigured()) return NextResponse.json({ error: 'Customer accounts are not enabled yet.' }, { status: 503 });
  try {
    enforceSameOrigin(request);
    const { account, token } = await registerCustomer(await readLimitedJson(request));
    let verificationEmailStatus: 'sent' | 'not_configured' | 'failed' = 'not_configured';
    try {
      verificationEmailStatus = await dispatchVerificationEmail(account.id, account.email) ? 'sent' : 'not_configured';
    } catch {
      // Account creation was committed; preserve access and allow authenticated resend.
      verificationEmailStatus = 'failed';
    }
    const response = NextResponse.json({
      account, mode: 'development', verificationEmailStatus,
      notice: 'Account created. Email verification is distinct from future regulated identity checks. No data access is activated.',
    }, {
      status: 201, headers: { 'Cache-Control': 'no-store' },
    });
    setSessionCookie(response, token);
    return response;
  } catch (error) {
    return NextResponse.json({ error: error instanceof InputError ? error.message : 'Unable to create account.' }, {
      status: error instanceof InputError ? error.status : 503, headers: { 'Cache-Control': 'no-store' },
    });
  }
}
