# Lightworld Connect roadmap

## 0. Repository and mock app
- [x] Independent private GitHub repository.
- [x] Customer storefront and plan filters.
- [x] Simulated checkout using a server-validated demo endpoint.
- [x] Captive portal UX demo.
- [x] Operations portal with explicit placeholder data.
- [x] Provider adapter interfaces.
- [x] Initial PostgreSQL schema.
- [x] Automated unit checks, PostgreSQL migration/transaction regression and HTTP auth integration in GitHub Actions CI.
- [x] Desktop Chromium and Android-sized Chromium end-to-end regression gates for storefront, browser-only checkout, captive portal, offline PWA and restricted accounts (GitHub CI; physical-device acceptance remains pending).

## 1. Real platform foundation
- [x] Customer email registration, password hashing, account profile and revocable sessions.
- [x] Email ownership verification and password recovery for isolated staging, with SMTP explicitly disabled by default.
- [x] **Development-stage** platform/partner role isolation, verified-email gating, scoped organization reads/writes and pending-only partner creation.
- [x] Development TOTP MFA enrollment, encrypted seed, one-time recovery codes, replay-resistant codes and mandatory MFA for all console roles.
- [x] Development session listing, per-device/all-session revocation, server-side session cap, non-secret session IDs and audited changes.
- [x] Explicit launch preflight that fails when real provider, ledger, RLS, security or regulatory prerequisites are missing.
- [ ] Production MFA recovery governance/KMS rotation, device identification, rate limiting per IP, full permission revocation UI and database-level tenant RLS.
- [x] Explicit transactional PostgreSQL migrations; customer account session/audit transactions.
- [x] Idempotent, authenticated, tenant-scoped **demo quote** persistence and history (no payment/order/entitlement).
- [ ] End-to-end **real** order/payment idempotency, tenant row-level security and ledger reconciliation.
- [ ] Payment sandbox initiation and signed webhook processing.
- [ ] Partner contracts and supplier inventory mapping.
- [ ] eSIM activation tokens stored encrypted, not returned in logs.
- [ ] Outbox-based provisioning and reconciliation.

## 2. Wi-Fi lab
- [ ] MikroTik test router and FreeRADIUS server.
- [ ] Safe guest SSID captive portal and limited walled garden.
- [ ] Time and quota enforcement; interim accounting and reconnect tests.
- [ ] Router health and isolation.

## 3. eSIM lab
- [ ] Supplier sandbox coverage and commercial validation.
- [ ] eSIM provisioning/activation flow on supported device.
- [ ] Correct use of vendor lifecycle, top-ups, expiry and usage.
- [ ] Domestic Ghana availability and residency constraints verified.

## 4. Partner ecosystem
- [ ] Router provisioning, location onboarding and private gateway tunnels.
- [ ] Revenue reconciliation, commission agreements, tax and settlement reports.
- [ ] Support console, notifications and monitoring.

## 5. External pilot
- [ ] NCA clarification and required telecom permits/agreements.
- [ ] Data protection registration/assessment.
- [ ] Security penetration test, reliability testing and monitoring.
- [ ] Small real-user trial and unit economics analysis.

## 6. Proposals and scaled rollout
- [ ] Prepare regulatory and wholesale proposals **after** product demo is built, as directed by project owner.

- [x] Internal loopback-only signed test-payment lifecycle, immutable quote snapshots, idempotent event inbox and rejected-mismatch protection (no real provider or payment)
- [ ] Genuine contracted gateway sandboxes, provider-specific signed webhook verification, immutable accounting ledger, refunds and independent reconciliation with merchant balances

- [x] Development: audited member revocation/restoration with actor-role rechecks under PostgreSQL locks
- [x] Development: select-only tenant RLS policies and restricted-role CI tests for organization/member/contact/site/gateway/settlement reads
- [ ] Production: role-based database credentials for every sensitive read/write path, tamper-resistant tenant context, external access approval/revocation workflows and verified full-coverage RLS

