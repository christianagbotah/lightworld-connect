import { NextResponse } from 'next/server';
import { InputError } from '@/lib/auth-policy';
import { labWifiRequestIsLoopback } from '@/lib/lab-wifi-accounting';
import { verifySandboxPayload } from '@/lib/sandbox-signature';
import { normalizeRadiusAccountingAttributes } from '@/lib/radius-accounting-normalizer';

export const runtime='nodejs';
const headers={'Cache-Control':'no-store'};
async function limitedSignedJson(request:Request):Promise<Buffer>{
  if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')){
    throw new InputError('Expected application/json.',415);
  }
  const reader=request.body?.getReader();
  if(!reader)throw new InputError('Signed laboratory RADIUS attribute fixture required.');
  let size=0;
  const chunks:Uint8Array[]=[];
  try {
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>8192)throw new InputError('Lab fixture too large.',413);
      chunks.push(value);
    }
  } finally {reader.releaseLock();}
  return Buffer.concat(chunks.map(chunk=>Buffer.from(chunk)),size);
}

export async function POST(request:Request){
  if(!labWifiRequestIsLoopback(request.url)){
    return NextResponse.json({error:'Internal RADIUS accounting preview is disabled.'},
      {status:403,headers});
  }
  try{
    const raw=await limitedSignedJson(request);
    if(!verifySandboxPayload(raw,
      request.headers.get('x-lwc-lab-timestamp'),
      request.headers.get('x-lwc-lab-signature'),
      process.env.WIFI_LAB_ACCOUNTING_SIGNING_KEY!)){
      return NextResponse.json({error:'Invalid signed laboratory fixture.'},{status:401,headers});
    }
    let parsed:unknown;
    try{parsed=JSON.parse(raw.toString('utf8'));}
    catch{throw new InputError('Invalid RADIUS attribute fixture JSON.');}
    if(!parsed || typeof parsed!=='object' || Array.isArray(parsed)){
      throw new InputError('A decoded RADIUS attribute object is required.');
    }
    const normalized=normalizeRadiusAccountingAttributes(parsed as Record<string,unknown>);
    return NextResponse.json(normalized,{headers});
  }catch(error){
    return NextResponse.json({error:error instanceof InputError?error.message
      :'Unable to normalize laboratory accounting fixture.'},{
        status:error instanceof InputError?error.status:503,headers,
      });
  }
}
