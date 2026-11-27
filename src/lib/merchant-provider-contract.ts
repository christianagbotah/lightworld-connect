import type {
  MerchantPaymentObservation,
  MerchantSettlementObservation,
} from './merchant-evidence-review';

/**
 * Planned contracted merchant integration. Type contracts ONLY:
 * there is no registration, provider transport, secret storage, checkout,
 * live webhook route, external request or payment-state writer.
 *
 * Provider-specific implementations must be independently certified and
 * restricted to their source of truth. Implementing these interfaces does
 * NOT grant permission to mark orders paid or issue connectivity.
 */
export interface MerchantSignedCallbackVerifier {
  /** Stable, vetted merchant account/provider identity, never user-selected. */
  readonly providerId:string;
  /**
   * Verify the provider's documented raw-body signature scheme, authenticated
   * merchant/account identity, timestamp tolerance, event type and idempotency
   * against an immutable inbox. Reject unsigned/invalid callbacks before
   * decoding normalized fields. Do not log secret headers or raw payloads.
   */
  verifySignedCallback(input:{
    rawBody:Uint8Array;
    headers:Readonly<Record<string,string|undefined>>;
    receivedAt:string;
  }):Promise<MerchantPaymentObservation>;
}

export interface MerchantTransactionLookup {
  readonly providerId:string;
  /**
   * Must query the real provider API independently over authenticated TLS.
   * Never reuse decoded callback claims as a substitute for provider lookup.
   */
  getTransaction(input:{
    transactionReference:string;
    merchantReference:string;
  }):Promise<MerchantPaymentObservation>;
}

export interface MerchantSettlementStatementSource {
  readonly providerId:string;
  /**
   * Obtain a privileged, provider-attested settlement record / merchant
   * statement, with immutable evidence of the source, currency, gross,
   * recorded merchant fee, net, refunds and chargebacks. A matching callback
   * and provider lookup are not settlement proof.
   */
  getSettledTransaction(input:{
    transactionReference:string;
    merchantReference:string;
  }):Promise<MerchantSettlementObservation|null>;
}

/**
 * Required runbook before connection:
 *   1. Document provider webhook signature/canonicalization spec, replay
 *      resistance and merchant identity claims, verify authentic raw bytes.
 *   2. Protect provider lookup/settlement credentials separately, pin
 *      operational boundaries, and implement retry/timeouts/rate limits.
 *   3. Match all evidence against a locked immutable DB order snapshot.
 *   4. Persist authenticated evidence immutably with least-privilege roles,
 *      idempotency and separate audit before any commercial state transition.
 *   5. Account for multiple payments, partial/refunded amounts, settlement
 *      delays, charges, fees, taxes, disputes and change of supplier.
 *   6. Pass provider certification and independent release controls.
 *
 * A "candidate_match" from merchant-evidence-review is NEVER authorization.
 */
export type MerchantIntegrationCertification = {
  providerId:string;
  contractReviewedAt:string;
  callbackSignatureTestedAt:string;
  independentLookupTestedAt:string;
  settlementReconciliationTestedAt:string;
  securityApprovedAt:string;
  operationalApprovedAt:string;
};
