import { NextResponse } from 'next/server';
import { databaseConfigured } from '@/lib/database';
import { requireConsolePrincipal } from '@/lib/console-access';
import { InputError } from '@/lib/auth-policy';

const headers = { 'Cache-Control': 'no-store' };

export async function GET() {
  if (!databaseConfigured()) return NextResponse.json({ error: 'Operations are unavailable.' }, { status: 503, headers });
  try {
    const principal = await requireConsolePrincipal();
    return NextResponse.json({ principal }, { headers });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof InputError ? error.message : 'Operations access is unavailable.',
    }, { status: error instanceof InputError ? error.status : 503, headers });
  }
}
