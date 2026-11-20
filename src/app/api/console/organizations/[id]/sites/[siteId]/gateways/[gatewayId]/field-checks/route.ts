import { NextResponse } from 'next/server';
import { InputError } from '@/lib/auth-policy';
import { databaseConfigured } from '@/lib/database';
import { requireConsolePrincipal } from '@/lib/console-access';
import { isUuid } from '@/lib/console-policy';
import { enforceSameOrigin, readLimitedJson } from '@/lib/http-security';
import { recordGatewayFieldCheck } from '@/lib/gateway-field-reports';

const headers={'Cache-Control':'no-store'};
type Context={params:Promise<{id:string;siteId:string;gatewayId:string}>};

export async function POST(request:Request,context:Context){
  if(!databaseConfigured())return NextResponse.json({error:'Operations unavailable.'},
    {status:503,headers});
  try{
    enforceSameOrigin(request);
    const {id,siteId,gatewayId}=await context.params;
    if(!isUuid(id)||!isUuid(siteId)||!isUuid(gatewayId)){
      throw new InputError('Invalid organization, site or gateway identifier.');
    }
    const principal=await requireConsolePrincipal({mutation:true});
    const input=await readLimitedJson(request);
    const result=await recordGatewayFieldCheck(principal,id,siteId,gatewayId,input);
    return NextResponse.json(result,{status:result.unchanged?200:201,headers});
  } catch (cause){
    return NextResponse.json({
      error:cause instanceof InputError?cause.message:'Unable to record field checklist observation.',
    },{status:cause instanceof InputError?cause.status:503,headers});
  }
}
