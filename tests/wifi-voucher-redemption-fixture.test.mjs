import test from 'node:test';
import assert from 'node:assert/strict';
import {rehearseFixtureRedemption as redeem} from '../src/lib/wifi-voucher-redemption-fixture.ts';
const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const voucher={organizationId:id(1),voucherId:id(2),siteId:id(3),nasId:id(4),state:'available',version:0,issuedAtMs:1000,expiresAtMs:2000,allowanceMiB:1024};
const request={organizationId:id(1),siteId:id(3),nasId:id(4),customerId:id(5),requestId:id(6),expectedVersion:0};
const evidence={mode:'isolated-fixture',payment:'simulated_verified',site:'approved_fixture',nas:'approved_fixture',agent:'registered'};
const run=(v=voucher,r=request,e=evidence,t=1500)=>redeem(v,r,e,t);
const denied=x=>assert.equal(x.outcome,'not_eligible');
test('eligible rehearsal returns a new synthetic state without commercial effects',()=>{
 const r=run();assert.equal(r.outcome,'eligible_fixture');assert.equal(r.next.state,'redeemed');assert.equal(r.next.version,1);assert.equal(voucher.state,'available');
 for(const flag of ['redeemed','paymentVerified','entitlementCreated','networkActivated'])assert.equal(r[flag],false);
});
test('exact receipt replay remains noncommercial even after expiry',()=>{
 const first=run();const replay=run(first.next,request,evidence,2500);assert.equal(replay.outcome,'replayed_fixture');assert.deepEqual(replay.next,first.next);
 for(const patch of [{requestId:id(9)},{customerId:id(9)},{expectedVersion:1}])denied(run(first.next,{...request,...patch}));
});
test('scope and all synthetic evidence gates fail closed',()=>{
 for(const patch of [{organizationId:id(9)},{siteId:id(9)},{nasId:id(9)}])denied(run(voucher,{...request,...patch}));
 for(const patch of [{mode:'live'},{payment:'missing'},{site:'unapproved'},{nas:'unapproved'},{agent:'suspended'}])denied(run(voucher,request,{...evidence,...patch}));
});
test('expiry boundary, stale version and revoked voucher deny without mutation',()=>{
 assert.equal(run(voucher,request,evidence,1999).outcome,'eligible_fixture');denied(run(voucher,request,evidence,2000));denied(run({...voucher,state:'revoked'}));denied(run(voucher,{...request,expectedVersion:1}));
});
test('invalid snapshots, clocks and receipts are rejected',()=>{
 for(const patch of [{allowanceMiB:0},{expiresAtMs:1000},{version:-1},{state:'issued'},{receipt:{}},{state:'redeemed'}])assert.throws(()=>run({...voucher,...patch}),/Invalid fixture/);
 assert.throws(()=>run(voucher,request,evidence,999),/Invalid fixture/);
 assert.throws(()=>run(voucher,request,evidence,NaN),/Invalid fixture/);
 const first=run();assert.throws(()=>run({...first.next,receipt:{...first.next.receipt,redeemedAtMs:2000}}),/Invalid fixture/);
});
