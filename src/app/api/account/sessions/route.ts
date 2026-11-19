import { NextResponse } from 'next/server';
import { currentCustomer, clearSessionCookie } from '@/lib/customer-auth';
import { databaseConfigured } from '@/lib/database';
import { listCustomerSessions, revokeCustomerSessions } from '@/lib/session-management';
import { InputError } from '@/lib/auth-policy';
import { enforceSameOrigin, readLimitedJson } from '@/lib/http-security';

const headers = { 'Cache-Control': 'no-store' };

export async function GET() {
  if (!databaseConfigured()) return NextResponse.json({ error: 'Accounts are unavailable.' }, { status: 503, headers });
  try {
    const current = await currentCustomer();
    if (!current) return NextResponse.json({ error: 'Sign in to view sessions.' }, { status: 401, headers });
    return NextResponse.json({ sessions: await listCustomerSessions(current.account.id,current.tokenHash) }, { headers });
  } catch {
    return NextResponse.json({ error: 'Unable to load sessions.' }, { status: 503, headers });
  }
}

export async function POST(request: Request) {
  if (!databaseConfigured()) return NextResponse.json({ error: 'Accounts are unavailable.' }, { status: 503, headers });
  try {
    enforceSameOrigin(request);
    const current = await currentCustomer();
    if (!current) return NextResponse.json({ error: 'Sign in to revoke sessions.' }, { status: 401, headers });
    if (new Date(current.sessionCreatedAt).getTime() <= Date.now()-30*60*1000) {
      throw new InputError('Sign in again to manage active sessions.', 403);
    }
    if (current.account.mfaEnabled && !current.mfaVerifiedAt) {
      throw new InputError('Two-factor authentication must be verified to manage sessions.', 403);
    }
    const payload = await readLimitedJson(request);
    const result = await revokeCustomerSessions(current.account.id,current.tokenHash,payload);
    const response = NextResponse.json(result, { headers });
    if (result.currentRevoked) clearSessionCookie(response);
    return response;
  } catch (error) {
    return NextResponse.json({
      error: error instanceof InputError ? error.message : 'Unable to revoke sessions.',
    }, { status: error instanceof InputError ? error.status : 503, headers });
  }
}
