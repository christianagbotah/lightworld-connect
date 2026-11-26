// Pure development-only policy. All identities, roles and versions MUST come
// from trusted, locked server records, never a client's claims. No issuance.
export type ApprovalState='draft'|'submitted'|'approved'|'rejected'|'cancelled';
export type ApprovalAction='submit'|'approve'|'reject'|'cancel';
export type ApprovalSnapshot={
 organizationId:string;draftId:string;makerId:string;state:ApprovalState;version:number;
};
export type ApprovalActor={
 id:string;organizationId:string;role:'platform_admin'|'partner_admin'|'partner_viewer';
 organizationStatus:'pending'|'active'|'suspended';recentVerifiedMfa:boolean;
};
export class VoucherApprovalError extends Error {
 readonly status:400|403|409;
 constructor(message:string,status:400|403|409){super(message);this.status=status;}
}
const uuid=(s:unknown)=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
export function rehearseVoucherApproval(snapshot:ApprovalSnapshot,actor:ApprovalActor,action:ApprovalAction,expectedVersion:number){
 if(!snapshot||!actor||![snapshot.organizationId,snapshot.draftId,snapshot.makerId,actor.id,actor.organizationId].every(uuid)||
  !['submit','approve','reject','cancel'].includes(action)||!Number.isSafeInteger(expectedVersion)||expectedVersion<0||
  !Number.isSafeInteger(snapshot.version)||snapshot.version<0)
  throw new VoucherApprovalError('Invalid approval input.',400);
 const consistent=(snapshot.state==='draft'&&snapshot.version===0)||
  (snapshot.state==='submitted'&&snapshot.version===1)||
  ((snapshot.state==='approved'||snapshot.state==='rejected')&&snapshot.version===2)||
  (snapshot.state==='cancelled'&&(snapshot.version===1||snapshot.version===2));
 if(!consistent)throw new VoucherApprovalError('Invalid approval snapshot.',409);
 if(actor.organizationId.toLowerCase()!==snapshot.organizationId.toLowerCase()||
  !['platform_admin','partner_admin'].includes(actor.role)||actor.recentVerifiedMfa!==true||
  !['pending','active'].includes(actor.organizationStatus))
  throw new VoucherApprovalError('Recent authorized MFA session required.',403);
 if(expectedVersion!==snapshot.version)throw new VoucherApprovalError('Approval version changed.',409);
 const maker=actor.id.toLowerCase()===snapshot.makerId.toLowerCase();
 let next:ApprovalState;
 if(action==='submit'&&snapshot.state==='draft'){
  if(!maker)throw new VoucherApprovalError('Only the draft maker can submit.',403);
  next='submitted';
 }else if(action==='cancel'&&(snapshot.state==='draft'||snapshot.state==='submitted')){
  if(!maker)throw new VoucherApprovalError('Only the draft maker can cancel.',403);
  next='cancelled';
 }else if((action==='approve'||action==='reject')&&snapshot.state==='submitted'){
  if(maker||actor.role!=='platform_admin')throw new VoucherApprovalError('Independent platform review required.',403);
  next=action==='approve'?'approved':'rejected';
 }else{
  throw new VoucherApprovalError('Approval transition not permitted.',409);
 }
 return {organizationId:snapshot.organizationId,draftId:snapshot.draftId,
  priorState:snapshot.state,state:next,version:snapshot.version+1,action,actorId:actor.id,
  developmentOnly:true as const,approvalIsRehearsal:true as const,issuanceAuthorized:false as const,
  voucherIssued:false as const,paymentVerified:false as const,networkActivated:false as const};
}
