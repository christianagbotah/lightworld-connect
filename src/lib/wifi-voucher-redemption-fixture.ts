// Pure, nonredeemable rehearsal. Facts come from trusted synthetic fixtures only.
// Never call this module from a live payment, RADIUS or entitlement path.
export type FixtureVoucher={organizationId:string;voucherId:string;siteId:string;nasId:string;state:'available'|'revoked'|'redeemed';version:number;issuedAtMs:number;expiresAtMs:number;allowanceMiB:number;receipt?:{requestId:string;customerId:string;redeemedAtMs:number}};
export type FixtureRequest={organizationId:string;siteId:string;nasId:string;customerId:string;requestId:string;expectedVersion:number};
export type FixtureEvidence={mode:'isolated-fixture';payment:'simulated_verified'|'missing';site:'approved_fixture'|'unapproved';nas:'approved_fixture'|'unapproved';agent:'registered'|'suspended'};
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const time=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=8640000000000000;
const flags={developmentOnly:true,redemptionIsRehearsal:true,redeemed:false,paymentVerified:false,entitlementCreated:false,networkActivated:false} as const;
export function rehearseFixtureRedemption(v:FixtureVoucher,r:FixtureRequest,e:FixtureEvidence,nowMs:number){
 if(!v||!r||!e||![v.organizationId,v.voucherId,v.siteId,v.nasId,r.organizationId,r.siteId,r.nasId,r.customerId,r.requestId].every(uuid)||
 !['available','revoked','redeemed'].includes(v.state)||!Number.isSafeInteger(v.version)||v.version<0||v.version>=Number.MAX_SAFE_INTEGER||
 !Number.isSafeInteger(r.expectedVersion)||r.expectedVersion<0||!time(nowMs)||!time(v.issuedAtMs)||!time(v.expiresAtMs)||v.expiresAtMs<=v.issuedAtMs||nowMs<v.issuedAtMs||
 !Number.isSafeInteger(v.allowanceMiB)||v.allowanceMiB<1||v.allowanceMiB>1048576||
 (v.state==='redeemed'?(!v.receipt||v.version<1||!uuid(v.receipt.requestId)||!uuid(v.receipt.customerId)||!time(v.receipt.redeemedAtMs)||v.receipt.redeemedAtMs<v.issuedAtMs||v.receipt.redeemedAtMs>=v.expiresAtMs||v.receipt.redeemedAtMs>nowMs):v.receipt!==undefined))throw new Error('Invalid fixture redemption snapshot.');
 const deny=()=>({...flags,outcome:'not_eligible' as const,next:v});
 if(r.organizationId!==v.organizationId||r.siteId!==v.siteId||r.nasId!==v.nasId||e.mode!=='isolated-fixture'||e.payment!=='simulated_verified'||e.site!=='approved_fixture'||e.nas!=='approved_fixture'||e.agent!=='registered')return deny();
 if(v.state==='redeemed'){
  if(v.receipt!.requestId===r.requestId&&v.receipt!.customerId===r.customerId&&r.expectedVersion===v.version-1)return {...flags,outcome:'replayed_fixture' as const,next:v};
  return deny();
 }
 if(v.state!=='available'||r.expectedVersion!==v.version||nowMs>=v.expiresAtMs)return deny();
 const next:FixtureVoucher={...v,state:'redeemed',version:v.version+1,receipt:{requestId:r.requestId,customerId:r.customerId,redeemedAtMs:nowMs}};
 return {...flags,outcome:'eligible_fixture' as const,next};
}
