import { NextResponse } from 'next/server';
import { databaseConfigured } from '@/lib/database';
import { InputError } from '@/lib/auth-policy';
import { enforceSameOrigin , readLimitedJson } from '@/lib/http-security';
import { currentCustomer, clearSessionCookie } from '@/lib/customer-auth';
import { changePassword } from '@/lib/account-security';
export async function POST(request: Request) {
  const headers = { 'Cache-Control': 'no-store' };
  if (!databaseConfigured()) return NextResponse.json({ error: 'Accounts are unavailable.' }, { status: 503, headers });
  try {
    enforceSameOrigin(request);
    const current = await currentCustomer();
    if (!current) return NextResponse.json({ error: 'Sign in to change your password.' }, { status: 401, headers });
    const payload = await readLimitedJson(request);
    await changePassword(current.account.id, payload.currentPassword, payload.newPassword);
    const response = NextResponse.json({ changed: true, message: 'Password changed. All sessions were signed out.' }, { headers });
    clearSessionCookie(response);
    return response;
  } catch (error) {
    return NextResponse.json({
      error: error instanceof InputError ? error.message : 'This request could not be completed.',
    }, { status: error instanceof InputError ? error.status : 503, headers });
  }
}
