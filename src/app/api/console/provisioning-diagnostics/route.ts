import { NextResponse } from 'next/server';
import { InputError } from '@/lib/auth-policy';
import { requireConsolePrincipal } from '@/lib/console-access';
import { databaseConfigured } from '@/lib/database';
import { listSandboxProvisioningDiagnostics } from '@/lib/provisioning-diagnostics';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' };

export async function GET() {
  // Diagnostic evidence is confined to the development/demo platform.
  // No customer, partner or public role should see internal queue contents.
  if (process.env.NEXT_PUBLIC_DEMO_MODE !== 'true') {
    return NextResponse.json({ error: 'Sandbox diagnostics are disabled.' }, { status: 403, headers });
  }
  if (!databaseConfigured()) {
    return NextResponse.json({ error: 'Operations database is unavailable.' }, { status: 503, headers });
  }
  try {
    const principal = await requireConsolePrincipal();
    if (!principal.platformAdmin) {
      throw new InputError('Only platform administrators can inspect provisioning diagnostics.', 403);
    }
    const result = await listSandboxProvisioningDiagnostics(principal);
    return NextResponse.json(result, { headers });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof InputError ? error.message : 'Provisioning diagnostics are unavailable.',
    }, {
      status: error instanceof InputError ? error.status : 503,
      headers,
    });
  }
}
