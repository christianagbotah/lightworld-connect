# Lightworld Connect architecture

## Boundaries

- The **cloud control plane** manages identity, prices, verified orders, entitlements, suppliers and partners.
- Real traffic flows **directly** through the cellular carrier or partner Wi-Fi backhaul, not through the app VPS.
- eSIM and Wi-Fi provide **separate quota/expiry entitlements**. A hypothetical unified product must hold separate allocations and a clear fulfilment policy.
- An eSIM is not magic connectivity: it still requires a supported device, a profile and a network agreement. Wi-Fi works only within access point range.

## Cloud services

1. Customer apps (Next.js web + future React Native clients).
2. Secure API (customer identity, plan catalogue, cart/order, entitlements, devices, partner portal).
3. Payment webhook inbox + transaction ledger + refund/chargeback worker.
4. eSIM provider connector with order and usage reconciliation.
5. RADIUS policy adapter (FreeRADIUS) backed by a local site router via private WireGuard.
6. NOC (site heartbeats, coverage, stock, revenue, errors, settlement).

## Data flows

Plan → price snapshot → order pending → provider payment request → validated webhook → outbox → idempotent provisioning → usage ledger → expiry/disconnect.

Use provider-reported or RADIUS accounting for authoritative usage. Client reports are advisory only. Revocation and refunds cannot be assumed until upstream confirms them.

## Implementation

- TypeScript / Next.js 16 for app and initial routes; future API decomposition with NestJS if required.
- PostgreSQL 16+ for authoritative transactions and tenant-controlled records.
- Redis-based background worker for time-sensitive fulfilment and retry queues.
- MikroTik RouterOS and FreeRADIUS as initial Wi-Fi vendor choice; RadSec or WireGuard to protect RADIUS.
- OAuth/device auth, partner RBAC, audit, encryption, no exposed public router management interfaces.

## Production blockers

See ROADMAP and SECURITY. No supplier credentials, payment endpoints or real routers are connected in this MVP.

## Development increment: customer identity

- PostgreSQL version `0002_customer_identity` creates `customer_credentials`, `customer_sessions` and `auth_rate_limits` with foreign keys and a case-insensitive email uniqueness index. Existing 0001 schema remains the baseline.
- `db/migrate.mjs` is explicitly executed with a schema gate, advisory lock and per-file transaction; no HTTP request runs migrations.
- `/api/auth/*` and `/api/account` run in Node, use parameterized SQL, a DB-backed revocable HttpOnly session and same-origin writes. Customers remain `unverified` and have no partner or admin role.
- The Next.js customer page lives at `/account`, while the public storefront, captive portal and admin **demo** remain strictly non-operational for telecom and payments.
- Mobile apps will require a separately designed token/device flow; browser cookies must not be repurposed as long-lived mobile credentials.

## Development increment: account security and demo quote lifecycle
- Migration `0003_account_security` adds independent `email_verified_at` and single-use purpose-bound hashed verification/reset challenges. SMTP uses encrypted transport except an explicitly loopback-only test mail catcher. Password updates revoke sessions transactionally.
- Migration `0004_demo_customer_quotes` creates a **separate simulation-only table**, not real `orders`. It stores server-validated snapshots, never has a paid/provisioned status, and has customer/key uniqueness, idempotent replay and a per-account write cap.
- API customer identity always comes from a server-validated HttpOnly session; callers cannot choose another customer. Demo quote history is scoped to the current customer. The storefront only saves this record when explicitly asked.
- Neither SMTP validation nor a saved demo quote is a telecom license, an order payment, an entitlement or a gateway authorization. All real-provider integrations remain unavailable.

## Development increment: partner/platform operations roles
- Migration `0005_partner_access` models `platform_staff`, scoped `organization_memberships`, and `organization_contacts`. Only existing verified customers may receive operator access; privileged role bootstrap is an explicit offline process.
- `/console` is the authenticated operations UI. `/api/console/*` derives authorization from the current server-side session and never trusts a caller-supplied organization or role as authority. Non-platform reads use membership-scoped SQL; member assignments are transactional and audited.
- Organization intake writes `pending` records; no site, gateway, carrier, payment, entitlement or partner settlement is activated. The public mock dashboard remains isolated at `/admin`.
- This is application-layer tenant scoping for development. RLS with isolated database roles and formally approved admin bootstrapping/revocation, MFA and secure deployment remain mandatory production controls.

