/**
 * Development-only customer order progress labels. These are INTERPRETATIONS
 * of local records, never merchant/supplier status verification. No status or
 * entitlement row is allowed to assert commercial payment or activation.
 */
export type OrderStatus =
  'awaiting_payment' | 'paid' | 'provisioning' | 'fulfilled'
  | 'cancelled' | 'failed' | 'refunded';
export type EntitlementStatus =
  'pending' | 'active' | 'exhausted' | 'expired' | 'revoked' | 'failed';
export type ProgressState =
  'recorded' | 'unverified' | 'waiting' | 'attention';

export type OrderProgressStep = {
  key:'order' | 'payment' | 'fulfilment' | 'access';
  title:string;
  state:ProgressState;
  detail:string;
};

const frozen = <T>(value:T):T => value;

export function summarizeOrderProgress(
  orderStatus:OrderStatus,
  entitlementStatus:EntitlementStatus|null,
):{steps:OrderProgressStep[];nextAction:string;externalPaymentVerified:false;providerActivationVerified:false} {
  const exceptional=['cancelled','failed','refunded'].includes(orderStatus);
  const markedPaid=['paid','provisioning','fulfilled','refunded'].includes(orderStatus);
  const markedFulfilled=orderStatus==='fulfilled';

  const paymentDetail=orderStatus==='refunded'
    ? 'Refund recorded locally; no independently reconciled refund or original payment.'
    : markedPaid
      ? 'Payment state recorded in the database; independently verified merchant evidence is unavailable.'
      : exceptional
        ? 'No verified payment receipt is available for this failed or cancelled record.'
        : 'Awaiting independent merchant payment verification. Do not send funds through this development build.';

  const fulfilmentDetail=markedFulfilled
    ? 'Order marked fulfilled locally; there is no confirmed supplier activation response.'
    : orderStatus==='provisioning'
      ? 'Provisioning state is recorded locally, but no supplier result is independently verified.'
      : exceptional
        ? 'No eligible fulfilment should be initiated for this cancelled, failed or refunded order.'
        : 'No confirmed supplier fulfilment is available.';

  const accessDetail=entitlementStatus
    ? `Local entitlement state: ${entitlementStatus.replaceAll('_',' ')}. This does not certify usable connectivity.`
    : 'No linked connectivity entitlement has been recorded for this order.';

  let nextAction:string;
  switch(orderStatus) {
    case 'awaiting_payment':
      nextAction='Payment collection is disabled in this development version. Do not send money; check back when the merchant checkout is verified and enabled.';
      break;
    case 'paid':
      nextAction='This payment marker is not external confirmation. Wait for independent merchant reconciliation and supplier readiness.';
      break;
    case 'provisioning':
      nextAction='A provisioning state is on record. Do not retry, purchase a replacement or treat it as activated until provider reconciliation is available.';
      break;
    case 'fulfilled':
      nextAction='Fulfilment is recorded locally only. Service use and eSIM installation must wait for certified supplier activation.';
      break;
    case 'cancelled':
      nextAction='This order is recorded as cancelled. It cannot activate connectivity or initiate a payment from here.';
      break;
    case 'failed':
      nextAction='This order is recorded as failed. Do not retry a payment or supplier request from this development interface.';
      break;
    case 'refunded':
      nextAction='Refund status is recorded, not bank settlement evidence. Any real-money refund must be independently verified with the merchant.';
      break;
  }

  return frozen({
    steps:[
      {key:'order',title:'Order recorded',state:'recorded',
        detail:'The order identifier, plan selection and amount are recorded in this account.'},
      {key:'payment',title:'Payment verification',
        state:exceptional?'attention':markedPaid?'unverified':'waiting',
        detail:paymentDetail},
      {key:'fulfilment',title:'Supplier fulfilment',
        state:exceptional?'attention':markedFulfilled||orderStatus==='provisioning'?'unverified':'waiting',
        detail:fulfilmentDetail},
      {key:'access',title:'Connectivity readiness',
        state:exceptional?'attention':entitlementStatus?'unverified':'waiting',
        detail:accessDetail},
    ],
    nextAction,
    externalPaymentVerified:false,
    providerActivationVerified:false,
  });
}
