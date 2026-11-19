import { NextResponse } from 'next/server';
import { InputError } from '@/lib/auth-policy';
import { databaseConfigured } from '@/lib/database';
import { sandboxRequestIsLoopback, verifySandboxPayload } from '@/lib/sandbox-signature';
import { validateSandboxReversal } from '@/lib/sandbox-reversal-policy';
import { receiveSandboxTestReversal } from '@/lib/sandbox-test-reversals';
export const runtime='nodejs';
const headers={ 'Cache-Control':'no-store' };
async function limitedSignedBody(request:Request):Promise<Buffer>{
  if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    throw new InputError('Expected application/json.',415);
  }
  if(!request.body)throw new InputError('Signed JSON reversal is required.');
  const reader=request.body.getReader();
  let size=0;const chunks:Uint8Array[]=[];
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>8192)throw new InputError('Synthetic reversal payload too large.',413);
      chunks.push(value);
    }
  }finally{reader.releaseLock();}
  return Buffer.concat(chunks.map(x=>Buffer.from(x)),size);
}
export async function POST(request:Request){
  const key=process.env.PAYMENT_SANDBOX_REVERSAL_SIGNING_KEY || '';
  // Separate the approval authority for fictional reversals from signed test
  // confirmation callbacks. Both keys are unusable on a public origin.
  if(!sandboxRequestIsLoopback(request.url)||key.length<32
    ||key===process.env.PAYMENT_SANDBOX_SIGNING_KEY) {
    return NextResponse.json({error:'Internal synthetic reversal service is disabled.'},
      {status:403,headers});
  }
  if(!databaseConfigured())return NextResponse.json({error:'Test database unavailable.'},{status:503,headers});
  try{
    const raw=await limitedSignedBody(request);
    if(!verifySandboxPayload(raw,request.headers.get('x-lwc-reversal-timestamp'),
      request.headers.get('x-lwc-reversal-signature'),key)){
      return NextResponse.json({error:'Synthetic reversal signature rejected.'},{status:401,headers});
    }
    let data:unknown;
    try{data=JSON.parse(raw.toString('utf8'));}catch{throw new InputError('Invalid synthetic reversal JSON.');}
    if(!data || typeof data!=='object' || Array.isArray(data)){
      throw new InputError('Expected a synthetic reversal event object.');
    }
    const event=validateSandboxReversal(data as Record<string,unknown>);
    const result=await receiveSandboxTestReversal(event,raw);
    return NextResponse.json(result,{headers});
  }catch(error){
    return NextResponse.json({error:error instanceof InputError?error.message:'Synthetic reversal failed.'},
      {status:error instanceof InputError?error.status:503,headers});
  }
}