## Development increment: multi-factor authentication
- `0006_mfa` introduces `customer_mfa` (encrypted TOTP seed, enabled/pending expiry, monotonic accepted counter), `customer_mfa_recovery_codes` (only SHA-256 hashes, consumed once), and `customer_sessions.mfa_verified_at`.
- Browser enrollment is password-confirmed and explicitly enabled by a 6-digit TOTP; subsequent logins validate the second factor inside a row-locked transaction *before* issuing a session.
- Operations RBAC checks both the application-level role and session-level MFA confirmation. Password-only login cannot access the console when a second factor is required.
- No hardware-backed WebAuthn/passkey flow, emergency account recovery or KMS rotation is included yet; this is a staged security improvement and not a production-completeness claim.

## Development increment: session governance and launch guard
- `0007_session_controls` provides non-secret random public session IDs for account-level management; token digests remain server-only and revocation always checks ownership.
- Session updates use SQL transactions and audit records. The customer can revoke a single session, all other devices, or all active sessions. New sessions cap outstanding sessions at 20; stale sessions require a fresh sign-in to change security controls.
- Production preflight fails closed while external or manual launch requirements remain unmet. No public production environment is connected by these changes.

## Internal sandbox payment-event foundation
Migration `0008_sandbox_payments` creates isolated, immutable quote-derived test intents and signed event inbox records. Browser-facing test checkouts are customer-scoped and idempotent; their amounts are taken exclusively from server-persisted demo quote snapshots. A separate loopback-only, 32+ character key-gated HMAC webhook accepts timestamped events and records accepted, mismatched or ignored-after-final decisions. Test confirmation does not mutate production order, supplier, payment or entitlement tables. A genuine payment integration must use the applicable provider's published verification rules and an independently reconciled ledger, not this custom simulator.

## Development increment: member revocation and tenant RLS prototype
- Role mutations operate within an organization lock and revalidate the actor's role under an additional row lock, preventing stale in-flight role snapshots from granting updates. Revocation marks a single organization's membership suspended; it does not change identities in unrelated organizations. Platform administrator revocation is an offline-only, two-admin operation.
- `0009_partner_rls` enables PostgreSQL SELECT policies for organization-related tables. Partner reads can opt into `withTenantReader`, a transaction that switches to a non-owner restricted DB role and sets an authenticated customer ID for the duration of the read. The current application database owner can still bypass RLS, and tenant GUCs are not inherently immutable; production must replace these transitional privileges, cover writes and audit all role grants.

## Development increment 0010 — customer row policies and guarded reader
- Read-only policies now cover core customer-owned objects and demonstration payment records as well as partner tables. They use a request-scoped customer UUID under the database's RLS evaluation.
- The account's saved quote and test checkout listing paths execute with `withTenantReader` if a separate reader role is configured, so the PostgreSQL privilege boundary is exercised in end-to-end CI.
- A fail-closed role assertion rejects a superuser, RLS bypass user, owner of protected relations or disabled row security. Other application queries still run as the existing dev DB owner. Production must remove that privilege before serving real customer data.

## Development increment 0011 — session-verified tenant context
- Replaces arbitrary customer-ID GUC predicates with `public.lwc_authenticated_customer()`, a strictly scoped SECURITY DEFINER SQL function reading current non-revoked customer sessions.
- The restricted read helper uses a read-only transaction with the validated role and the current authenticated session digest, verifies the session belongs to the requested customer, and relies on RLS to enforce row visibility.
- A forged customer-ID GUC does not change identity. Expiry/revocation immediately prevents future restricted reads; tests include revoked and forged sessions. Default privileged runtime/write paths remain an explicitly documented launch blocker.

## Development increment 0012 — physically separated reader login

Dedicated `LWC_TENANT_READER_DATABASE_URL` uses a standalone PostgreSQL connection pool with a least-privilege LOGIN, bounded connections and statement timeout. Restricted SELECTs never need table-owner credentials. The requested session is cryptographically random, stored only as a digest and resolved inside PostgreSQL by the SECURITY DEFINER identity function. A short read-only transaction and runtime privilege assertions prevent accidental privilege broadening. The default owner pool still serves authentication and write APIs pending a broader runtime role separation project.

## Development increment 0013 — least-privilege profile write RPC
- The account PATCH path uses a dedicated PostgreSQL LOGIN whose only capability is to invoke a session-bound SECURITY DEFINER stored routine that updates a customer's display name and creates the audit record atomically.
- The API still performs standard same-origin/session and display-name validation. The database independently validates the opaque session digest, current expiry/revocation, and input length/control characters to avoid relying only on application checks.
- An insecure/missing dedicated profile-writer connection fails closed under NODE_ENV=production; development can use the legacy pool until the full writer migration is complete.

## Development increment 0014 — pilot network inventory

