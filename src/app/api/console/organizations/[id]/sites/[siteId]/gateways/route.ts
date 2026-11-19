import { NextResponse } from 'next/server';
import { InputError } from '@/lib/auth-policy';
import { requireConsolePrincipal } from '@/lib/console-access';
import { proposePilotGateway } from '@/lib/network-inventory';
import { isUuid } from '@/lib/console-policy';
import { databaseConfigured } from '@/lib/database';
import { enforceSameOrigin, readLimitedJson } from '@/lib/http-security';

const headers = { 'Cache-Control':'no-store' };
type Context = { params: Promise<{ id:string; siteId:string }> };

export async function POST(request: Request, context: Context) {
  if (!databaseConfigured()) return NextResponse.json({error:'Operations unavailable.'},{status:503,headers});
  try {
    enforceSameOrigin(request);
    const { id,siteId } = await context.params;
    if (!isUuid(id) || !isUuid(siteId)) throw new InputError('Invalid organization or site identifier.');
    const principal = await requireConsolePrincipal({mutation:true});
    const input = await readLimitedJson(request);
    const gateway = await proposePilotGateway(principal,id,siteId,input);
    return NextResponse.json({gateway,live:false,networkActivated:false,credentialsIssued:false},
      {status:201,headers});
  } catch (cause) {
    return NextResponse.json({error:cause instanceof InputError ? cause.message:'Unable to propose gateway.'},
      {status:cause instanceof InputError ? cause.status:503,headers});
  }
}
