import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  rehearseOfflineRadiusQuotaDisconnect as rehearse,
} from '../src/lib/radius-quota-rehearsal.ts';

const SECRET=Buffer.from('offline-test-only-radius-secret-2026');
const ACK='29490026efdc12b0874a3e9e9dcfcbf0b12e1e85501292e4f2b1b3b4c77e0b404e8bad1a8333';
const NAK='2a49002c0e51f86ccd1c997dbc3a7505b42288c05012d4a0be21853493a02e614f75857b60fe6506000001f7';
function tlv(type,content){
  return Buffer.concat([Buffer.from([type,content.length+2]),content]);
}
function num(type,value){
  const data=Buffer.alloc(4);data.writeUInt32BE(value);
  return tlv(type,data);
}
function str(type,value){return tlv(type,Buffer.from(value,'ascii'));}
function accounting({status=3,input=0,output=0,seconds=0,identifier=1,
  sessionId='lab-session-0001',nasIdentifier='lab-router-001',eventTime=1780000000}={}){
  const attrs=Buffer.concat([
    str(32,nasIdentifier),str(44,sessionId),
    num(40,status),num(42,input),num(43,output),
    num(46,seconds),num(55,eventTime),
  ]);
  const header=Buffer.alloc(4);
  header[0]=4;header[1]=identifier;header.writeUInt16BE(attrs.length+20,2);
  const checksum=createHash('md5').update(header).update(Buffer.alloc(16))
    .update(attrs).update(SECRET).digest();
  return Buffer.concat([header,checksum,attrs]);
}
const fixture={
  nasIdentifier:'lab-router-001',nasIpv4:'192.0.2.77',
  sessionId:'lab-session-0001',syntheticUserName:'lab-subscriber-001',
  eventTimestamp:1780000000,identifier:73,
};
function build(overrides={}){
  return {
    accountingPackets:[
      accounting({status:1,seconds:0,identifier:1}),
      accounting({status:3,input:1000,output:300,seconds:60,
        eventTime:1780000060,identifier:2}),
    ],
    accountingLabSecret:SECRET,
    quotaBytes:'1200',
    disconnectFixture:fixture,
    disconnectLabSecret:SECRET,
    ...overrides,
  };
}
const assertNoLiveAction=(result)=>{
  for(const key of ['productionSafe','trustedNas','sessionAuthorized',
    'quotaEnforced','actualDisconnectConfirmed','customerAccessChanged',
    'networkTrafficSent','billed'])assert.equal(result[key],false,key);
  assert.equal(result.labOnly,true);
};
test('offline quota crossing is advisory; missing response remains unconfirmed',()=>{
  const result=rehearse(build());
  assert.equal(result.outcome,'quota_reached_response_missing');
  assert.equal(result.quotaBytes,'1200');
  assert.equal(result.observedBytes,'1300');
  assert.equal(result.remainingBytes,'0');
  assert.equal(result.inspectedPackets,2);
  assert.equal(result.evidenceIssues.length,0);
  assert.match(result.syntheticDisconnectRequestSha256,/^[a-f0-9]{64}$/);
  assert.equal(result.syntheticResponseOutcome,null);
  assertNoLiveAction(result);
});
test('below-quota usage never claims disconnect or produces a request proposal',()=>{
  const result=rehearse(build({quotaBytes:'1500'}));
  assert.equal(result.outcome,'quota_remaining');
  assert.equal(result.remainingBytes,'200');
  assert.equal(result.syntheticDisconnectRequestSha256,null);
  assertNoLiveAction(result);
});
test('synthetic ACK and NAK are classified without claiming a physical disconnection',()=>{
  const ack=rehearse(build({syntheticResponse:Buffer.from(ACK,'hex')}));
  assert.equal(ack.outcome,'quota_reached_synthetic_ack');
  assert.equal(ack.syntheticResponseOutcome,'synthetic_ack');
  assert.equal(ack.syntheticNakErrorCause,null);
  assertNoLiveAction(ack);
  const nak=rehearse(build({syntheticResponse:Buffer.from(NAK,'hex')}));
  assert.equal(nak.outcome,'quota_reached_synthetic_nak');
  assert.equal(nak.syntheticResponseOutcome,'synthetic_nak');
  assert.equal(nak.syntheticNakErrorCause,503);
  assertNoLiveAction(nak);
});
test('a reported Stop wins even over a later duplicate Interim retransmission',()=>{
  const start=accounting({status:1,identifier:1});
  const interim=accounting({status:3,input:1000,output:300,seconds:60,
    eventTime:1780000060,identifier:2});
  const stopped=accounting({status:2,input:1010,output:300,seconds:61,
    eventTime:1780000061,identifier:3});
  const delayedRetry=accounting({status:3,input:1000,output:300,seconds:60,
    eventTime:1780000060,identifier:4});
  const result=rehearse(build({accountingPackets:[start,interim,stopped,delayedRetry],
    syntheticResponse:Buffer.from(ACK,'hex')}));
  assert.equal(result.outcome,'session_already_stopped');
  assert.equal(result.observedBytes,'1310');
  assert.equal(result.possibleRetransmissions,1);
  assert.equal(result.syntheticDisconnectRequestSha256,null);
  assertNoLiveAction(result);
});
test('missing Start, regressed counters and mismatched NAS are held for manual review',()=>{
  const withoutStart=rehearse(build({accountingPackets:[accounting({status:3,
    input:3000,output:500,seconds:60})]}));
  assert.equal(withoutStart.outcome,'review_accounting_evidence');
  assert.ok(withoutStart.evidenceIssues.includes('missing_start'));
  assertNoLiveAction(withoutStart);
  const regression=rehearse(build({accountingPackets:[
    accounting({status:1}),accounting({status:3,input:1000,output:400,seconds:60,
      eventTime:1780000060}),accounting({status:3,input:900,output:500,seconds:90,
        eventTime:1780000090}),
  ]}));
  assert.equal(regression.outcome,'review_accounting_evidence');
  assert.ok(regression.evidenceIssues.includes('input_counter_regressed'));
  const misbound=rehearse(build({accountingPackets:[
    accounting({status:1,nasIdentifier:'lab-another-nas'}),
    accounting({status:3,input:1000,output:300,seconds:60,
      eventTime:1780000060,nasIdentifier:'lab-another-nas'}),
  ]}));
  assert.equal(misbound.outcome,'review_accounting_evidence');
  assert.ok(misbound.evidenceIssues.includes('unverified_session_or_nas_mismatch'));
});
test('tampered responses and real customer/NAS values fail closed',()=>{
  const forged=Buffer.from(ACK,'hex');forged[8]^=1;
  assert.throws(()=>rehearse(build({syntheticResponse:forged})));
  assert.throws(()=>rehearse(build({disconnectFixture:{
    ...fixture,nasIpv4:'8.8.8.8',
  }})));
  assert.throws(()=>rehearse(build({disconnectFixture:{
    ...fixture,syntheticUserName:'real.customer@example.com',
  }})));
  assert.throws(()=>rehearse(build({syntheticResponse:'ack'})));
  assert.throws(()=>rehearse(build({accountingLabSecret:Buffer.from('wrong-lab-secret-not-accepted')})));
  for(const bad of ['0','-1','1.3','1e10','01','9007199254740992',200,undefined]){
    assert.throws(()=>rehearse(build({quotaBytes:bad})));
  }
});
