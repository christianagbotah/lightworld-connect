import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { InputError } from './auth-policy.ts';

/**
 * RFC 5176 legacy RADIUS Disconnect laboratory fixture. NO network I/O.
 * Synthetic User-Name and documentation-only NAS address are mandatory.
 * MD5/HMAC-MD5 are protocol compatibility, not production transport security.
 */
const TYPE_USER_NAME = 1;
const TYPE_NAS_IP = 4;
const TYPE_NAS_IDENTIFIER = 32;
const TYPE_ACCT_SESSION_ID = 44;
const TYPE_EVENT_TIMESTAMP = 55;
const TYPE_MESSAGE_AUTHENTICATOR = 80;
const TYPE_ERROR_CAUSE = 101;
const REQUEST_CODE = 40;
const ACK_CODE = 41;
const NAK_CODE = 42;
const MAX_PACKET = 4096;

export type DisconnectLabRequestInput = {
  nasIdentifier: string;
  nasIpv4: string;
  sessionId: string;
  syntheticUserName: string;
  eventTimestamp: number;
  identifier: number;
};
export type DisconnectLabRequest = {
  packet: Buffer;
  packetSha256: string;
  labOnly: true;
  trustedNas: false;
  actualDisconnectRequested: false;
  networkTrafficSent: false;
  customerAccessChanged: false;
};
export type DisconnectLabResponse = {
  labOnly: true;
  sourceVerified: false;
  actualDisconnectConfirmed: false;
  networkTrafficSent: false;
  customerAccessChanged: false;
  legacyResponseAuthenticatorMatched: true;
  legacyMessageAuthenticatorMatched: true;
  outcome: 'synthetic_ack' | 'synthetic_nak';
  errorCause: number | null;
  requestSha256: string;
  responseSha256: string;
};

function requireSecret(secret: Buffer): void {
  if (!Buffer.isBuffer(secret) || secret.length < 16 || secret.length > 128) {
    throw new InputError('A 16–128 byte disposable laboratory RADIUS secret is required.');
  }
}
function hexDigest(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}
function tlv(type: number, value: Buffer): Buffer {
  if (value.length > 253) throw new InputError('Lab RADIUS attribute is too long.');
  return Buffer.concat([Buffer.from([type,value.length+2]),value]);
}
function asciiTlv(type: number, value: string, regex: RegExp, label: string): Buffer {
  if (!regex.test(value)) throw new InputError('Invalid '+label+' for synthetic Disconnect fixture.');
  return tlv(type,Buffer.from(value,'ascii'));
}
function integerTlv(type: number, value: number): Buffer {
  if (!Number.isSafeInteger(value) || value < 0 || value > 0xffffffff) {
    throw new InputError('Invalid unsigned 32-bit RADIUS fixture field.');
  }
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return tlv(type,bytes);
}
function documentationIPv4(ip: string): Buffer {
  if (typeof ip !== 'string') throw new InputError('Expected a test-only NAS IPv4 address.');
  const chunks = ip.split('.');
  if (chunks.length!==4 || chunks.some(x=>!/^(0|[1-9][0-9]{0,2})$/.test(x))) {
    throw new InputError('Invalid lab NAS IPv4 address.');
  }
  const octets=chunks.map(Number);
  if (octets.some(x=>x>255) ||
    !((octets[0]===192&&octets[1]===0&&octets[2]===2)
      || (octets[0]===198&&octets[1]===51&&octets[2]===100)
      || (octets[0]===203&&octets[1]===0&&octets[2]===113)) ||
    octets[3]===0 || octets[3]===255) {
    throw new InputError('Only RFC 5737 TEST-NET documentation addresses are allowed in offline lab requests.');
  }
  return Buffer.from(octets);
}
function packetHeader(code: number, identifier: number, attrLength: number): Buffer {
  const length = 20+attrLength;
  if (length>MAX_PACKET) throw new InputError('Lab RADIUS packet length exceeds 4096.');
  const header = Buffer.alloc(4);
  header[0]=code;
  header[1]=identifier;
  header.writeUInt16BE(length,2);
  return header;
}
function checkFrame(packet: Buffer, expectedCodes: number[]): void {
  if (!Buffer.isBuffer(packet)||packet.length<20||packet.length>MAX_PACKET
    ||!expectedCodes.includes(packet[0]) ||packet.readUInt16BE(2)!==packet.length) {
    throw new InputError('Malformed or mismatched laboratory RADIUS frame.');
  }
}
function zeroMessageAuthenticator(attributes: Buffer): {
  withZero: Buffer;actual: Buffer;types: number[];errorCause: number | null;
} {
  let offset=0, count=0, actual=Buffer.alloc(0);
  let errorCause:number|null=null;
  const types:number[]=[];
  const zero=Buffer.from(attributes);
  while(offset<attributes.length) {
    if(offset+2>attributes.length)throw new InputError('Truncated RADIUS TLV.');
    const type=attributes[offset], length=attributes[offset+1];
    if(length<2 || offset+length>attributes.length) {
      throw new InputError('Malformed RADIUS TLV length.');
    }
    if (type===TYPE_MESSAGE_AUTHENTICATOR) {
      if(length!==18) throw new InputError('Malformed Message-Authenticator TLV.');
      count++;
      actual=Buffer.from(attributes.subarray(offset+2,offset+18));
      zero.fill(0,offset+2,offset+18);
    } else if(type===TYPE_ERROR_CAUSE) {
      if(length!==6 || errorCause!==null)throw new InputError('Malformed or repeated Error-Cause TLV.');
      errorCause=attributes.readUInt32BE(offset+2);
    } else {
      throw new InputError('Unexpected or unsafe attribute in laboratory Disconnect response.');
    }
    types.push(type);
    offset+=length;
  }
  if(count!==1)throw new InputError('Exactly one Message-Authenticator is required by this lab verifier.');
  return {withZero:zero,actual,types,errorCause};
}
function legacyMac(
  header: Buffer,authenticator:Buffer,zeroedAttributes:Buffer,secret:Buffer,
):Buffer {
  return createHmac('md5',secret).update(header).update(authenticator)
    .update(zeroedAttributes).digest();
}