- [x] Development: customer-facing read-only RLS on quotes, sandbox checkouts, devices, orders, entitlements and history, including role/tenant isolation regression tests
- [x] Development: fail-closed restricted reader checks for superuser/BYPASSRLS/table ownership and disabled RLS, with account read paths using the role in CI
- [ ] Production: replace table-owner application pool, securely bind tenant claims, privilege-separate all customer and operator writes, and complete RLS on session/security, settlement and audit workflows

- [x] Development: bind customer/partner RLS reads to active server-issued session hashes using hardened SECURITY DEFINER function, with forgery/revocation test coverage
- [ ] Production: run all SQL as least-privilege identities, finish trusted write-path admission, complete privilege grants/revocation governance and review PostgreSQL RLS/SECURITY DEFINER under independent penetration testing

- [x] Development: independent PostgreSQL LOGIN pool for restricted tenant reads, with CI login-escalation/read/write-denial tests and production fail-closed behavior for missing reader credentials
- [ ] Production: split authentication/writes, operational service accounts and migrations into independently managed least-privilege DB identities, then remove public runtime access to all schema ownership/DDL

- [x] Development: separate least-privilege PostgreSQL profile-writer login with session-verified SECURITY DEFINER update-and-audit procedure; direct DML prohibited
- [ ] Production: segregate remaining identity/auth, partner management, payment webhooks, reconciliation and maintenance writes from schema-owner database credentials

- [x] Development: role-scoped pending Wi-Fi site registration, location coordinates, proposed MikroTik gateway inventory and console UI, with RLS and cross-partner HTTP tests
- [ ] Production: verified site installation/approval, mutual-auth gateway pairing, FreeRADIUS accounting and session controls, real-time quota handling, network disconnect/recovery, pilot acceptance tests

- [x] Development: role-restricted, audited Wi-Fi site-documentation review, suspension and resubmission with stale-update protection and a partner-visible decision history
- [ ] Operational: verify actual installation, bind mutually authenticated gateway equipment to reviewed sites, configure RADIUS accounting and controlled session disconnection, test billing and recoveries before first live pilot

- [x] Development: loopback-only signed synthetic Wi-Fi accounting event inbox, idempotent start/interim/stop state tracking, stale/counter-regression rejection, isolated PostgreSQL tables, no billing side effects and HTTP regression tests
- [ ] Real lab: authenticate MikroTik RADIUS Accounting-Request packets against FreeRADIUS; normalize session identities, input/output gigawords, retransmission behavior, IP/device mapping, quota and disconnect/CoA tests

- [x] Development: optional immutable synthetic session cap, exact cumulative byte totals, sticky first-quota-crossing advisory and no commercial/network side effects
- [ ] Operational: implement verified RADIUS-level quota admission, live usage accounting, stale NAS/session controls and tested disconnect/CoA on an isolated MikroTik/FreeRADIUS pilot before enabling customer service

- [x] Development: atomic double-entry **synthetic test-payment** journals, immutable line items, commit-time balance/source validation, global event-id collision protection and CI-only ledger reconciliation
- [ ] Commercial payment: contracted provider checkout, authenticated callbacks, safeguarded real financial ledger, refunds/disputes, independently reconciled merchant statements and security/compliance sign-off

- [x] Synthetic checkout source immutability: append-only callback events, locked quote/amount and irreversible final states (migration 0017)

- [x] Development: separately signed full **synthetic reversal**, immutable inverse double-entry journal, event/source-level concurrency protections, no historical rewrite and extended CI-only net-ledger reconciliation
- [ ] Commercial payments: genuine provider refund/reversal endpoints, approval governance, partial refunds, chargebacks, tax/accounting treatment and merchant-statement-based reconciliation with independent audit

