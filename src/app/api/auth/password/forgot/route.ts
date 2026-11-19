import { NextResponse } from 'next/server';
import { databaseConfigured } from '@/lib/database';
import { InputError } from '@/lib/auth-policy';
import { enforceSameOrigin , readLimitedJson } from '@/lib/http-security';
import { requestPasswordRecovery } from '@/lib/account-security';
export async function POST(request: Request) {
  const headers = { 'Cache-Control': 'no-store' };
  if (!databaseConfigured()) return NextResponse.json({ error: 'Accounts are unavailable.' }, { status: 503, headers });
  try {
    enforceSameOrigin(request);
    const payload = await readLimitedJson(request);
    await requestPasswordRecovery(payload.email);
    return NextResponse.json({ accepted: true, message: 'If an account exists for this email, instructions will be sent.' }, { status: 202, headers });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof InputError ? error.message : 'This request could not be completed.',
    }, { status: error instanceof InputError ? error.status : 503, headers });
  }
}
