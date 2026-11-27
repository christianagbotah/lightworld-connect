import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeOrderProgress } from '../src/lib/order-status-policy.ts';

const statuses=[
  'awaiting_payment','paid','provisioning','fulfilled',
  'cancelled','failed','refunded',
];
const entitlementStates=[null,'pending','active','exhausted','expired','revoked','failed'];

test('customer order progress never claims independently verified cash or activation',()=>{
  for(const orderStatus of statuses) {
    for(const entitlementStatus of entitlementStates) {
      const result=summarizeOrderProgress(orderStatus,entitlementStatus);
      assert.deepEqual(result.steps.map(step=>step.key),
        ['order','payment','fulfilment','access']);
      assert.deepEqual(result.steps.length,4);
      assert.equal(result.steps[0].state,'recorded');
      assert.equal(result.externalPaymentVerified,false);
      assert.equal(result.providerActivationVerified,false);
      assert.ok(result.nextAction.length>35);
      for(const step of result.steps) {
        assert.ok(['recorded','unverified','waiting','attention'].includes(step.state));
        assert.ok(step.title.length>3 && step.detail.length>20);
      }
      assert.notEqual(result.steps[1].state,'recorded',
        'A local database payment state must not count as verified payment');
      assert.notEqual(result.steps[2].state,'recorded',
        'A local database fulfilment state is not a supplier receipt');
      assert.notEqual(result.steps[3].state,'recorded',
        'Even an active recorded entitlement is not certified live service');
    }
  }
});

test('local paid/fulfilled/refunded markers are explicitly unverified',()=>{
  for(const status of ['paid','provisioning','fulfilled']) {
    const result=summarizeOrderProgress(status,'active');
    assert.equal(result.steps[1].state,'unverified');
    assert.match(result.steps[1].detail,/independently verified|independent merchant/i);
    assert.equal(result.steps[3].state,'unverified');
    assert.match(result.steps[3].detail,/does not certify usable connectivity/i);
  }
  const refunded=summarizeOrderProgress('refunded',null);
  assert.equal(refunded.steps[1].state,'attention');
  assert.match(refunded.nextAction,/not bank settlement evidence/i);
  const failed=summarizeOrderProgress('failed',null);
  assert.equal(failed.steps[2].state,'attention');
  const awaiting=summarizeOrderProgress('awaiting_payment',null);
  assert.match(awaiting.nextAction,/Do not send money/);
  const provisioning=summarizeOrderProgress('provisioning',null);
  assert.match(provisioning.nextAction,/Do not retry/);
});
