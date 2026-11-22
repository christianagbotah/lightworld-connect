import { NextResponse } from 'next/server';
import { databaseConfigured } from '@/lib/database';
import { requireConsolePrincipal } from '@/lib/console-access';
import { InputError } from '@/lib/auth-policy';
import { isUuid } from '@/lib/console-policy';
import { enforceSameOrigin, readLimitedJson } from '@/lib/http-security';
import { recordSandboxTriageReview } from '@/lib/sandbox-esim-triage';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control':'private, no-store', 'X-Robots-Tag':'noindex, nofollow' };
type Context={params:Promise<{outboxId:string}>};

// These annotations explicitly have no dispatch, retry, activation, billing
// or supplier-status authority. Only structured, auditable review signals.
export async function POST(request:Request, context:Context) {
  if(process.env.NEXT_PUBLIC_DEMO_MODE!=='true'){
    return NextResponse.json({error:'Sandbox review is disabled.'},{status:403,headers});
  }
  if(!databaseConfigured()){
    return NextResponse.json({error:'Operations database unavailable.'},{status:503,headers});
  }
  try {
    enforceSameOrigin(request);
    const {outboxId}=await context.params;
    if(!isUuid(outboxId))throw new InputError('Invalid sandbox queue identifier.');
    const principal=await requireConsolePrincipal({mutation:true});
    const payload=await readLimitedJson(request);
    const result=await recordSandboxTriageReview(principal,outboxId,payload);
    return NextResponse.json(result,{status:result.replayed?200:201,headers});
  } catch(error) {
    return NextResponse.json({
      error:error instanceof InputError?error.message:'Unable to record sandbox review.',
    },{status:error instanceof InputError?error.status:503,headers});
  }
}