Protected partner/site controllers create only `sites.approval_status='pending'` and `gateways.status='proposed'`, with transactional role revalidation and audit. The partner reader uses the existing session-bound RLS path for listing site/gateway inventory. Proposals contain names, geography, and nonsecret NAS identifiers only; no provisioner, physical connection, payment status, VPN authentication secret or entitlements are generated.

## Increment 0013 — Wi-Fi field-survey review (non-operational)
- The approved/suspended/pending site-review state machine is separate from gateway and network activation. The change API is platform-admin-only, with row-locked authorization and an optimistic expected status to prevent stale approvals.
- Site review metadata is persisted on sites for efficient listings and each material transition writes a uniquely versioned `pilot_site_review_events` record and audit event in the same transaction.
- The restricted tenant reader can view its partner's review history through a SELECT-only RLS policy linked to the parent site. No route grants direct record editing or access to live network equipment.

## Increment 0014 — isolated Wi-Fi accounting simulator
Synthetic signed start/interim/stop events use a separate `lab_wifi_accounting_events` event inbox and `lab_wifi_accounting_sessions` cumulative materialized state. An event ID/sha256 digest supports idempotent retry and conflict detection; a gateway-level lock serializes updates. Monotonic sequence/counters, terminal stop and reviewed-site/proposed-gateway requirements are checked before mutation. A caller gets a `testOnly` response; there is no link to commercial `wifi_sessions`, customer purchases or provider accounting and no network authorization. This is a preparatory algorithmic milestone, **not real RADIUS compatibility**.

## Increment 0015 — quota-advisory simulator
An optional immutable `quota_bytes` is captured at an accepted synthetic START. Each later valid event compares cumulative input+output against that threshold and atomically persists the first threshold-crossing timestamp. The response reports exact decimal-string totals and remaining allowance. Events with old sequences, regressing counters or a terminal session do not change the cap or crossing state. This remains independent of the commercial entitlement and real network control planes.

## Increment 0016 — internal sandbox double-entry invariant
A simulated accepted checkout callback, its immutable webhook record, the final test-intent status and a two-line synthetic debit/credit journal are persisted in one PostgreSQL transaction. A commit-time constraint verifies the journal's two legal entries, amount/currency and confirmed source state. Update/delete triggers prohibit later changes to accounting facts; globally unique event IDs are serialized by an advisory lock before idempotency lookups. This is isolated from all commercial orders, payments, entitlements and telecom networks. GitHub CI runs an independent reconciliation over confirmed test intents and synthetic journals after HTTP smoke tests; it must not be confused with a merchant-backed financial ledger.

## Increment 0017 — preserve synthetic source facts
Database triggers refuse mutations to signed sandbox callback events and checkout
identity/amount/currency fields. The only permitted checkout state transition is
from awaiting to one final simulated outcome, with an immutable reference
thereafter. This closes the gap where the journal itself was append-only but
its synthetic source event or checkout could be rewritten.

## Increment 0018 — full compensating internal test reversal
A separate loopback-signed internal endpoint accepts a full, exact-amount reversal request against an already confirmed test-ledger journal. The service serializes globally unique reversal event IDs and original-journal IDs under transaction advisory locks, checks the original source, and writes an immutable two-line inverse accounting record. A deferred database constraint verifies correct source/amount/currency, permitted directions and equal debit/credit totals at COMMIT. The original confirmation never changes; `test_reversed` is represented by the existence of the unique compensating reversal, not by mutating the original test payment. CI reconciles gross and net synthetic balances. There are no external refund, merchant settlement or network effects.

## Increment 0019 — account-visible but tenant-bound test reversal

A narrowly granted SECURITY DEFINER read routine joins immutable synthetic reversal records to their original test journal and customer checkout, returning a single reversal timestamp only for the active session's customer. The account GET handler renders `testReversed` and `testReversedAt` without exposing journal lines, test event payloads or any commercial payment data. The UI explicitly labels this as a fictional reversal, while preserving the original final confirmed test payment state.

## Decoded RADIUS attribute normalization (lab preview, no actual NAS connection)

A pure parser converts unsigned RADIUS `Acct-Input/Output-Octets` and `Acct-Input/Output-Gigawords` into exact decimal string totals using `bigint`, maps accounting status codes into Start/Interim/Stop, and flags values unsafe for current JS-number or signed-PostgreSQL accounting. A separate, explicitly enabled signed loopback JSON endpoint exposes only that pure preview, with 8 KiB body limits, fresh HMAC and a strict allowlist. It does not decode or authenticate RADIUS UDP packets, trust a supplied NAS identity, create an event ID, generate an event sequence or touch SQL; real protocol transport and replay-safe accounting correlation remain an independent engineering/security milestone.

