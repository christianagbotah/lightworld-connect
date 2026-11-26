import test from 'node:test';
import assert from 'node:assert/strict';
import {stockSummary,rehearseStockTransition as step} from '../src/lib/wifi-voucher-stock-policy.ts';
const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const batch={organizationId:id(1),batchId:id(2),quantity:10,reviewState:'approved',version:0,allocations:[]};
const agent={id:id(3),organizationId:id(1),status:'registered'};
const reserve=(n,q)=>({kind:'reserve',id:id(n),quantity:q,agent});
const act=(b,kind,n)=>step(b,{kind,id:id(n)},b.version);
test('reservations conserve stock and never mutate source or perform delivery',()=>{
 const x=step(batch,reserve(4,6),0);
 assert.equal(x.summary.available,4);assert.equal(x.summary.committed,6);
 assert.equal(batch.allocations.length,0);assert.equal(x.batch.version,1);
 for(const flag of ['voucherIssued','deliveryPerformed','paymentVerified','networkActivated'])assert.equal(x[flag],false);
 assert.throws(()=>step(x.batch,reserve(5,5),1),/available stock/);
 assert.throws(()=>step(x.batch,reserve(4,1),1),/duplicates/);
});
test('only registered same-organization agents can reserve',()=>{
 for(const patch of [{status:'suspended'},{organizationId:id(9)},{id:'bad'}])
  assert.throws(()=>step(batch,{...reserve(4,1),agent:{...agent,...patch}},0),/Registered organization agent/);
});
test('unexposed reservation can release capacity but never reuse allocation identity',()=>{
 const b=step(batch,reserve(4,10),0).batch;
 const x=act(b,'release',4);
 assert.equal(x.summary.available,10);assert.equal(x.summary.released,10);
 assert.throws(()=>step(x.batch,reserve(4,1),2),/duplicates/);
 assert.throws(()=>act(x.batch,'confirm_delivery',4),/not permitted/);
 assert.equal(step(x.batch,reserve(5,10),2).summary.available,0);
});
test('uncertain delivery quarantines capacity; retirement does not recycle stock',()=>{
 const b=step(batch,reserve(4,10),0).batch;
 const u=act(b,'mark_uncertain',4);
 assert.equal(u.summary.uncertain,10);assert.equal(u.summary.available,0);
 assert.throws(()=>act(u.batch,'release',4),/not permitted/);
 const r=act(u.batch,'retire',4);
 assert.equal(r.summary.retired,10);assert.equal(r.summary.available,0);
 assert.throws(()=>step(r.batch,reserve(5,1),3),/available stock/);
});
test('confirmed delivery is terminal except retirement; uncertain delivery can reconcile',()=>{
 const u=act(step(batch,reserve(4,6),0).batch,'mark_uncertain',4);
 const d=act(u.batch,'confirm_delivery',4);
 assert.equal(d.summary.delivered,6);assert.equal(d.summary.available,4);
 assert.throws(()=>act(d.batch,'release',4),/not permitted/);
 assert.throws(()=>act(d.batch,'confirm_delivery',4),/not permitted/);
 assert.equal(act(d.batch,'retire',4).summary.retired,6);
});
test('stale, malformed or unapproved snapshots fail closed',()=>{
 assert.throws(()=>step(batch,reserve(4,1),1),/version/);
 for(const patch of [{reviewState:'draft'},{quantity:0},{version:-1},{quantity:1.5},{organizationId:'invalid'}])
  assert.throws(()=>stockSummary({...batch,...patch}),/Invalid approved/);
 const a={id:id(4),agentId:agent.id,quantity:6,state:'reserved'};
 assert.throws(()=>stockSummary({...batch,allocations:[a,a]}),/Invalid stock allocation/);
 assert.throws(()=>stockSummary({...batch,allocations:[a,{...a,id:id(5)}]}),/capacity exceeded/);
 assert.throws(()=>step(batch,{...reserve(4,1),quantity:0},0),/available stock/);
 assert.throws(()=>act(batch,'release',4),/unavailable/);
});
