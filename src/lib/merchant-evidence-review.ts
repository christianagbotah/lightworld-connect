/**
 * Vendor-neutral merchant EVIDENCE COMPARISON ONLY.
 *
 * Not a webhook verifier, merchant API client, signature verifier, payment
 * ledger, or authorizer. A candidate match MUST NOT mark an order paid or
 * issue network access: a caller could fabricate these inputs. Before any
 * commercial use, independently authenticate each source at ingestion,
 * persist immutable signed evidence under restricted roles and reconcile
 * merchant statements/refunds against an audited ledger.
 */
export type MerchantPaymentState = 'success' | 'pending' | 'failed' | 'refunded' | 'chargeback';
export type MerchantReviewReason =
  | 'INVALID_INPUT' | 'EVIDENCE_MISSING' | 'PROVIDER_MISMATCH'
  | 'ORDER_MISMATCH' | 'REFERENCE_MISMATCH' | 'CURRENCY_MISMATCH'
  | 'AMOUNT_MISMATCH' | 'NON_FINAL_PAYMENT' | 'REVERSED_PAYMENT'
  | 'STATEMENT_INVALID' | 'STALE_EVIDENCE' | 'TIMESTAMP_INVALID';

export type MerchantOrderSnapshot = {
  orderId:string;
  providerId:string;
  merchantReference:string;
  amountMinor:string;
  currency:'GHS';
};

export type MerchantPaymentObservation = {
  orderId:string;
  providerId:string;
  merchantReference:string;
  transactionReference:string;
  amountMinor:string;
  currency:string;
  status:MerchantPaymentState;
  observedAt:string;
};

export type MerchantSettlementObservation = {
  providerId:string;
  merchantReference:string;
  transactionReference:string;
  settlementId:string;
  grossMinor:string;
  feeMinor:string;
  netMinor:string;
  currency:string;
  observedAt:string;
  reversed:boolean;
};

export type MerchantReviewResult = {
  decision:'blocked' | 'needs_review' | 'candidate_match';
  reason:MerchantReviewReason | 'REVIEW_ONLY';
  /** Intentionally permanent false until separate authenticated transport
   *  and privileged, audited persistence paths are implemented. */
  independentlyVerified:false;
  authorizedToMarkPaid:false;
  authorizedToProvision:false;
  authorizedToRefund:false;
};

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const REFERENCE=/^[a-zA-Z0-9][a-zA-Z0-9._-]{7,119}$/;
const PROVIDER=/^[a-z][a-z0-9_-]{2,39}$/;
const MINOR=/^(0|[1-9][0-9]{0,18})$/;
const MAX_MINOR=9223372036854775807n;
const MAX_AGE_MS=48*60*60*1000;
const FUTURE_TOLERANCE_MS=5*60*1000;
const report=(decision:MerchantReviewResult['decision'],reason:MerchantReviewResult['reason']):MerchantReviewResult=>({
  decision,reason,
  independentlyVerified:false,
  authorizedToMarkPaid:false,
  authorizedToProvision:false,
  authorizedToRefund:false,
});

function minor(raw:unknown):bigint|null {
  if(typeof raw!=='string'||!MINOR.test(raw))return null;
  const value=BigInt(raw);
  return value<=MAX_MINOR?value:null;
}
function timestamp(raw:unknown,now:number):'ok'|'stale'|'invalid' {
  if(typeof raw!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(raw))return 'invalid';
  const parsed=Date.parse(raw);
  if(!Number.isFinite(parsed)) return 'invalid';
  // Date.parse may normalize impossible dates (for example 31 February).
  // Require round-trip equivalence to the exact UTC timestamp supplied.
  const canonical=raw.replace(/(?:\.(\d{1,3}))?Z$/,(_match,fraction?:string)=>
    '.'+(fraction??'').padEnd(3,'0')+'Z');
  if(new Date(parsed).toISOString()!==canonical) return 'invalid';
  if(parsed>now+FUTURE_TOLERANCE_MS) return 'invalid';
  if(now-parsed>MAX_AGE_MS)return 'stale';
  return 'ok';
}

