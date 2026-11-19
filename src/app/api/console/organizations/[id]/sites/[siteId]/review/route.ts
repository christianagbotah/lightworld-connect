import { NextResponse } from 'next/server';
import { databaseConfigured } from '@/lib/database';
import { InputError } from '@/lib/auth-policy';
import { requireConsolePrincipal } from '@/lib/console-access';
import { isUuid } from '@/lib/console-policy';
import { reviewPilotSite } from '@/lib/network-inventory';
import { enforceSameOrigin, readLimitedJson } from '@/lib/http-security';

const headers = { 'Cache-Control': 'no-store' };
type Context = { params: Promise<{ id: string; siteId: string }> };

// Field-survey approval is NOT network, gateway, captive-portal, or payment activation.
export async function PATCH(request: Request, context: Context) {
  if (!databaseConfigured()) return NextResponse.json({ error:'Operations unavailable.' },{status:503,headers});
  try {
    enforceSameOrigin(request);
    const { id,siteId } = await context.params;
    if (!isUuid(id) || !isUuid(siteId)) throw new InputError('Invalid organization or site identifier.');
    const principal = await requireConsolePrincipal({mutation:true});
    const payload = await readLimitedJson(request);
    const result = await reviewPilotSite(principal,id,siteId,payload);
    return NextResponse.json({ ...result,documentationOnly:true,live:false,
      gatewayPaired:false,networkActivated:false,entitlementIssued:false },{headers});
  } catch (error) {
    return NextResponse.json({error:error instanceof InputError ? error.message
      : 'Unable to review site documentation.'},{
      status:error instanceof InputError ? error.status : 503,headers,
    });
  }
}