## Wire-format RADIUS Accounting-Request laboratory validation (offline only)

The `radius-packet-lab` module is a pure verifier for binary **test fixtures**, not a network-facing RADIUS server. First it validates a bounded RFC 2866 Code 4 packet, comparing its Request Authenticator against a legacy MD5 checksum with the caller-provided **lab-only** shared secret. It then parses a conservative subset of unique, length-checked binary accounting TLVs and reuses `normalizeRadiusAccountingAttributes` to obtain exact decimal usage totals. Unexpected vendor/identity attributes are rejected instead of being silently trusted. A fixed, independently calculated binary vector plus deliberately malformed and tampered packets provide deterministic unit regression coverage.

The API intentionally has no UDP/TCP listener, no packet-response generation, no database storage and no session or entitlement mapping. A live implementation must be designed as a separate secure NAS/RADIUS service with modern transport security and replay/idempotency handling; this pure lab algorithm cannot be used as its authorization control by itself.

## Offline MikroTik packet metadata and capture-trace diagnostics

The offline RFC 2866 packet fixture inspector also recognizes strictly validated,
single-occurrence `NAS-IP-Address` (type 4), `Acct-Delay-Time` (41), and
`Event-Timestamp` (55). These are deliberately returned only as **untrusted
transport hints** and are **not** passed through as session entitlement claims.
Retransmitting a record with a changed delay may alter the RADIUS packet
Identifier and Request Authenticator even when the accounting event is the same.

`inspectOfflineRadiusAccountingTrace` accepts at most 200 ordered, fully
verified **offline fixture** packets with a caller-supplied test secret. It flags
possible retransmissions across delay/Identifier changes, missing/duplicate Start,
counter or duration regressions, out-of-order timestamps and traffic after Stop.
It does not mutate any databases, serve UDP, respond to RADIUS, authorize a
session, contact a router or bill an account. In particular, equal counters or
timestamps do not prove identical events; ordering may be a capture artifact.
This output is diagnostic only, not a trusted idempotency or replay gate.

Before real commissioning, a segregated FreeRADIUS environment must register
the actual NAS identity over secured transport, prove device ownership and
binding, and demonstrate authentic retransmission handling, Disconnect/CoA and
quota enforcement on an isolated MikroTik.

## Gateway field-check workflow (development only, migration 0020)

For each partner-owned proposed gateway, operators can capture versioned, self-reported physical installation, power, guest isolation, RADIUS lab and traffic lab observations. Every revision appends an immutable `gateway_field_check_events` row under a transaction locking organization, site and gateway in that order; the actor's current partner-manager/platform-staff privilege is checked again before insertion. A per-gateway/check/version uniqueness constraint, expected-version check and no-op idempotency prevent accidental concurrent overwrite. The site list joins only the most recent observation per check under an existing tenant-scoped reader pool; read-only RLS follows the parent gateway's site and partner membership. No observation constitutes proof of live hardware, operational network activation or a commercial entitlement.

## Increment 0021 — platform-reviewed, version-bound commissioning checklist

`gateway_checklist_review_events` is append-only and separate from `gateway_field_check_events`. A platform-admin-only transaction locks the owning organization/site/gateway, revalidates the platform administrator, reads the latest self-reported evidence and records a deterministic SHA-256 fingerprint of its keys, versions and reported statuses. A recorded acceptance requires five latest reported passes and a different reviewing actor than every reporter; a rejection records deficiencies even with incomplete reports. The site documentation review must already be approved. Each review increments a monotonically increasing gateway review version, supports idempotent repeat requests, and contains no device credentials.

The read model uses the same hash and site-review version to evaluate whether the latest review is *current*, factoring in site approval and organization suspension. Any new field check or changed site review makes earlier acceptance stale; no new review is silently issued. Tenant SELECT is RLS-scoped to partner/site/gateway, with no tenant DML. This is an administrative evidence control, **not an authenticated gateway pairing workflow**; `gateways.status` remains `proposed`.

## Increment 0022 — gateway hardware inventory claims and collision detection

`gateway_hardware_inventory` stores a single versioned, *unverified* model/serial/MAC claim per proposed gateway; `gateway_hardware_inventory_events` preserves each correction with its actor, source, note and version in an append-only audit history. PostgreSQL global uniqueness on current serial and base-MAC values prevents registering the same claimed hardware under multiple gateways. Version checking and organization/site/gateway row locks prevent stale edits while preserving tenant isolation. A narrow operations endpoint accepts only authorized administrators with fresh MFA sessions. Partner readers receive SELECT with RLS on their own site and gateway but no write privileges.