- [x] Development: customer-visible full-amount **test reversal** state with session-bound database lookup, no direct accounting-table access for restricted readers and separate-login/HTTP regression coverage
- [ ] Production: real payment-provider refund status, detailed disputes and partial reversals, idempotent merchant settlement callbacks, reconciled ledgers and compliant customer communications

- [x] Development: signed loopback-only decoded RADIUS accounting preview, exact unsigned 32-bit Octets+Gigawords normalization, Start/Interim/Stop validation and overflow-safe decimal counters, without SQL or network side effects
- [ ] Hardware lab: configure isolated MikroTik and FreeRADIUS, verify real packet authenticators/retransmissions, map registered NAS to real gateway and entitlement, test gigaword wrap with real sessions, authorize/disconnect with proof of quota enforcement

- [x] Offline engineering: deterministic RFC 2866 Accounting-Request binary packet verifier, authenticator and safe TLV-length/duplicate checks, exact RFC 2869 usage conversion, fixed-vector and tampering regression tests (no network listener)
- [ ] Real hardware acceptance: mutually trusted and authenticated NAS transport, full RouterOS attribute dictionary and FreeRADIUS deployment, configured test MikroTik device, robust retransmission and replay correlation, accounting vs. entitlement verification, quota enforcement and CoA/Disconnect laboratory proof

- [x] Development: self-reported, audited gateway installation and laboratory checklist with tenant-safe partner reads, administrator-only versioned writes, console UI and no network activation
- [ ] Real pilot: independently verify installation evidence, network segregation, router firmware, authenticated NAS/RADIUS link, reliable usage counters and disconnect recovery with actual equipment

- [x] Development: platform-only documented gateway checklist review over five self-reported field checks, two-person reporter/reviewer separation, immutable versioned acceptance/rejection events and automatic stale-evidence invalidation, with tenant-scoped read-only UI
- [ ] Genuine gateway onboarding: device hardware identity/ownership proof, registered serial/certificate, expiration/revocation and mutual TLS or secure pilot tunnel, authenticated FreeRADIUS configuration, actual accounting and Disconnect/CoA, incident fail-safe, independent on-site QA

- [x] Development: versioned MikroTik hardware identity **claims** (model, factory serial, unicast MAC), global cross-gateway duplicate prevention, immutable correction audits, tenant-bound console view and secured administrative updates
- [ ] Verified hardware identity: independent device proof-of-possession, manufacturer/serial provenance validation, registered transport identity, secure paired FreeRADIUS client credentials, revocation and live onboarding diagnostics before authorizing network services

- [x] LAB development: domain-separated Ed25519 public-key possession challenges with 256-bit random nonce, five-minute one-use expiry, bounded attempts, separate issuer/signer, version-bound stale detection, immutable proof events and tenant-scoped read-only status
- [ ] Real device attestation: verifiable hardware-controlled identity or enrolled manufacturer-backed key, actual MikroTik secure channel / approved agent, trusted provisioning and revocation, FreeRADIUS NAS authentication, live accounting+CoA testing and independent field verification


- [x] Offline-only MikroTik RADIUS fixture support for NAS address, accounting
  delay and event time, plus bounded ordered capture diagnostics for suspected
  retransmission, missing Start, counter regression and post-Stop traffic.
  **No live device, trusted source IP, session authority or billing side effect.**
- [ ] Live test: capture verified MikroTik → FreeRADIUS accounting across
  deliberate delay/Identifier retries and dropped responses, correlated to
  authenticated NAS identity and real quota/Disconnect behavior. Manual
  device installation, segregated credentials and on-site pilot remain required.

- [x] Offline engineering: RFC 5176 Disconnect-Request/ACK/NAK compatibility fixture builder and strict response verifier using legacy RADIUS authenticators, documentation-only NAS addresses, synthetic sessions, independent fixed vectors and no network side effects
- [ ] Real disconnect acceptance: register independently trusted NAS, configure isolated FreeRADIUS/RouterOS incoming CoA connection and firewall, bind authenticated sessions to customer entitlements, verify actual RADIUS Disconnect/NAK/timeout/replay behavior and post-disconnect accounting on physical lab equipment

