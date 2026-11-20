import { createHash,createPublicKey,randomBytes,verify as verifyEd25519,timingSafeEqual } from 'node:crypto';
import { InputError } from './auth-policy.ts';
import { isUuid } from './console-policy.ts';

export type LabKeyChallenge = {
  text:string;sha256:string;keySha256:string;publicKeyBase64:string;
};
const base64Canonical=/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
export function parseLabEd25519PublicKey(input:unknown):{keyBase64:string;sha256:string} {
  if(typeof input!=='string'||input.length<40||input.length>256
    || !base64Canonical.test(input)) {
    throw new InputError('Provide a canonical base64 Ed25519 public key in SPKI DER format.');
  }
  let key;
  let der:Buffer;
  try{
    der=Buffer.from(input,'base64');
    if(der.toString('base64')!==input)throw Error('Noncanonical encoding');
    key=createPublicKey({key:der,format:'der',type:'spki'});
    if(key.asymmetricKeyType!=='ed25519' ||
      !key.export({format:'der',type:'spki'}).equals(der)){
      throw Error('Invalid Ed25519 SPKI');
    }
  }catch{
    throw new InputError('Provide a canonical Ed25519 public SPKI key; private keys are not accepted.');
  }
  return {keyBase64:input,sha256:createHash('sha256').update(der).digest('hex')};
}
export function labChallengeMessage(args:{
  organizationId:string;siteId:string;gatewayId:string;hardwareVersion:number;
  checklistVersion:number;siteReviewVersion:number;keySha256:string;nonce?:string;
}):LabKeyChallenge{
  for(const id of [args.organizationId,args.siteId,args.gatewayId]){
    if(!isUuid(id))throw new InputError('Invalid lab challenge scope.');
  }
  for(const version of [args.hardwareVersion,args.checklistVersion,args.siteReviewVersion]){
    if(!Number.isSafeInteger(version)||version<1||version>1000000){
      throw new InputError('The verified lab fixture versions must be positive.');
    }
  }
  if(!/^[a-f0-9]{64}$/.test(args.keySha256))throw new InputError('Invalid lab key fingerprint.');
  const nonce=args.nonce ?? randomBytes(32).toString('base64url');
  if(!/^[A-Za-z0-9_-]{43}$/.test(nonce)){
    throw new InputError('Invalid lab challenge nonce.');
  }
  const text=['LWC-LAB-KEY-POSSESSION-V1',args.organizationId,args.siteId,args.gatewayId,
    args.hardwareVersion,args.checklistVersion,args.siteReviewVersion,args.keySha256,nonce].join('|');
  return {text,sha256:createHash('sha256').update(text,'utf8').digest('hex'),
    keySha256:args.keySha256,publicKeyBase64:''};
}
export function validateLabSignaturePayload(payload:Record<string,unknown>):{
  challengeId:string;challengeText:string;signature:Buffer;
}{
  if(!isUuid(payload.challengeId))throw new InputError('Invalid lab challenge identifier.');
  const message=payload.challengeText;
  if(typeof message!=='string'||message.length>600||message.length<160){
    throw new InputError('Provide the exact laboratory challenge string.');
  }
  const parts=message.split('|');
  if(parts.length!==9 || parts[0]!=='LWC-LAB-KEY-POSSESSION-V1' ||
    parts.slice(1,4).some(id=>!isUuid(id)) ||
    parts.slice(4,7).some(n=>!/^[1-9][0-9]{0,6}$/.test(n) || Number(n)>1000000) ||
    !/^[a-f0-9]{64}$/.test(parts[7]) ||
    !/^[A-Za-z0-9_-]{43}$/.test(parts[8])){
    throw new InputError('Provide the exact canonical laboratory challenge string.');
  }
  const encoded=payload.signatureBase64;
  if(typeof encoded!=='string'||encoded.length!==88||!base64Canonical.test(encoded)){
    throw new InputError('A canonical Ed25519 signature is required.');
  }
  const signature=Buffer.from(encoded,'base64');
  if(signature.length!==64||signature.toString('base64')!==encoded){
    throw new InputError('Invalid Ed25519 signature encoding.');
  }
  return {challengeId:payload.challengeId,challengeText:message,signature};
}
export function compareChallengeDigest(message:string,expected:string):boolean {
  if(!/^[a-f0-9]{64}$/.test(expected))return false;
  const actual=createHash('sha256').update(message,'utf8').digest();
  return timingSafeEqual(actual,Buffer.from(expected,'hex'));
}
export function verifyLabSignature(message:string,publicKeyBase64:string,signature:Buffer):boolean {
  try{
    const {keyBase64}=parseLabEd25519PublicKey(publicKeyBase64);
    const key=createPublicKey({key:Buffer.from(keyBase64,'base64'),format:'der',type:'spki'});
    return signature.length===64&&verifyEd25519(null,Buffer.from(message,'utf8'),key,signature);
  }catch{return false;}
}
