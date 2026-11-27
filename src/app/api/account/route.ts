import { NextResponse } from 'next/server';
import { currentCustomer, updateCustomerProfile } from '@/lib/customer-auth';
import { databaseConfigured } from '@/lib/database';
import { InputError } from '@/lib/auth-policy';
import { enforceSameOrigin, readLimitedJson } from '@/lib/http-security';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!databaseConfigured()) return NextResponse.json({ error: 'Customer accounts are not enabled yet.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  try {
    const current = await currentCustomer();
    if (!current) return NextResponse.json({ account: null }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
    return NextResponse.json({ account: current.account }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Account service is unavailable.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}

export async function PATCH(request: Request) {
  if (!databaseConfigured()) return NextResponse.json({ error: 'Customer accounts are not enabled yet.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  try {
    enforceSameOrigin(request);
    const current = await currentCustomer();
    if (!current) return NextResponse.json({ error: 'Sign in to update your account.' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
    const input = await readLimitedJson(request);
    const account = await updateCustomerProfile(current.account.id, input.displayName, current.tokenHash);
    return NextResponse.json({ account }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof InputError ? error.message : 'Unable to update profile.' }, {
      status: error instanceof InputError ? error.status : 503, headers: { 'Cache-Control': 'no-store' },
    });
  }
}
