import { NextResponse } from 'next/server';
import { currentCustomer } from '@/lib/customer-auth';
import { mfaStatus } from '@/lib/mfa-service';
import { databaseConfigured } from '@/lib/database';

export async function GET() {
  const headers = { 'Cache-Control': 'no-store' };
  if (!databaseConfigured()) return NextResponse.json({ error: 'Accounts are not enabled.' }, { status: 503, headers });
  try {
    const customer = await currentCustomer();
    if (!customer) return NextResponse.json({ error: 'Sign in to view security settings.' }, { status: 401, headers });
    return NextResponse.json({ mfa: await mfaStatus(customer.account.id) }, { headers });
  } catch {
    return NextResponse.json({ error: 'Security settings unavailable.' }, { status: 503, headers });
  }
}
