import test from 'node:test';
import assert from 'node:assert/strict';
import {planVoucherBatch,rehearseVoucherRedemption} from '../src/lib/wifi-voucher-policy.ts';
const batch={currency:'GHS',quantity:50,unitPricePesewas:500,allowanceMiB:1024,validityMinutes:1440,commissionBps:1250};
test('exact pesewa batch estimate, no sale or issuance',()=>{
 const p=planVoucherBatch(batch);
 assert.equal(p.grossPesewas,25000);assert.equal(p.commissionPesewas,3125);assert.equal(p.netPesewas,21875);
 assert.equal(p.voucherIssued,false);assert.equal(p.paymentVerified,false);assert.equal(p.networkActivated,false);
});
test('round commission down once at batch level',()=>{
 const p=planVoucherBatch({...batch,quantity:3,unitPricePesewas:101,commissionBps:1000});
 assert.equal(p.commissionPesewas,30);assert.equal(p.netPesewas,273);
});
test('reject invalid amounts, unsupported currency and excessive allocations',()=>{
 for(const patch of [{currency:'USD'},{quantity:0},{quantity:1001},{quantity:'5'},{unitPricePesewas:1.2},{unitPricePesewas:NaN},{allowanceMiB:0},{validityMinutes:43201},{commissionBps:10001}])
   assert.throws(()=>planVoucherBatch({...batch,...patch}));
});
const fixture={state:'available',issuedAtMs:1000,expiresAtMs:2000,nowMs:1999};
test('simulation eligibility only, exact expiry boundary',()=>{
 const p=rehearseVoucherRedemption(fixture);
 assert.equal(p.outcome,'eligible_for_simulation');assert.equal(p.redeemed,false);assert.equal(p.networkActivated,false);
 assert.equal(rehearseVoucherRedemption({...fixture,nowMs:2000}).outcome,'expired');
});
test('used and revoked vouchers cannot be reused',()=>{
 assert.equal(rehearseVoucherRedemption({...fixture,state:'redeemed'}).outcome,'already_redeemed');
 assert.equal(rehearseVoucherRedemption({...fixture,state:'revoked'}).outcome,'revoked');
});
test('unknown state or invalid timeline fails closed',()=>{
 for(const patch of [{state:'approved'},{nowMs:999},{expiresAtMs:1000},{issuedAtMs:-1},{nowMs:Infinity}])
   assert.throws(()=>rehearseVoucherRedemption({...fixture,...patch}));
});