- [x] Offline engineering: exact quota-to-Disconnect rehearsal combining synthetic RADIUS Accounting Start/Interim/Stop and simulated RFC 5176 ACK/NAK, with missing response, stale retransmission, suspicious evidence and no-network/no-billing tests
- [ ] Hardware acceptance: couple trusted, registered MikroTik/FreeRADIUS live accounting to authoritative customer entitlement quotas, verified one-time disconnect requests, real ACK/NAK/retry behavior and observed post-disconnect session closure; complete independent on-site acceptance before live authorization

- [x] Development: supplier-neutral AES-256-GCM eSIM activation secret envelope with fresh nonce, entitlement/reference/key-ID authenticated binding, key rotation and corruption/rebinding regression tests; SQL migration 0024 guards against obvious plaintext in eSIM entitlement storage.
- [ ] Commercial eSIM: independently contracted provider API, approved per-tenant product mapping, managed encryption keys, KMS rotation/recovery, authorized/audited short-lived customer activation reveal, field-device verification, retention policy and independent security approval. No real activation or supplier-connected service is enabled.

- [x] Development: authenticated customer read-only entitlement history using a separate RLS-restricted PostgreSQL login and column-scoped grants; hides encrypted eSIM activation payloads and supplier references even from the tenant SQL reader; UI displays exact database-stored usage and never upgrades demo quotes.
- [ ] Production: migrate real entitlement, supplier and order writers to dedicated least-privilege services; independently audit transaction/session authorization, real usage semantics and regulated activation delivery before enabling commercial Wi-Fi or eSIM access.

- [x] Development: SQL-guarded SANDBOX-only eSIM provider-operation queue with one initial request per order, empty/secret-free event payloads, paid-flag + supplier/plan relationship checks, bounded lease metadata and rollback-only CI enqueue/claim tests.
- [x] Development: migration 0026 rejects multi-unit or inconsistent-amount initial eSIM requests and freezes quantity/amount snapshots after enqueue, with defense-in-depth queue/lease validation. This does not verify payment or provision a profile.
- [ ] Production: authenticated merchant settlement before enqueue, itemized quantity/entitlement model, independent queue claim role and immutable external response ledger, vendor idempotency/ambiguous-result reconciliation, supplier contracts, regulatory signoff and validated on-device activation.

- [x] Development-only: durable CI outbox lease resolution with four simulated outcomes, mandatory terminal dead-letter, conservative ambiguous handling for mock ACK/unknown, immutable one-off resolution evidence, stale/expired-token refusal, idempotent replay and no provider/activation side effects (migration 0027)
- [ ] Commercial eSIM provisioning: signed merchant settlement evidence, item-level entitlement allocation, provider contract and authenticated sandbox, controlled dispatch, supplier status query/reconciliation, retry governance, manual dead-letter console and auditable activation/revocation

- [x] Development: platform-administrator-only, MFA-protected read-only eSIM sandbox queue diagnostics and responsive console panel. Includes expired-lease and dead-letter counts, recent simulated resolution summaries, strict JSON-field allowlist, no dispatch/retry action and authorization/HTTP tests.
- [ ] Operations before production: independently verified supplier statuses and payment evidence, least-privilege queue-reader identity, real provider attempt log, incident workflow with human-controlled reconciliation, sustained monitoring/alerting and an approved separate production console.

- [x] Development: controlled platform-administrator-only queue investigation for expired leases and dead letters, with append-only structured triage actions, optimistic versioning, idempotency, immutable SQL audit and a mobile-friendly console review form. This cannot mark an eSIM activated, retry a supplier or resolve a commercial payment.
- [ ] Real operations: implement certified provider status checks, evidence-backed reconciliation, appropriate dual control, alert routing and monitored incident ownership before allowing live retry or closure.

