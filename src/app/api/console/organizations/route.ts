import { NextResponse } from 'next/server';
import { databaseConfigured } from '@/lib/database';
import { requireConsolePrincipal, listConsoleOrganizations, createConsoleOrganization } from '@/lib/console-access';
import { enforceSameOrigin, readLimitedJson } from '@/lib/http-security';
import { InputError } from '@/lib/auth-policy';

const headers = { 'Cache-Control': 'no-store' };

export async function GET() {
  if (!databaseConfigured()) return NextResponse.json({ error: 'Operations are unavailable.' }, { status: 503, headers });
  try {
    const principal = await requireConsolePrincipal();
    const organizations = await listConsoleOrganizations(principal);
    return NextResponse.json({ organizations }, { headers });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof InputError ? error.message : 'Unable to load organizations.',
    }, { status: error instanceof InputError ? error.status : 503, headers });
  }
}

export async function POST(request: Request) {
  if (!databaseConfigured()) return NextResponse.json({ error: 'Operations are unavailable.' }, { status: 503, headers });
  try {
    enforceSameOrigin(request);
    const principal = await requireConsolePrincipal({ mutation: true });
    const input = await readLimitedJson(request);
    const organization = await createConsoleOrganization(principal, input);
    return NextResponse.json({ organization }, { status: 201, headers });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof InputError ? error.message : 'Unable to create organization.',
    }, { status: error instanceof InputError ? error.status : 503, headers });
  }
}
