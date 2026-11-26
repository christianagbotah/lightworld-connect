// Isolated nonredeemable fixture namespace. Never import into live issuance or redemption.
import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
const prefix='LWC-TEST-';
const format=/^LWC-TEST-(?:[0-9A-F]{4}-){8}[0-9A-F]{4}$/;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function checksum(payload:string):string{
 return createHash('sha256').update('lwc-fixture-code-check-v1\0'+payload,'ascii').digest('hex').slice(0,4).toUpperCase();
}
export function generateFixtureVoucherCode():string{
 const payload=randomBytes(16).toString('hex').toUpperCase();
 return prefix+payload.match(/.{4}/g)!.join('-')+'-'+checksum(payload);
}
export function isFixtureVoucherCode(code:unknown):code is string{
 if(typeof code!=='string'||code.length!==53||!format.test(code))return false;
 const segments=code.slice(prefix.length).split('-');
 const supplied=segments.pop()!;
 return timingSafeEqual(Buffer.from(supplied,'ascii'),Buffer.from(checksum(segments.join('')),'ascii'));
}
export type FixtureDigestContext={organizationId:string;keyVersion:number;key:Buffer};
function validateContext(ctx:FixtureDigestContext){
 if(!ctx||typeof ctx.organizationId!=='string'||!uuid.test(ctx.organizationId)||
  !Number.isSafeInteger(ctx.keyVersion)||ctx.keyVersion<1||ctx.keyVersion>2147483647||
  !Buffer.isBuffer(ctx.key)||ctx.key.length!==32)throw new Error('Invalid fixture digest configuration.');
}
export function digestFixtureVoucherCode(code:unknown,ctx:FixtureDigestContext):string{
 validateContext(ctx);
 if(!isFixtureVoucherCode(code))throw new Error('Invalid fixture voucher code.');
 return createHmac('sha256',ctx.key).update('lwc-fixture-voucher-digest-v1\0'+ctx.organizationId.toLowerCase()+'\0'+ctx.keyVersion+'\0'+code,'ascii').digest('hex');
}
export function matchesFixtureVoucherDigest(code:unknown,expected:unknown,ctx:FixtureDigestContext):boolean{
 validateContext(ctx);
 if(!isFixtureVoucherCode(code)||typeof expected!=='string'||expected.length!==64||!/^[0-9a-f]{64}$/.test(expected))return false;
 return timingSafeEqual(Buffer.from(digestFixtureVoucherCode(code,ctx),'hex'),Buffer.from(expected,'hex'));
}
