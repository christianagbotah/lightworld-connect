import { NextResponse } from 'next/server';
import { InputError } from '@/lib/auth-policy';
import { databaseConfigured } from '@/lib/database';
import { requireConsolePrincipal } from '@/lib/console-access';
import { isUuid } from '@/lib/console-policy';
import { enforceSameOrigin, readLimitedJson } from '@/lib/http-security';
import { reviewGatewayChecklist } from '@/lib/gateway-checklist-reviews';

const headers={'Cache-Control':'no-store'};
type Context={params:Promise<{id:string;siteId:string;gatewayId:string}>};

export async function POST(request:Request,context:Context){
  if(!databaseConfigured())return NextResponse.json({error:'Operations unavailable.'},
    {status:503,headers});
  try{
    enforceSameOrigin(request);
    const {id,siteId,gatewayId}=await context.params;
    if(!isUuid(id)||!isUuid(siteId)||!isUuid(gatewayId)){
      throw new InputError('Invalid gateway checklist identifiers.');
    }
    const principal=await requireConsolePrincipal({mutation:true});
    const payload=await readLimitedJson(request);
    const result=await reviewGatewayChecklist(principal,id,siteId,gatewayId,payload);
    return NextResponse.json(result,{status:result.unchanged?200:201,headers});
  }catch(error){
    return NextResponse.json({
      error:error instanceof InputError?error.message:
        'Unable to review gateway commissioning documentation.',
    },{status:error instanceof InputError?error.status:503,headers});
  }
}
