import { NextResponse } from 'next/server';
import { InputError } from '@/lib/auth-policy';
import { requireConsolePrincipal } from '@/lib/console-access';
import { isUuid } from '@/lib/console-policy';
import { enforceSameOrigin,readLimitedJson } from '@/lib/http-security';
import { databaseConfigured } from '@/lib/database';
import { recordSiteSurvey } from '@/lib/site-surveys';
const headers={'Cache-Control':'no-store'};
export async function POST(request:Request,context:{params:Promise<{id:string;siteId:string}>}){
 if(!databaseConfigured())return NextResponse.json({error:'Operations unavailable.'},{status:503,headers});
 try{
  enforceSameOrigin(request);
  const {id,siteId}=await context.params;
  if(!isUuid(id)||!isUuid(siteId))throw new InputError('Invalid organization or site identifier.');
  const principal=await requireConsolePrincipal({mutation:true});
  const result=await recordSiteSurvey(principal,id,siteId,await readLimitedJson(request));
  return NextResponse.json(result,{status:result.unchanged?200:201,headers});
 }catch(cause){return NextResponse.json({error:cause instanceof InputError?cause.message:'Unable to record survey.'},{status:cause instanceof InputError?cause.status:503,headers});}
}
