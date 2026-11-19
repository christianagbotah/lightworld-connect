import { NextResponse } from 'next/server';
import { databaseConfigured } from '@/lib/database';
import { requireConsolePrincipal, revokeConsoleMember } from '@/lib/console-access';
import { enforceSameOrigin } from '@/lib/http-security';
import { isUuid } from '@/lib/console-policy';
import { InputError } from '@/lib/auth-policy';

const headers = { 'Cache-Control': 'no-store' };
type RouteContext = { params: Promise<{ id: string; customerId: string }> };

export async function DELETE(request: Request, context: RouteContext) {
  if (!databaseConfigured()) return NextResponse.json({ error: 'Operations are unavailable.' }, { status: 503, headers });
  try {
    enforceSameOrigin(request);
    const { id, customerId } = await context.params;
    if (!isUuid(id) || !isUuid(customerId)) throw new InputError('Invalid organization or member identifier.');
    const principal = await requireConsolePrincipal({ mutation: true });
    const result = await revokeConsoleMember(principal,id,customerId);
    return NextResponse.json({ member: result }, { headers });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof InputError ? error.message : 'Unable to revoke team access.',
    }, { status: error instanceof InputError ? error.status : 503, headers });
  }
}
