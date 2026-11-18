import { NextResponse } from 'next/server';
import { registerCustomer, setSessionCookie } from '@/lib/customer-auth';
import { databaseConfigured } from '@/lib/database';
import { InputError } from '@/lib/auth-policy';
import { enforceSameOrigin, readLimitedJson } from '@/lib/http-security';

export async function POST(request: Request) {
  if (!databaseConfigured()) return NextResponse.json({ error: 'Customer accounts are not enabled yet.' }, { status: 503 });
  try {
    enforceSameOrigin(request);
    const { account, token } = await registerCustomer(await readLimitedJson(request));
    const response = NextResponse.json({ account, mode: 'development', notice: 'Account created. Identity verification and purchases are not yet enabled.' }, {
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
