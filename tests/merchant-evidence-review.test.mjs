import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewMerchantEvidence } from '../src/lib/merchant-evidence-review.ts';

const now=Date.parse('2026-11-24T12:00:00.000Z');
const order={
  orderId:'d3c2218b-99d6-4b34-bb88-4d7d2feab430',
  providerId:'hubtel_pending_certification',
  merchantReference:'lwc-order-2026-000001',
  currency:'GHS',
  amountMinor:'101005',
};
const callback={
  orderId:order.orderId,
  providerId:order.providerId,
  merchantReference:order.merchantReference,
  transactionReference:'provider-txn-00000001',
  amountMinor:order.amountMinor,
  currency:order.currency,
  status:'success',
  observedAt:'2026-11-24T11:54:00.000Z',
};
const lookup={...callback,observedAt:'2026-11-24T11:56:00.000Z'};
const statement={
  providerId:order.providerId,
  merchantReference:order.merchantReference,
  transactionReference:callback.transactionReference,
  settlementId:'statement-batch-000001',
  grossMinor:order.amountMinor,
  feeMinor:'1005',
  netMinor:'100000',
  currency:'GHS',
  observedAt:'2026-11-24T11:59:00.000Z',
  reversed:false,
};
const evaluate=(changes={})=>reviewMerchantEvidence(
  changes.order??order,
  changes.callback===undefined?callback:changes.callback,
  changes.lookup===undefined?lookup:changes.lookup,
  changes.statement===undefined?statement:changes.statement,
  changes.nowMs??now,
);
const expectedFlags={
  independentlyVerified:false,
  authorizedToMarkPaid:false,
  authorizedToProvision:false,
  authorizedToRefund:false,
};
const verifySafe=(r)=>{
  assert.deepEqual(Object.fromEntries(Object.keys(expectedFlags)
    .map(key=>[key,r[key]])),expectedFlags);
  assert.ok(['blocked','needs_review','candidate_match'].includes(r.decision));
  assert.equal(Object.keys(r).sort().join(','),[
    'authorizedToMarkPaid','authorizedToProvision','authorizedToRefund',
    'decision','independentlyVerified','reason',
  ].sort().join(','));
  assert.doesNotMatch(JSON.stringify(r),/provider-txn|lwc-order|merchant-secret/);
};

test('three records may match mathematically but NEVER authorize a payment',()=>{
  const result=evaluate();
  assert.equal(result.decision,'candidate_match');
  assert.equal(result.reason,'REVIEW_ONLY');
  verifySafe(result);
  const noFee=evaluate({statement:{...statement,feeMinor:'0',netMinor:order.amountMinor}});
  assert.equal(noFee.decision,'candidate_match');
  verifySafe(noFee);
});

test('missing independent records cannot become a candidate',()=>{
  for(const field of ['callback','lookup','statement']){
    const result=evaluate({[field]:null});
    assert.deepEqual(result,{decision:'needs_review',
      reason:'EVIDENCE_MISSING',...expectedFlags});
  }
});

test('provider, order ID and references must agree at all three points',()=>{
  for(const field of ['callback','lookup','statement']){
    const base=field==='callback'?callback:field==='lookup'?lookup:statement;
    const provider=evaluate({[field]:{...base,providerId:'other_provider'}});
    assert.equal(provider.reason,'PROVIDER_MISMATCH');
    verifySafe(provider);
    const merchant=evaluate({[field]:{...base,merchantReference:'other-merchant-ref'}});
    assert.equal(merchant.reason,'REFERENCE_MISMATCH');
    verifySafe(merchant);
    const txn=evaluate({[field]:{...base,transactionReference:'other-transaction-ref'}});
    assert.equal(txn.reason,'REFERENCE_MISMATCH');
    verifySafe(txn);
  }
  for(const field of ['callback','lookup']){
    const base=field==='callback'?callback:lookup;
    const result=evaluate({[field]:{...base,orderId:'3348fe1e-558b-42ea-96a7-fc56e05d39af'}});
    assert.equal(result.reason,'ORDER_MISMATCH');
  }
});

