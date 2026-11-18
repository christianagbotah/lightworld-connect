# Security and responsible launch

This repository is an **unconnected demo**. It is not permitted to accept real customer money, impersonate a licensed operator or expose mobile eSIM activation profiles.

### Mandatory production controls
- All production pages and API routes must use strong session authentication and fine-grained RBAC.
- Tenant scoping must be derived from the authenticated principal, never merely client-provided tenant IDs.
- Payment confirmation must be server-side, signature validated, amount-currency-merchant verified, replay protected and committed transactionally.
- All purchase and fulfilment requests require persistent idempotency keys and atomic changes; reconcile ambiguous upstream outcomes.
- Store provisioning and QR data encrypted with least-privilege access and revocable, short-lived display.
- Use integer pesewas for prices. Customer cash is handled by licensed payment providers; service allowance is not a cash wallet.
- Partner hotspots operate over private WireGuard links with client isolation and access controls; no public administrative ports.
- Do not route customer Wi-Fi/mobile traffic through the platform app server.
- Encrypt and minimize PII, control retention, record consent and support Ghana data protection obligations.
- Restore procedures, monitoring, alerting, staging, vulnerability scanning and supply-chain lockfiles are release requirements.
- Isolate the service from the currently shared, incident-affected PHP hosting stack.

### Demo rules
- All plan and site inventory labelled sample.
- All order simulations return a stable DEMO-only reference and never call a payment provider.
- Demo API is disabled unless explicitly opted in via NEXT_PUBLIC_DEMO_MODE=true.
