import { NextResponse } from 'next/server';
import { databaseConfigured } from '@/lib/database';
import { currentCustomer } from '@/lib/customer-auth';
import { createDemoQuote, listDemoQuotes } from '@/lib/demo-quotes';
import { InputError } from '@/lib/auth-policy';
import { enforceSameOrigin, readLimitedJson } from '@/lib/http-security';

const headers = { 'Cache-Control': 'no-store' };

function preflight(): NextResponse | null {
  if (process.env.NEXT_PUBLIC_DEMO_MODE !== 'true') {
    return NextResponse.json({ error: 'Saved demo quotes are disabled.' }, { status: 403, headers });
  }
  if (!databaseConfigured()) {
    return NextResponse.json({ error: 'Account service is unavailable.' }, { status: 503, headers });
  }
  return null;
}

export async function GET() {
  const unavailable = preflight();
  if (unavailable) return unavailable;
  try {
    const current = await currentCustomer();
    if (!current) return NextResponse.json({ error: 'Sign in to view saved quotes.' }, { status: 401, headers });
    const quotes = await listDemoQuotes(current.account.id,current.tokenHash);
    return NextResponse.json({ demo: true, quotes }, { headers });
  } catch {
    return NextResponse.json({ error: 'Unable to load saved demo quotes.' }, { status: 503, headers });
  }
}

export async function POST(request: Request) {
  const unavailable = preflight();
  if (unavailable) return unavailable;
  try {
    enforceSameOrigin(request);
    const current = await currentCustomer();
    if (!current) return NextResponse.json({ error: 'Sign in to save demo quotes.' }, { status: 401, headers });
    const payload = await readLimitedJson(request);
    const result = await createDemoQuote(current.account.id, payload);
    return NextResponse.json({
      demo: true, paymentCaptured: false, entitlementIssued: false, ...result,
    }, { status: result.replayed ? 200 : 201, headers });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof InputError ? error.message : 'Unable to save this demo quote.',
    }, { status: error instanceof InputError ? error.status : 503, headers });
  }
}
