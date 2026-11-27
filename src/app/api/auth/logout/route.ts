import { NextResponse } from 'next/server';
import { currentCustomer, revokeSession, clearSessionCookie } from '@/lib/customer-auth';
import { databaseConfigured } from '@/lib/database';
import { InputError } from '@/lib/auth-policy';
import { enforceSameOrigin } from '@/lib/http-security';

export async function POST(request: Request) {
  try {
    enforceSameOrigin(request);
    if (databaseConfigured()) {
      const current = await currentCustomer();
      if (current) await revokeSession(current.tokenHash);
    }
    const response = NextResponse.json({ success: true }, { headers: { 'Cache-Control': 'no-store' } });
    clearSessionCookie(response);
    return response;
  } catch (error) {
    return NextResponse.json({ error: error instanceof InputError ? error.message : 'Unable to sign out.' }, {
      status: error instanceof InputError ? error.status : 503, headers: { 'Cache-Control': 'no-store' },
    });
  }
}
