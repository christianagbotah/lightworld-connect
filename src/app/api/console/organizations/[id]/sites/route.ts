import { NextResponse } from 'next/server';
import { InputError } from '@/lib/auth-policy';
import { requireConsolePrincipal } from '@/lib/console-access';
import { listPilotSites, createPilotSite } from '@/lib/network-inventory';
import { isUuid } from '@/lib/console-policy';
import { databaseConfigured } from '@/lib/database';
import { enforceSameOrigin, readLimitedJson } from '@/lib/http-security';

const headers = { 'Cache-Control':'no-store' };
type Context = { params: Promise<{ id:string }> };

export async function GET(_request: Request, context: Context) {
  if (!databaseConfigured()) return NextResponse.json({error:'Operations unavailable.'},{status:503,headers});
  try {
    const { id } = await context.params;
    if (!isUuid(id)) throw new InputError('Invalid organization identifier.');
    const principal = await requireConsolePrincipal();
    return NextResponse.json({ sites: await listPilotSites(principal,id), live:false },{headers});
  } catch (cause) {
    return NextResponse.json({error:cause instanceof InputError ? cause.message:'Unable to load pilot sites.'},
      {status:cause instanceof InputError ? cause.status:503,headers});
  }
}

export async function POST(request: Request, context: Context) {
  if (!databaseConfigured()) return NextResponse.json({error:'Operations unavailable.'},{status:503,headers});
  try {
    enforceSameOrigin(request);
    const { id } = await context.params;
    if (!isUuid(id)) throw new InputError('Invalid organization identifier.');
    const principal = await requireConsolePrincipal({mutation:true});
    const input = await readLimitedJson(request);
    const site = await createPilotSite(principal,id,input);
    return NextResponse.json({site,live:false,networkActivated:false},{status:201,headers});
  } catch (cause) {
    return NextResponse.json({error:cause instanceof InputError ? cause.message:'Unable to register pilot site.'},
      {status:cause instanceof InputError ? cause.status:503,headers});
  }
}
