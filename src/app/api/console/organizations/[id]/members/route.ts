import { NextResponse } from 'next/server';
import { databaseConfigured } from '@/lib/database';
import { requireConsolePrincipal, listConsoleMembers, assignConsoleMember } from '@/lib/console-access';
import { enforceSameOrigin, readLimitedJson } from '@/lib/http-security';
import { isUuid } from '@/lib/console-policy';
import { InputError } from '@/lib/auth-policy';

const headers = { 'Cache-Control': 'no-store' };
type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: RouteContext) {
  if (!databaseConfigured()) return NextResponse.json({ error: 'Operations are unavailable.' }, { status: 503, headers });
  try {
    const { id } = await context.params;
    if (!isUuid(id)) throw new InputError('Invalid organization identifier.');
    const principal = await requireConsolePrincipal();
    const members = await listConsoleMembers(principal, id);
    return NextResponse.json({ members }, { headers });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof InputError ? error.message : 'Unable to load members.',
    }, { status: error instanceof InputError ? error.status : 503, headers });
  }
}

export async function POST(request: Request, context: RouteContext) {
  if (!databaseConfigured()) return NextResponse.json({ error: 'Operations are unavailable.' }, { status: 503, headers });
  try {
    enforceSameOrigin(request);
    const { id } = await context.params;
    if (!isUuid(id)) throw new InputError('Invalid organization identifier.');
    const principal = await requireConsolePrincipal({ mutation: true });
    const input = await readLimitedJson(request);
    const member = await assignConsoleMember(principal, id, input);
    return NextResponse.json({ member }, { status: 200, headers });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof InputError ? error.message : 'Unable to assign member.',
    }, { status: error instanceof InputError ? error.status : 503, headers });
  }
}
