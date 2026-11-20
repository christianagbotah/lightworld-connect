import { NextResponse } from 'next/server';
import { InputError } from '@/lib/auth-policy';
import { requireConsolePrincipal } from '@/lib/console-access';
import { databaseConfigured } from '@/lib/database';
import { isUuid } from '@/lib/console-policy';
import { enforceSameOrigin, readLimitedJson } from '@/lib/http-security';
import { submitGatewayLabKeySignature } from '@/lib/gateway-lab-key-proofs';

const headers={'Cache-Control':'no-store'};
type Context={params:Promise<{id:string;siteId:string;gatewayId:string}>};
export async function POST(request:Request,context:Context){
  if(!databaseConfigured())return NextResponse.json({error:'Operations unavailable.'},
    {status:503,headers});
  try{
    enforceSameOrigin(request);
    const {id,siteId,gatewayId}=await context.params;
    if(!isUuid(id)||!isUuid(siteId)||!isUuid(gatewayId)){
      throw new InputError('Invalid gateway lab key proof identifiers.');
    }
    const principal=await requireConsolePrincipal({mutation:true});
    const input=await readLimitedJson(request);
    const result=await submitGatewayLabKeySignature(principal,id,siteId,gatewayId,input);
    return NextResponse.json(result,{status:result.accepted?201:401,headers});
  }catch(cause){
    return NextResponse.json({error:cause instanceof InputError?cause.message:
      'Unable to process the laboratory software-key challenge.'},
      {status:cause instanceof InputError?cause.status:503,headers});
  }
}