function requireSyntheticRequestAttributes(attributes:Buffer):void {
  // This function is not a generic production CoA/Disconnect verifier.
  // Require exactly the safe TLV subset/ordering generated by our lab builder
  // so a caller cannot use it to inspect real subscriber/session messages.
  const expectedTypes=[TYPE_USER_NAME,TYPE_NAS_IP,TYPE_NAS_IDENTIFIER,
    TYPE_ACCT_SESSION_ID,TYPE_EVENT_TIMESTAMP,TYPE_MESSAGE_AUTHENTICATOR];
  let position=0;
  for(const type of expectedTypes){
    if(position+2>attributes.length||attributes[position]!==type){
      throw new InputError('Only builder-generated synthetic Disconnect requests can be inspected.');
    }
    const size=attributes[position+1];
    if(size<2||position+size>attributes.length){
      throw new InputError('Malformed synthetic Disconnect request attributes.');
    }
    const value=attributes.subarray(position+2,position+size);
    if(type===TYPE_USER_NAME){
      if(!/^lab-[a-z0-9._-]{4,90}$/.test(value.toString('ascii'))
        ||!value.equals(Buffer.from(value.toString('ascii'),'ascii'))){
        throw new InputError('Real subscriber identifiers are not permitted in lab fixtures.');
      }
    }else if(type===TYPE_NAS_IDENTIFIER||type===TYPE_ACCT_SESSION_ID){
      const regex=type===TYPE_NAS_IDENTIFIER
        ?/^lab-[A-Za-z0-9._:-]{3,75}$/:/^lab-[A-Za-z0-9._:-]{4,95}$/;
      if(!regex.test(value.toString('ascii'))||
        !value.equals(Buffer.from(value.toString('ascii'),'ascii'))){
        throw new InputError('A synthetic NAS/session identifier is required.');
      }
    }else if(type===TYPE_NAS_IP){
      if(value.length!==4)throw new InputError('Invalid lab NAS IPv4 attribute.');
      documentationIPv4(Array.from(value).join('.'));
    }else if(type===TYPE_EVENT_TIMESTAMP){
      if(value.length!==4)throw new InputError('Invalid lab Event-Timestamp attribute.');
    }else if(type===TYPE_MESSAGE_AUTHENTICATOR){
      if(value.length!==16)throw new InputError('Invalid lab Message-Authenticator attribute.');
    }
    position+=size;
  }
  if(position!==attributes.length){
    throw new InputError('Unexpected additional attributes in synthetic Disconnect fixture.');
  }
}

export function buildOfflineRadiusDisconnectRequest(
  input: DisconnectLabRequestInput,secret:Buffer,
):DisconnectLabRequest {
  requireSecret(secret);
  if (!Number.isInteger(input.identifier)||input.identifier<0||input.identifier>255) {
    throw new InputError('Expected an 8-bit synthetic RADIUS packet identifier.');
  }
  const attrs=Buffer.concat([
    asciiTlv(TYPE_USER_NAME,input.syntheticUserName,/^lab-[a-z0-9._-]{4,90}$/,
      'lab-only User-Name'),
    tlv(TYPE_NAS_IP,documentationIPv4(input.nasIpv4)),
    asciiTlv(TYPE_NAS_IDENTIFIER,input.nasIdentifier,/^lab-[A-Za-z0-9._:-]{3,75}$/,
      'NAS-Identifier'),
    asciiTlv(TYPE_ACCT_SESSION_ID,input.sessionId,/^lab-[A-Za-z0-9._:-]{4,95}$/,
      'Acct-Session-Id'),
    integerTlv(TYPE_EVENT_TIMESTAMP,input.eventTimestamp),
    tlv(TYPE_MESSAGE_AUTHENTICATOR,Buffer.alloc(16)),
  ]);
  const header=packetHeader(REQUEST_CODE,input.identifier,attrs.length);
  const mac=legacyMac(header,Buffer.alloc(16),attrs,secret);
  mac.copy(attrs,attrs.length-16);
  const authenticator=createHash('md5').update(header)
    .update(Buffer.alloc(16)).update(attrs).update(secret).digest();
  const packet=Buffer.concat([header,authenticator,attrs]);
  return {packet,packetSha256:hexDigest(packet),labOnly:true,
    trustedNas:false,actualDisconnectRequested:false,
    networkTrafficSent:false,customerAccessChanged:false};
}

