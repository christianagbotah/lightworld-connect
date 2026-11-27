import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { validateSandboxTriageRequest } from '../src/lib/sandbox-esim-triage-policy.ts';

function valid() {
  return {
    action:'investigating',
    reasonCode:'CI_STALE_LEASE',
    expectedVersion:0,
    requestId:randomUUID(),
  };
}

test('sandbox triage only accepts bounded structured actions without arbitrary metadata', () => {
  const first = valid();
  assert.deepEqual(validateSandboxTriageRequest(first),first);
  for(const action of ['escalated','on_hold']){
    const received=validateSandboxTriageRequest({...valid(),action});
    assert.equal(received.action,action);
  }
  for(const reasonCode of [
    'CI_STALE_LEASE','CI_MOCK_OUTCOME','CI_UNCONFIRMED','CI_OPERATOR_FOLLOWUP',
  ]){
    assert.equal(validateSandboxTriageRequest({...valid(),reasonCode}).reasonCode,reasonCode);
  }
  for(const payload of [
    {...valid(),action:'resolved'},
    {...valid(),action:'retry'},
    {...valid(),reasonCode:'CI_REAL_PROVIDER_ACK'},
    {...valid(),expectedVersion:-1},
    {...valid(),expectedVersion:10000},
    {...valid(),expectedVersion:0.4},
    {...valid(),expectedVersion:'0'},
    {...valid(),requestId:'unsafe'},
    {...valid(),activationCode:'LPA:1$secret'},
    {...valid(),supplierReference:'provider-private'},
    {...valid(),customerEmail:'customer@example.invalid'},
    {...valid(),note:'free-text'},
    {...valid(),paid:true},
  ]){
    assert.throws(()=>validateSandboxTriageRequest(payload),error=>error?.status===400);
  }
});