The console displays label details and the explicit `identityVerified=false` and `gatewayPaired=false` state. This does **not** constitute signed hardware identity attestation or real network onboarding; a future secure NAS challenge and independently reviewed pairing process are required.

## Increment 0023 — version-bound software-key challenge before real NAS pairing

The **LAB-only** `gateway_lab_key_challenges` table retains a canonical Ed25519 SPKI public key, associated fingerprint, SHA-256 of a random-nonce challenge, issue/scope/version data, five-minute expiry and failed-attempt counter. The issuer's unique challenge plaintext is returned once and is never stored. `gateway_lab_key_proof_events` records one immutable successful response per challenge with only key/signature digests and the hardware/site/checklist snapshot versions.

Platform issuance and separate authorized-administrator response are serialized under the existing organization→site→proposed-gateway PostgreSQL lock order. Both re-evaluate the current hardware, accepted checklist digest, site status and role. Signature verification is an Ed25519 check over an exact domain-separated UTF-8 challenge; wrong signatures are bounded and logged without producing a success event. A later hardware or checklist change invalidates the currentness of earlier lab proofs in the tenant-scoped read model. UI shows this fact next to the gateway's **proposed** state. This never writes an authenticated RADIUS client, generates a device certificate or enables telecom/payments.

## Offline RFC 5176 Disconnect-Request and response acceptance fixtures

The pure `radius-disconnect-lab` module uses strict RFC 5737 documentation IP addresses, synthetic subscriber and session names, explicit legacy Message-Authenticator and Request Authenticator checks, a bounded typed TLV structure and no transport/network/database dependencies. It returns an inert binary Code 40 fixture. A separate function verifies a synthetic Code 41 ACK or Code 42 NAK against the *exact* original packet, checking the identifier, the original request's HMAC/MD5, the response's HMAC/MD5 (which includes the original request authenticator), and a narrowly scoped Error-Cause. It yields structured test-only outcome metadata that always denies actual device authorization and any customer session change.

Fixed vectors were computed independently using Python hashlib/hmac, not simply generated and re-read by the same implementation. Rejecting malformed response codes/lengths, wrong keys, forged authenticator values, unexpected TLVs and non-test identity/IP values is covered by the unit tests. A read-only fixture script reproduces synthetic ACK and NAK interpretation for operator training. The application still lacks a live FreeRADIUS sender/receiver, per-NAS source authentication, real session/entitlement lookup, production disconnect authorization or an actual MikroTik installation.

## Offline quota → synthetic Disconnect decision integration

`rehearseOfflineRadiusQuotaDisconnect` composes the pure RFC 2866 ordered capture diagnostic and RFC 5176 synthetic Disconnect fixture validator in memory. A strict quota string is parsed to BigInt. Every accounting packet remains an untrusted legacy-checksum-verified synthetic sample, bound only by an unverified lab NAS/session string; anomalous or inconsistent streams are set aside for manual review. The latest *non-duplicate* observation determines whether the session has Stopped, even when a delayed Interim retransmission appears at the end of the capture. Only an observed threshold crossing creates an **offline** candidate request fingerprint. A supplied synthetic response is checked against that exact request and classified as ACK or NAK without ever asserting physical disconnection.

A separate fixture script prints below-quota, missing response, simulated ACK, simulated NAK and already-Stopped outcomes. No SQL tables, HTTP endpoints, privileged services, router secrets, actual network transport, credits or entitlement writes were added. Live quota enforcement will require a separate, security-reviewed NAS-controlled service and confirmed post-disconnect accounting, not this rehearsal.

## CI-only terminal eSIM outbox lease resolution

The `sandbox_esim_resolution_events` append-only table (migration 0027) records only an internal disposable outbox/operation pair, lease-token correlation, one of four simulated status codes and timestamp. It is not a supplier callback inbox. A database-level INSERT guard independently checks that the related outbox is currently leased to the exact token, unexpired, and belongs to a queued, single-unit, paid-flagged sandbox eSIM operation. Runtime grants/RLS are not expanded.

`resolveOfflineEsimProvisioning` is the only new writer. It is guarded by CI opt-in and an isolated active SQL transaction, locks the outbox+operation, enforces token/expiry, writes one immutable resolution, then atomically dead-letters the outbox and marks the provider operation `failed` or `ambiguous`. Mock ACK is deliberately **ambiguous**, never succeeded; all outcomes are non-retryable without future human/provider reconciliation. Identical retry returns the prior decision. There is no background dispatcher, public route, external transport, activation data, payment movement, or entitlement mutation.
