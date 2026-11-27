import { NextResponse } from 'next/server';
import { databaseConfigured } from '@/lib/database';
import { currentCustomer } from '@/lib/customer-auth';
import { listCustomerEntitlements } from '@/lib/entitlement-reader';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };

export async function GET() {
  if (!databaseConfigured()) {
    return NextResponse.json({ error: 'Customer account service unavailable.' }, { status: 503, headers });
  }
  try {
    const current = await currentCustomer();
    if (!current) {
      return NextResponse.json({ error: 'Sign in to view your connectivity plans.' }, { status: 401, headers });
    }
    // Unlike sample quotes, real entitlement records are never read through
    // the table-owner pool, including in development.
    if (!process.env.LWC_TENANT_READER_ROLE || !process.env.LWC_TENANT_READER_DATABASE_URL) {
      return NextResponse.json({ error: 'Secure plan records are not configured on this server.' }, { status: 503, headers });
    }
    const entitlements = await listCustomerEntitlements(current.account.id, current.tokenHash);
    return NextResponse.json({ entitlements, readOnly: true }, { headers });
  } catch {
    return NextResponse.json({ error: 'Secure plan records are temporarily unavailable.' }, { status: 503, headers });
  }
}