- [x] Development: migration 0029 adds an immutable, CI-only three-stage simulated payment evidence gate (callback, independent provider lookup, settlement-match stage) that rejects database `paid` status alone at enqueue, SQL outbox insertion, queue leasing and mock resolution. Tests also reject partial, inconsistent, duplicated and mutated evidence; commercial activation remains disabled.
- [ ] Production: contracted merchant callback authenticity and raw-body verification, provider transaction lookup independent of callback, settlement-statement reconciliation, authoritative order-item payment attribution, refund/chargeback state, separate least-privileged verification writer and independent compliance review. Synthetic evidence must never be treated as actual funds.

- [x] Customer account: read-only tenant-isolated order history with safe ordered-plan names, amounts in ₵, status and timestamps; no write or purchase endpoint. PostgreSQL plan RLS restricts visibility to plans the signed-in customer has actually ordered, including unpublished plans, with strict column privileges and CI regression tests (migration 0030).
- [ ] Complete real customer purchase lifecycle after licensed merchant and wholesale agreements: catalog-to-checkout order creation with fixed immutable item snapshots, independent merchant verification, refund/dispute handling, provider-issued entitlement status and customer delivery confirmation.

- [x] Customer journey: expandable per-order progress with independent order ownership checks, a session-bound read-only linked entitlement status, failure/refund guidance, responsive accessible timeline and tests across all seven order states. Local payment/fulfilment/entitlement states are unverified; the flow never processes payments or activates devices.
- [ ] Introduce live customer order updates only after licensed payment verification, supplier-side provisioning certification and independent fulfilment/entitlement reconciliation; retain a history of real signed evidence rather than deriving verification from local status flags.

- [x] Development: provider-neutral, read-only merchant evidence comparison policy and adapter contract for signed raw callbacks, independently queried transactions and authenticated settlement statements. Tests reject mismatches, reversals, fees, invalid timestamps and unbounded amounts. Even a candidate match can **never** mark an order paid, refund or provision connectivity.
- [ ] Connect a licensed merchant provider (Hubtel/Paystack/Flutterwave selected by commercial contract): provider-specific signature verification, immutable replay-resistant callback inbox, independent transaction API, real statement reconciliation, restricted writer identity, audited commercial ledger and certification.

- [x] GitHub-first candidate versioning: strict semver RC tags, full CI gate, verified development-only archive/checksum/manifest, GitHub prerelease publication, and zero automatic VPS deployments.
- [x] Single Lightworld Connect VPS checkout policy and narrowly restricted dry-run-first cleanup for Git-ignored `.next`, `node_modules`, TypeScript build cache only; preserve secrets, source, databases, other apps and backups.
- [ ] Independently certified **stable** release and gated single-directory production deployment after merchant, eSIM supplier, Wi-Fi hardware, legal, security and rollback acceptance.

- [x] Development: session-bound, tamper-evident customer order-history keyset pagination (20 per page), no historical hard cutoff; deterministic PostgreSQL microsecond timestamp plus UUID tiebreaker, matching composite index, restricted RLS reader, no payment secrets, mobile load-older action and isolated tenant tests.
- [ ] Production: independently verified merchant settlement and real eSIM/Wi-Fi connectivity; paginated **local** order status still is not a receipt, authorization or supplier activation proof.

## Ghana-first expansion

See [Ghana connectivity expansion](GHANA_CONNECTIVITY_EXPANSION.md) for the owner-approved rural, public Wi-Fi, transit, eSIM and partner delivery sequence.

- [x] Development: browser-only community capacity estimator with explicit peak demand, concurrency, throughput reserve and access-point planning assumptions. No verified RF coverage or installation authorization.
- [ ] Partner-scoped surveys, backhaul and power records, commissioning, voucher and agent sales, live network acceptance and settlement.
