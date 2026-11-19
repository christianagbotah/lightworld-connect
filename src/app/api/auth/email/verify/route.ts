import { NextResponse } from 'next/server';
import { databaseConfigured } from '@/lib/database';
import { InputError } from '@/lib/auth-policy';
import { enforceSameOrigin , readLimitedJson } from '@/lib/http-security';
import { verifyEmail } from '@/lib/account-security';
export async function POST(request: Request) {
  const headers = { 'Cache-Control': 'no-store' };
  if (!databaseConfigured()) return NextResponse.json({ error: 'Accounts are unavailable.' }, { status: 503, headers });
  try {
    enforceSameOrigin(request);
    const payload = await readLimitedJson(request);
    await verifyEmail(payload.token);
    return NextResponse.json({ verified: true }, { headers });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof InputError ? error.message : 'This request could not be completed.',
    }, { status: error instanceof InputError ? error.status : 503, headers });
  }
}