/**
 * Verifies a laboratory response *against the exact request bytes*.
 * A valid synthetic ACK does NOT mean a router has disconnected a user.
 */
export function inspectOfflineRadiusDisconnectResponse(
  request:Buffer,response:Buffer,secret:Buffer,
):DisconnectLabResponse {
  requireSecret(secret);
  checkFrame(request,[REQUEST_CODE]);
  checkFrame(response,[ACK_CODE,NAK_CODE]);
  if (response[1]!==request[1]) {
    throw new InputError('Disconnect response Identifier does not match its request.');
  }
  // First enforce the builder's documentation-only subset, then validate the
  // original request MAC + Request Authenticator.
  const reqAttributes=request.subarray(20);
  requireSyntheticRequestAttributes(reqAttributes);
  let reqOffset=0, reqMacCount=0;
  const requestZero=Buffer.from(reqAttributes);
  while(reqOffset<reqAttributes.length){
    if(reqOffset+2>reqAttributes.length)throw new InputError('Truncated Disconnect request TLV.');
    const typ=reqAttributes[reqOffset],len=reqAttributes[reqOffset+1];
    if(len<2||reqOffset+len>reqAttributes.length)throw new InputError('Malformed Disconnect request TLV.');
    if(typ===TYPE_MESSAGE_AUTHENTICATOR){
      if(len!==18)throw new InputError('Malformed Disconnect request Message-Authenticator.');
      reqMacCount++;
      requestZero.fill(0,reqOffset+2,reqOffset+18);
    }
    reqOffset+=len;
  }
  if(reqMacCount!==1)throw new InputError('A signed laboratory Disconnect request is required.');
  const reqExpectedMac=legacyMac(request.subarray(0,4),Buffer.alloc(16),requestZero,secret);
  // An offline request produced by this module places Message-Authenticator
  // last, but a validated message can still have any TLV order.
  const reqActualMac=(()=>{
    let pos=0;
    while(pos<reqAttributes.length){
      if(reqAttributes[pos]===TYPE_MESSAGE_AUTHENTICATOR)
        return reqAttributes.subarray(pos+2,pos+18);
      pos+=reqAttributes[pos+1];
    }
    return Buffer.alloc(0);
  })();
  if(reqActualMac.length!==16 || !timingSafeEqual(reqActualMac,reqExpectedMac)){
    throw new InputError('Invalid laboratory Disconnect request message MAC.',401);
  }
  const reqExpectedAuth=createHash('md5').update(request.subarray(0,4))
    .update(Buffer.alloc(16)).update(reqAttributes).update(secret).digest();
  if(!timingSafeEqual(reqExpectedAuth,request.subarray(4,20))){
    throw new InputError('Invalid laboratory Disconnect Request Authenticator.',401);
  }

  const {withZero,actual,errorCause}=zeroMessageAuthenticator(response.subarray(20));
  if(response[0]===ACK_CODE && errorCause!==null){
    throw new InputError('Synthetic ACK must not include Error-Cause.');
  }
  if(response[0]===NAK_CODE && (errorCause===null || errorCause<400 || errorCause>599)){
    throw new InputError('Synthetic NAK must supply an RFC 5176 Error-Cause.');
  }
  const expectedMac=legacyMac(response.subarray(0,4),request.subarray(4,20),withZero,secret);
  if(!timingSafeEqual(expectedMac,actual)){
    throw new InputError('Invalid laboratory Disconnect response message MAC.',401);
  }
  const expectedAuth=createHash('md5').update(response.subarray(0,4))
    .update(request.subarray(4,20)).update(response.subarray(20))
    .update(secret).digest();
  if(!timingSafeEqual(expectedAuth,response.subarray(4,20))){
    throw new InputError('Invalid laboratory Disconnect Response Authenticator.',401);
  }
  return {
    labOnly:true,sourceVerified:false,actualDisconnectConfirmed:false,
    networkTrafficSent:false,customerAccessChanged:false,
    legacyResponseAuthenticatorMatched:true,
    legacyMessageAuthenticatorMatched:true,
    outcome:response[0]===ACK_CODE?'synthetic_ack':'synthetic_nak',
    errorCause,requestSha256:hexDigest(request),responseSha256:hexDigest(response),
  };
}
