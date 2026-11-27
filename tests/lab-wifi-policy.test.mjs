import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { validateLabWifiEvent,decideLabWifiEvent } from '../src/lib/lab-wifi-policy.ts';

const base=()=>({eventId:randomUUID(),gatewayId:randomUUID(),sessionKey:'pilot-test-session-001',
  sequence:1,kind:'start',inputOctets:0,outputOctets:0});
test('internal accounting event only accepts safe counters, IDs and event kinds',()=>{
  const valid=base();
  assert.deepEqual(validateLabWifiEvent(valid),valid);
  for(const update of [
    {gatewayId:'invalid'},{eventId:'invalid'},{sessionKey:'../router ;'},
    {sequence:0},{sequence:1.5},{sequence:1000000001},{kind:'authorize'},
    {inputOctets:-1},{outputOctets:-1},{inputOctets:2.5},
    {outputOctets:Number.MAX_SAFE_INTEGER+1},
  ]){
    assert.throws(()=>validateLabWifiEvent({...valid,...update}));
  }
});
test('lab accounting transitions enforce start, monotonic counters and terminal stops',()=>{
  const start=validateLabWifiEvent(base());
  assert.equal(decideLabWifiEvent(null,start),'applied');
  assert.equal(decideLabWifiEvent(null,{...start,kind:'interim'}),'invalid_transition');
  assert.equal(decideLabWifiEvent(null,{...start,sequence:2}),'invalid_transition');
  assert.equal(decideLabWifiEvent(null,{...start,inputOctets:1}),'invalid_transition');
  const active={sequence:2,state:'active',inputOctets:100,outputOctets:200};
  assert.equal(decideLabWifiEvent(active,{...start,sequence:3,kind:'interim',inputOctets:130,outputOctets:210}),'applied');
  assert.equal(decideLabWifiEvent(active,{...start,sequence:3,kind:'stop',inputOctets:130,outputOctets:210}),'applied');
  assert.equal(decideLabWifiEvent(active,{...start,sequence:3,kind:'start',inputOctets:130,outputOctets:210}),'invalid_transition');
  assert.equal(decideLabWifiEvent(active,{...start,sequence:1,kind:'interim'}),'ignored_old');
  assert.equal(decideLabWifiEvent(active,{...start,sequence:3,kind:'interim',inputOctets:99,outputOctets:210}),'rejected_counter');
  assert.equal(decideLabWifiEvent(active,{...start,sequence:3,kind:'interim',inputOctets:130,outputOctets:199}),'rejected_counter');
  const stopped={...active,state:'stopped'};
  assert.equal(decideLabWifiEvent(stopped,{...start,sequence:3,kind:'interim',inputOctets:150,outputOctets:240}),'ignored_final');
  assert.equal(decideLabWifiEvent(stopped,{...start,sequence:1,kind:'stop'}),'ignored_old');
});


test('lab quota is an immutable positive safe-integer start-only allowance',()=>{
  const start=base();
  assert.equal(validateLabWifiEvent({...start,quotaBytes:3000}).quotaBytes,3000);
  const omitted=validateLabWifiEvent(start);
  assert.equal(Object.hasOwn(omitted,'quotaBytes'),false);
  for(const cap of [0,-1,1.5,'3000',null,Number.MAX_SAFE_INTEGER+1]) {
    assert.throws(()=>validateLabWifiEvent({...start,quotaBytes:cap}),/positive safe-integer lab quota/);
  }
  for(const kind of ['interim','stop']) {
    assert.throws(()=>validateLabWifiEvent({
      ...start,kind,sequence:2,quotaBytes:3000,
    }),/positive safe-integer lab quota/);
  }
});