/**
 * Compares three separately acquired pieces of evidence supplied by a caller.
 * The comparison has NO means of determining whether any evidence was
 * actually obtained from a merchant, bank, or verified webhook, so a positive
 * match remains 'candidate_match' / REVIEW_ONLY.
 *
 * Duplicate, expired, mismatched, partial or reversed evidence fails closed.
 * Reconciled net settlement may be smaller than gross by a recorded fee.
 */
export function reviewMerchantEvidence(
  order:MerchantOrderSnapshot,
  callback:MerchantPaymentObservation|null,
  lookup:MerchantPaymentObservation|null,
  settlement:MerchantSettlementObservation|null,
  nowMs=Date.now(),
):MerchantReviewResult {
  if(!order||typeof order!=='object'||
     !UUID.test(order.orderId)||
     !PROVIDER.test(order.providerId)||
     !REFERENCE.test(order.merchantReference)||
     order.currency!=='GHS'||!Number.isSafeInteger(nowMs)||nowMs<=0||
     minor(order.amountMinor)===null||minor(order.amountMinor)===0n) {
    return report('blocked','INVALID_INPUT');
  }
  if(!callback||!lookup||!settlement)return report('needs_review','EVIDENCE_MISSING');

  for(const observed of [callback,lookup]) {
    if(typeof observed!=='object'||!observed||
       !UUID.test(observed.orderId??'')||
       !PROVIDER.test(observed.providerId??'')||
       !REFERENCE.test(observed.merchantReference??'')||
       !REFERENCE.test(observed.transactionReference??'')||
       minor(observed.amountMinor)===null||
       !['success','pending','failed','refunded','chargeback'].includes(observed.status)) {
      return report('blocked','INVALID_INPUT');
    }
  }
  if(typeof settlement!=='object'||
     !PROVIDER.test(settlement.providerId??'')||
     !REFERENCE.test(settlement.merchantReference??'')||
     !REFERENCE.test(settlement.transactionReference??'')||
     !REFERENCE.test(settlement.settlementId??'')||
     typeof settlement.reversed!=='boolean'||
     minor(settlement.grossMinor)===null||
     minor(settlement.feeMinor)===null||
     minor(settlement.netMinor)===null) {
    return report('blocked','INVALID_INPUT');
  }
  if(callback.providerId!==order.providerId||
     lookup.providerId!==order.providerId||
     settlement.providerId!==order.providerId) {
    return report('blocked','PROVIDER_MISMATCH');
  }
  if(callback.orderId!==order.orderId||lookup.orderId!==order.orderId){
    return report('blocked','ORDER_MISMATCH');
  }
  if(callback.merchantReference!==order.merchantReference||
     lookup.merchantReference!==order.merchantReference||
     settlement.merchantReference!==order.merchantReference||
     callback.transactionReference!==lookup.transactionReference||
     callback.transactionReference!==settlement.transactionReference) {
    return report('blocked','REFERENCE_MISMATCH');
  }
  if(callback.currency!==order.currency||
     lookup.currency!==order.currency||
     settlement.currency!==order.currency) {
    return report('blocked','CURRENCY_MISMATCH');
  }
  if(minor(callback.amountMinor)!==minor(order.amountMinor)||
     minor(lookup.amountMinor)!==minor(order.amountMinor)||
     minor(settlement.grossMinor)!==minor(order.amountMinor)) {
    return report('blocked','AMOUNT_MISMATCH');
  }
  if(callback.status==='chargeback'||lookup.status==='chargeback'||
     callback.status==='refunded'||lookup.status==='refunded'||
     settlement.reversed) {
    return report('blocked','REVERSED_PAYMENT');
  }
  if(callback.status!=='success'||lookup.status!=='success') {
    return report('needs_review','NON_FINAL_PAYMENT');
  }
  if(minor(settlement.feeMinor)!>minor(settlement.grossMinor)!||
     minor(settlement.netMinor)!+minor(settlement.feeMinor)! !==minor(settlement.grossMinor)!) {
    return report('blocked','STATEMENT_INVALID');
  }
  const times=[
    timestamp(callback.observedAt,nowMs),
    timestamp(lookup.observedAt,nowMs),
    timestamp(settlement.observedAt,nowMs),
  ];
  if(times.includes('invalid'))return report('blocked','TIMESTAMP_INVALID');
  if(times.includes('stale'))return report('needs_review','STALE_EVIDENCE');
  return report('candidate_match','REVIEW_ONLY');
}
