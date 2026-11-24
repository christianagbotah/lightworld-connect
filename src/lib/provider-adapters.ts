// Interface definitions for future contracted suppliers.
// Payment provider interfaces remain deliberately unconnected until contracts,
// signed callback certification, transaction lookup and settlement are approved.
export type {
  MerchantSignedCallbackVerifier,
  MerchantTransactionLookup,
  MerchantSettlementStatementSource,
  MerchantIntegrationCertification,
} from './merchant-provider-contract';
// DO NOT attach real credentials or imply successful provisioning.
// Supplier activationCode is highly sensitive and transient: any future
// service consuming it MUST immediately encrypt it using
// sealEsimActivationData (bound to entitlementId + supplierReference), avoid
// logging/telemetry/API serialization, and control any eventual one-time
// customer reveal with independent re-authentication and audit. The adapter
// alone NEVER marks a commercial order paid or an entitlement active.
export type ProvisioningResult =
  | { status: 'provisioned'; supplierReference: string; activationCode?: string }
  | { status: 'pending'; supplierReference: string }
  | { status: 'failed'; supplierReference?: string; reason: string };

export interface EsimProvider {
  readonly providerId: string;
  checkCoverage(countryCode: string): Promise<{ supported: boolean; networks: string[] }>;
  provision(input: { orderId: string; supplierPlanId: string; idempotencyKey: string }): Promise<ProvisioningResult>;
  queryUsage(supplierReference: string): Promise<{ bytesUsed: bigint; checkedAt: string }>;
}

export interface HotspotAccessProvider {
  readonly providerId: string;
  authorize(input: { sessionId: string; gatewayId: string; userId: string; quotaBytes?: bigint; expiresAt: string }): Promise<ProvisioningResult>;
  disconnect(input: { sessionId: string; gatewayId: string; reason: string }): Promise<boolean>;
  queryUsage(input: { sessionId: string; gatewayId: string }): Promise<{ bytesUsed: bigint; checkedAt: string }>;
}

export const providerStatus = [
  { name: 'eSIM supplier', status: 'not_connected', mode: 'mock only' },
  { name: 'MikroTik / FreeRADIUS', status: 'not_connected', mode: 'architecture ready' },
  { name: 'Hubtel payments', status: 'not_connected', mode: 'sandbox integration pending' },
  { name: 'Paystack payments', status: 'not_connected', mode: 'sandbox integration pending' },
  { name: 'Flutterwave payments', status: 'not_connected', mode: 'sandbox integration pending' },
  { name: 'Partner network backhaul', status: 'not_connected', mode: 'commercial validation pending' },
] as const;
