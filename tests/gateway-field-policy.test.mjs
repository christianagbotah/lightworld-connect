import test from 'node:test';
import assert from 'node:assert/strict';
import {validateGatewayFieldReport,gatewayFieldCheckKeys}
  from '../src/lib/gateway-field-policy.ts';

const valid=()=>({
  checkKey:'guest_isolation',reportedStatus:'reported_pass',
  expectedVersion:0,
  note:'Guest WLAN isolated from the management network in a supervised lab test.',
});
test('field checklist permits five finite self-report categories and version checks',()=>{
  for(const checkKey of gatewayFieldCheckKeys) {
    assert.deepEqual(validateGatewayFieldReport({...valid(),checkKey}),{...valid(),checkKey});
  }
  for(const bad of [
    {checkKey:'live_gateway_authorization'},{reportedStatus:'certified'},
    {reportedStatus:'approved'},{reportedStatus:'live'},
    {expectedVersion:-1},{expectedVersion:1.1},{expectedVersion:1000000},
    {expectedVersion:'0'},{note:'short note'},
    {note:' An otherwise valid field note'},
    {note:'This note has a\nmalicious line break.'},
    {note:'Some audit text contains \u202e hidden order control.'},
    {note:'A field test password: examplepass should not be stored.'},
    {note:'A lab secret=would_be_exposed and cannot be entered.'},
    {note:'r'.repeat(601)},
  ]) assert.throws(()=>validateGatewayFieldReport({...valid(),...bad}));
});
