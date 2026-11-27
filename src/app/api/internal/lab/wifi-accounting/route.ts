import { NextResponse } from 'next/server';
import { InputError } from '@/lib/auth-policy';
import { databaseConfigured } from '@/lib/database';
import { recordLabWifiAccounting, labWifiRequestIsLoopback } from '@/lib/lab-wifi-accounting';
import { validateLabWifiEvent } from '@/lib/lab-wifi-policy';
import { verifySandboxPayload } from '@/lib/sandbox-signature';
export const runtime='nodejs';
const headers={'Cache-Control':'no-store'};
async function limitedRawJson(request:Request):Promise<Buffer>{
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    throw new InputError('Expected application/json.',415);
  }
  const reader=request.body?.getReader();
  if (!reader) throw new InputError('Signed JSON accounting record required.');
  let size=0;
  const chunks:Uint8Array[]=[];
  try {
    while(true){
      const {value,done}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>8192)throw new InputError('Accounting lab payload too large.',413);
      chunks.push(value);
    }
  } finally {reader.releaseLock();}
  return Buffer.concat(chunks.map(x=>Buffer.from(x)),size);
}
export async function POST(request:Request){
  if (!labWifiRequestIsLoopback(request.url)) {
    return NextResponse.json({error:'Internal network-accounting lab is disabled or inaccessible.'},
      {status:403,headers});
  }
  if(!databaseConfigured())return NextResponse.json({error:'Lab database unavailable.'},{status:503,headers});
  try{
    const raw=await limitedRawJson(request);
    if(!verifySandboxPayload(raw,request.headers.get('x-lwc-lab-timestamp'),
      request.headers.get('x-lwc-lab-signature'),process.env.WIFI_LAB_ACCOUNTING_SIGNING_KEY!)){
      return NextResponse.json({error:'Invalid signed lab event.'},{status:401,headers});
    }
    let unknown:unknown;
    try{unknown=JSON.parse(raw.toString('utf8'));}
    catch{throw new InputError('Invalid lab event JSON.');}
    if(!unknown || typeof unknown!=='object' || Array.isArray(unknown)){
      throw new InputError('Expected an accounting event object.');
    }
    const event=validateLabWifiEvent(unknown as Record<string,unknown>);
    const result=await recordLabWifiAccounting(event,raw);
    return NextResponse.json(result,{headers});
  }catch(error){
    return NextResponse.json({error:error instanceof InputError?error.message:'Lab event processing failed.'},
      {status:error instanceof InputError?error.status:503,headers});
  }
}
