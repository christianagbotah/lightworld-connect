import test from 'node:test';
import assert from 'node:assert/strict';
import {rehearseVoucherApproval as transition,VoucherApprovalError} from '../src/lib/wifi-voucher-approval-policy.ts';
const org='10000000-0000-4000-8000-000000000001';
const maker='10000000-0000-4000-8000-000000000002';
const reviewer='10000000-0000-4000-8000-000000000003';
const draft={organizationId:org,draftId:'10000000-0000-4000-8000-000000000004',makerId:maker,state:'draft',version:0};
const author={id:maker,organizationId:org,role:'partner_admin',organizationStatus:'pending',recentVerifiedMfa:true};
const checker={...author,id:reviewer,role:'platform_admin'};
const submitted={...draft,state:'submitted',version:1};
const denied=(fn,status)=>assert.throws(fn,e=>e instanceof VoucherApprovalError&&e.status===status);
test('maker submits; independent reviewer approves rehearsal without authorizing issuance',()=>{
 const s=transition(draft,author,'submit',0);
 assert.equal(s.state,'submitted');assert.equal(s.version,1);
 const a=transition(submitted,checker,'approve',1);
 assert.equal(a.state,'approved');assert.equal(a.version,2);
 assert.equal(a.approvalIsRehearsal,true);
 for(const flag of ['issuanceAuthorized','voucherIssued','paymentVerified','networkActivated'])assert.equal(a[flag],false);
});
test('maker cannot review own batch even as platform administrator',()=>{
 denied(()=>transition(submitted,{...checker,id:maker},'approve',1),403);
 denied(()=>transition(submitted,{...checker,id:maker},'reject',1),403);
});
test('partner administrator or viewer cannot approve, outsider cannot submit',()=>{
 denied(()=>transition(submitted,{...checker,role:'partner_admin'},'approve',1),403);
 denied(()=>transition(submitted,{...checker,role:'partner_viewer'},'approve',1),403);
 denied(()=>transition(draft,checker,'submit',0),403);
});
test('organization scope, suspension and current verified MFA are mandatory',()=>{
 for(const patch of [{organizationId:'20000000-0000-4000-8000-000000000001'},{organizationStatus:'suspended'},{recentVerifiedMfa:false},{recentVerifiedMfa:'true'},{role:'unknown'}])
  denied(()=>transition(draft,{...author,...patch},'submit',0),403);
});
test('reviewer may reject and maker may cancel only before review',()=>{
 assert.equal(transition(submitted,checker,'reject',1).state,'rejected');
 assert.equal(transition(draft,author,'cancel',0).version,1);
 assert.equal(transition(submitted,author,'cancel',1).version,2);
 denied(()=>transition(submitted,checker,'cancel',1),403);
});
test('terminal states, unsubmitted review and stale version fail closed',()=>{
 for(const state of ['approved','rejected','cancelled'])
  for(const action of ['submit','approve','reject','cancel'])
   denied(()=>transition({...draft,state,version:2},checker,action,2),409);
 denied(()=>transition(draft,checker,'approve',0),409);
 denied(()=>transition(submitted,checker,'approve',0),409);
});
test('malformed identifiers, unknown actions and inconsistent snapshots rejected',()=>{
 denied(()=>transition({...draft,draftId:'bad'},author,'submit',0),400);
 denied(()=>transition(draft,author,'issue',0),400);
 denied(()=>transition(draft,author,'submit',-1),400);
 denied(()=>transition({...draft,version:2},author,'submit',2),409);
 denied(()=>transition({...draft,state:'issued'},author,'submit',0),409);
});