test('penny precision and currency are mandatory; fees must reconcile',()=>{
  for(const field of ['callback','lookup','statement']){
    const base=field==='statement'?statement:field==='callback'?callback:lookup;
    const currency=evaluate({[field]:{...base,currency:'USD'}});
    assert.equal(currency.reason,'CURRENCY_MISMATCH');
    const amountField=field==='statement'?'grossMinor':'amountMinor';
    const amount=evaluate({[field]:{...base,[amountField]:'101004'}});
    assert.equal(amount.reason,'AMOUNT_MISMATCH');
    verifySafe(amount);
  }
  for(const [feeMinor,netMinor] of [
    ['1006','100000'],
    ['101006','0'],
    ['1005','100002'],
  ]) {
    const result=evaluate({statement:{...statement,feeMinor,netMinor}});
    assert.equal(result.reason,'STATEMENT_INVALID');
    verifySafe(result);
  }
});

test('failed, pending, refunded, charged back and statement reversal fail closed',()=>{
  for(const field of ['callback','lookup']){
    for(const status of ['pending','failed']){
      const result=evaluate({[field]:{...(field==='callback'?callback:lookup),status}});
      assert.equal(result.decision,'needs_review');
      assert.equal(result.reason,'NON_FINAL_PAYMENT');
      verifySafe(result);
    }
    for(const status of ['refunded','chargeback']){
      const result=evaluate({[field]:{...(field==='callback'?callback:lookup),status}});
      assert.equal(result.decision,'blocked');
      assert.equal(result.reason,'REVERSED_PAYMENT');
      verifySafe(result);
    }
  }
  const reversed=evaluate({statement:{...statement,reversed:true}});
  assert.equal(reversed.reason,'REVERSED_PAYMENT');
  verifySafe(reversed);
});

test('stale, malformed, and future evidence is not a match',()=>{
  for(const field of ['callback','lookup','statement']){
    const base=field==='callback'?callback:field==='lookup'?lookup:statement;
    const stale=evaluate({[field]:{...base,observedAt:'2026-11-20T07:00:00.000Z'}});
    assert.equal(stale.decision,'needs_review');
    assert.equal(stale.reason,'STALE_EVIDENCE');
    const invalid=evaluate({[field]:{...base,observedAt:'2026-11-24T99:99:99Z'}});
    assert.equal(invalid.decision,'blocked');
    assert.equal(invalid.reason,'TIMESTAMP_INVALID');
    const future=evaluate({[field]:{...base,observedAt:'2026-11-24T12:06:00.000Z'}});
    assert.equal(future.reason,'TIMESTAMP_INVALID');
    const impossible=evaluate({[field]:{...base,observedAt:'2026-02-31T11:00:00Z'}});
    assert.equal(impossible.reason,'TIMESTAMP_INVALID');
    const nonUtc=evaluate({[field]:{...base,observedAt:'2026-11-24T11:59:00+00:00'}});
    assert.equal(nonUtc.reason,'TIMESTAMP_INVALID');
  }
  assert.equal(evaluate({
    statement:{...statement,observedAt:'2026-11-24T11:59:00Z'},
  }).decision,'candidate_match');
  assert.equal(evaluate({
    statement:{...statement,observedAt:'2026-11-24T11:59:00.5Z'},
  }).decision,'candidate_match');
});

test('malformed amounts, references and identifiers never pass',()=>{
  for(const raw of ['-1','1.0','01','1e3','9223372036854775808','1'.repeat(100)]){
    const result=evaluate({callback:{...callback,amountMinor:raw}});
    assert.equal(result.reason,'INVALID_INPUT',raw);
    verifySafe(result);
  }
  for(const changes of [
    {order:{...order,orderId:'not-a-uuid'}},
    {order:{...order,amountMinor:'0'}},
    {order:{...order,amountMinor:100}},
    {order:{...order,merchantReference:'short'}},
    {order:{...order,currency:'USD'}},
    {order:{...order,providerId:'UPPERCASE'}},
    {callback:{...callback,transactionReference:'x'}},
    {lookup:{...lookup,status:'paid'}},
    {statement:{...statement,settlementId:''}},
    {statement:{...statement,reversed:'false'}},
  ]) {
    const result=evaluate(changes);
    assert.equal(result.reason,'INVALID_INPUT',JSON.stringify(changes));
    verifySafe(result);
  }
  for(const nowMs of [0,-1,Number.MAX_SAFE_INTEGER+1]) {
    assert.equal(evaluate({nowMs}).reason,'INVALID_INPUT');
  }
});

test('the comparison policy does not mutate any supplied evidence',()=>{
  const pristine=JSON.stringify({order,callback,lookup,statement});
  const first=evaluate();
  assert.equal(first.decision,'candidate_match');
  assert.equal(JSON.stringify({order,callback,lookup,statement}),pristine);
  assert.equal(evaluate().reason,first.reason);
});
