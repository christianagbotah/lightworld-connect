import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyOfflineProvisioningResolution as classify } from '../src/lib/sandbox-esim-resolution-policy.ts';

test('CI-only eSIM outcomes cannot indicate provider success or activation',()=>{
  assert.deepEqual(classify('not_sent'),{
    simulationResult:'not_sent',reasonCode:'CI_NOT_SENT',operationState:'failed',
  });
  assert.deepEqual(classify('mock_ack'),{
    simulationResult:'mock_ack',reasonCode:'CI_MOCK_ACK',operationState:'ambiguous',
  });
  assert.deepEqual(classify('mock_nak'),{
    simulationResult:'mock_nak',reasonCode:'CI_MOCK_NAK',operationState:'failed',
  });
  assert.deepEqual(classify('unknown'),{
    simulationResult:'unknown',reasonCode:'CI_UNKNOWN',operationState:'ambiguous',
  });
  for(const value of ['succeeded','activated','provider_confirmed','paid','retried',
    '',null,undefined,{},['mock_ack'],true,0,'MOCK_ACK']){
    assert.throws(()=>classify(value),undefined,String(value));
  }
});
