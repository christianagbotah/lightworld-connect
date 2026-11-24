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

### Customer identity foundation (development increment 0002)
- Registration validates email, display name and 12–128 character passwords, persists salted scrypt hashes, and leaves identity status `unverified`.
- Login applies an atomic per-email 15-minute failure window (8 attempts). IP-specific and distributed abuse protections must be added before launch.
- A 256-bit opaque cookie token is rotated on each login; only its SHA-256 digest is persisted. The cookie is HttpOnly, SameSite=Lax and Secure in production; session expiry is seven days, logout revokes the database row.
- Browser mutation routes require a matching Origin. In production, `APP_ORIGIN` is mandatory; CORS is not enabled.
- JSON input is capped at 8192 bytes and profile edits are constrained to the authenticated user; transactional audit events are written for register/login/profile edit.
- Email confirmation is distinct from identity/KYC approval. Neither email confirmation nor account registration grants telecom access or payment authorization.
- A 30-minute single-use email-confirmation challenge and a 15-minute single-use password-reset challenge are stored as SHA-256 hashes. New challenges consume earlier challenges of the same purpose.
- Password reset/change revokes **all** customer sessions; password change verifies the current password. Email resend is capped at 3 requests per hour, and password recovery is capped at 3 per email per hour.
- Mail is sent only if SMTP is deliberately enabled. Regular SMTP connections require TLS/STARTTLS with certificate verification. Plain SMTP is permitted only for a loopback-local Mailpit test when explicitly opted in.
- Password recovery responds identically for known and unknown accounts. Tokens only appear in single-use email links in URL fragments, not API JSON payloads or server request logs.
- User enumeration resistance on registration, IP/device throttles, session-device listing, MFA, token/limit retention sweeps, bounce feedback, security mail alerts and penetration tests remain production gates.

### Automated verification
- CI validates PostgreSQL migration execution, rollback isolation, Next.js production compilation, and an HTTP registration/profile/logout/login sequence against a loopback-only local server.
- The HTTP suite verifies that cross-origin registration, missing-Origin profile updates, unauthenticated reads, stale revoked sessions and incorrect passwords fail. It checks that cookies are HttpOnly and SameSite=Lax, and that login yields a new token.
- `SMOKE_BASE_URL` is restricted to `127.0.0.1`/`localhost`; no CI tests initiate real payments or provision telecom networks.

### Automated account email and recovery checks (increment 0003)
- A separate PostgreSQL migration adds `customers.email_verified_at` and purpose-bound single-use hashed security tokens.
- CI runs isolated Mailpit, confirms SMTP delivery, checks one-time email verification and replay rejection, checks password recovery for existing/unknown addresses, and confirms reset/change revoke old sessions.
- Real outbound email, payment settlement and telecom provisioning remain off in the default environment.

### Saved demo quote safety
- The quote table has database CHECK constraints preventing paid or provisioned values. It is strictly distinct from commercial `orders` and `entitlements`.
- Prices, totals and hotspot identity are validated on the server; client-supplied prices and customer IDs are ignored.
- The write endpoint validates the browser Origin, derives account identity only from the session, enforces idempotency and a per-account hourly write limit, and audits new quotes.
- GitHub Actions checks quote replay, mismatch rejection, forged customer/price inputs, cross-account isolation and zero commercial order/entitlement side effects.
- The public, stateless demo order simulator also enforces browser Origin checks and a strict 8 KB JSON input limit, and rejects malformed hotspot inputs.

### Organization roles and guarded operations (development increment 0005)
- A customer cannot self-assign platform/partner access during registration. `platform_staff` requires explicit offline bootstrap for an already-email-verified customer; this command fails without an exact environment gate and records the grant in the audit log.
- Each restricted console API re-evaluates the server-side session, verified email and active roles. Privileged mutations require a sign-in within the past 30 minutes plus same-origin enforcement and bounded JSON. Operations use explicit PostgreSQL transactions and audit records.
- Platform administrators can register **pending** organizations and assign existing, verified users as partner administrators or viewers. Partner administrators can grant **view-only** access to their own organizations but cannot appoint administrators, demote other admins or manage another organization's memberships.
- All non-platform organization listing is filtered in SQL to the authenticated customer's active membership. Viewer access does not expose member directories or grant writes. Suspended organizations do not authorize partners.
- The existing `/admin` is a separately labeled **public mock-only screen**, with no live operations or sensitive customer records.
- Production gates: implement row-level security enforced by a non-owner/non-bypass DB role, MFA/step-up authentication, operator revocation and approval workflows, robust abuse throttling, audits/monitoring and separate hosting before exposure to real data.

### Enforced multi-factor authentication (increment 0006)
- Privileged platform and partner users must enroll a TOTP authenticator; `/api/console/*` denies any account without enabled MFA and a verified MFA session, regardless of email status or RBAC assignment.
- The seed is stored with AES-256-GCM authentication under an externally managed 256-bit key, never in plaintext in PostgreSQL. Enrollment expires after 10 minutes and requires the current password and an authenticated browser origin.
- One-time TOTP counters are locked and advanced transactionally; six-digit, 30-second SHA-1 TOTP accepts at most ±1 step for clock skew and refuses replay. Recovery codes are random 128-bit values, persist only as hashes, are displayed once and can be used once.
- A wrong password or second-factor code counts toward the email-based 15-minute login throttle. Account password reset does **not** disable MFA or bypass the second factor.
- A confirmed MFA enrollment revokes other active sessions. An operator bootstrap now requires a previously email-verified and MFA-enabled customer. The public demo admin cannot grant privileges.
- Mandatory before production: privileged role attestation and revocation, protected KMS key rotation, verified account recovery, rate limits per IP/device, security alerts, penetration tests, and tenant RLS with a restricted DB role.

### Session and deployment safeguards (increment 0007)
- Each session has an immutable random public UUID distinct from its opaque cookie and SHA-256 server token digest. Session lists return only UUID, creation/expiry and MFA-verified indicator, never token hashes.
- A currently authenticated customer can revoke only their own session IDs, all others or all sessions. Revocation is transactional, audited and guarded by a fresh sign-in and same-origin request. Sign-in automatically limits outstanding sessions to 20.
- Next.js attaches security response headers: no-sniff, denied framing, no-referrer, conservative CSP directives and strict transport security for configured HTTPS origins. Nonce-based CSP remains a production task.
- The `ops/check-production.mjs` gate intentionally returns BLOCKED while any provider is unconnected, DB RLS and ledger are missing, or commercial, regulatory and security approvals are unavailable. Never infer that a green CI workflow grants deployment authorization.

### Payment test safety (increment 0008)
- The internal `sandbox_payment_intents` table is DB-constrained to `provider='internal_test'`, `external_payment=false` and `provisioned=false`. No production orders, supplier operations, settlement or network entitlements are created.
- Creation requires verified-email customer authentication, same-origin enforcement, per-customer idempotency, server-calculated quote amounts, at most one test intent per quote and hourly creation limits.
- Incoming test callbacks are denied unless all explicit sandbox flags are configured for a canonical loopback-only origin and a separate secret. Signature verification uses constant-time HMAC-SHA256 comparisons over exact raw JSON bytes and a fresh timestamp.
- The event inbox records each event ID once. Reused IDs with different raw payloads are rejected, amount/currency mismatches are quarantined without changing state and contradictory events after a final test state cannot mutate it.
- Production Hubtel/Paystack/Flutterwave callbacks are **not** supported by this custom signed test protocol; provider contracts, official webhook authenticity requirements, secondary verification, ledger/reconciliation, refund and duplicate settlement controls remain launch blockers.

### Membership revocation, actor race checks and development tenant RLS (increment 0009)
- Every organization-member write validates the actor's privileges again inside a transaction after locking the organization and current role row; role snapshots from earlier requests cannot authorize writes after revocation.
- Revocation suspends only a specified tenant's membership and is idempotent, audited and restricted by role. Partner admins cannot revoke fellow admins; only the platform admin can change administrator access. The UI uses a backdrop-confirmation dialog.
- Offline platform administrator revocation requires an explicit operator gate, verified active MFA-enabled second operator, separate target, transaction lock, last-admin protection, audit record and invalidation of the affected account's sessions.
- Migration 0009 introduces RLS policies on partner read surfaces. A dedicated non-owner, non-BYPASSRLS read role is used for organization listing only when separately provisioned. CI tests that the role sees only its own tenant, not suspended/foreign tenant rows, and cannot write.
- **Not a production RLS completion claim:** default table-owner connections bypass the policy, not all queries run with the restricted role, and PostgreSQL custom session settings are not tamper-proof under arbitrary SQL execution. Production needs privilege-separated runtime accounts, authenticated/attested tenant context, complete RLS coverage, revoked role review and a penetration test.

### Customer-scoped PostgreSQL SELECT policies (increment 0010)
- Added RLS to profiles, customer devices, saved demo quotes, sandbox intents and events, orders, entitlements, Wi-Fi sessions, and payment/provider operation histories. Missing principal context yields zero visible rows; customer A/B are isolated under a restricted reader.
- Actual quote and sandbox-history GET requests now use the non-owner reader when explicitly configured, in addition to application-level customer-ID predicates.
- `withTenantReader` fails closed if the configured role is a superuser, owns tenant tables, has `BYPASSRLS`, or has disabled `row_security`. Its SQL runs inside a read-only, transaction-scoped role and context.
- CI grants only the necessary SELECT tables for the account and organization screens; it never grants passwords, account sessions, TOTP seeds or provider credentials.
- **This is not yet a complete production-grade tenant identity binding.** A PostgreSQL custom GUC is writable from SQL by the role and cannot safely substitute for cryptographically verified session claims under SQL injection. The current default owner-role database pool and many write paths still bypass these read-only policies.

### Security-definer session identity for tenant RLS (increment 0011)
- Customer and partner RLS predicates now call `public.lwc_authenticated_customer()`. The function resolves the customer from a current, unrevoked, unexpired opaque session digest in the private `customer_sessions` table.
- It has a fixed search path, qualified table reference, no arbitrary customer-ID argument and no default PUBLIC execution privilege. CI grants its execution only to the restricted test role.
- The reader supplies the authenticated session digest as a transaction-local setting, checks the database-resolved customer matches the application identity and runs the query read-only. Changing `lwc.customer_id` no longer grants unauthorized tenant data.
- CI covers forged IDs, unknown session hashes, session invalidation, restricted-role privilege denials and isolation of partner and customer data.
- **Still needed before production:** application DB owner must not be used for runtime queries; remove broad runtime SQL grants, secure session secret storage/logging, ensure all write transactions use least-privilege identities and independently assess the SECURITY DEFINER function and RLS policies.

### Separate tenant reader database identity (increment 0012)
- Restricted reads now use `LWC_TENANT_READER_DATABASE_URL` for a direct non-owner PostgreSQL LOGIN rather than sending queries on the table-owner connection and assuming a role.
- The dedicated reader is required in production and verified for identity equality, no superuser, BYPASSRLS, CREATEROLE, CREATEDB, protected-table ownership or inherited ownership rights, and active row-level security.
- CI tests live network-login permissions, absence of credential/session table grants, role escalation denial and failure of database writes. It also exercises the browser account and console flows using this independent reader login.
- Fallback `SET ROLE` is an explicitly non-production development compatibility path only. The production-readiness gate rejects missing reader credentials.
- **Important:** default application read/write database connections are still privileged; production must use separate, least-privilege authentication and writer roles and must not share the schema migration owner with the public web runtime.

### Scoped session-bound profile updates (increment 0013)
- A separate non-owner PostgreSQL writer can EXECUTE only `lwc_update_customer_display_name`, a fixed-search-path SECURITY DEFINER procedure that verifies an active session before updating one customer's permitted name fields and appending an audit row.
- The writer has no direct customer SELECT/UPDATE or customer-session SELECT grants. The application verifies its login and privileges before invoking the function.
- In production-mode processes, a missing dedicated writer blocks profile updates instead of silently using the development table-owner connection.
- CI tests forged and revoked sessions, immutable non-name fields, audit persistence, role elevation denial and direct table privilege denial, alongside the real account-edit route.
- **Still not a production RLS finish:** credentials/email/auth/MFA/organization mutations and operator jobs use the old development pool. Each remaining SQL surface requires an independent least-privilege review.

### Network inventory admission (increment 0014)
- Only platform and partner administrators may register pending pilot sites or proposed MikroTik gateways. Partner viewers receive organization-scoped read access only; role changes are rechecked inside write transactions.
- Site/GPS and NAS labels are validated server-side with input limits. All state is fixed to pending/proposed; user-provided `approved`, `active`, VPN identities or network-credential fields are ignored.
- PostgreSQL enforces unique NAS identifiers. Duplicate proposals return a conflict, writes audit the actor and owning organization, and bounded site/gateway counts prevent unlimited application-level submissions.
- The restricted tenant-reader role has explicit `SELECT` grants to sites and gateways only, with existing per-session RLS. No network authentication keys are ever exposed through the new endpoints.
- These inventory operations do not connect any router, authorize a RADIUS session, credit a payment or create customer entitlements. Real network provisioning still requires isolated hardware lab and independent security approvals.

### Network inventory text normalization hardening (increment 0015)
- Site names, street addresses, region names and gateway display labels reject raw C0/C1 controls, bidirectional formatting marks, zero-width controls and byte-order marks **before** trimming or whitespace normalization. This prevents leading/trailing marks and embedded newlines from disappearing during normalization while entering audit-visible equipment identities.
- Ordinary spaces remain supported; consecutive spaces are folded after the raw control-character check. Gateway NAS IDs continue to use a strict ASCII identifier allowlist.
- Regression tests cover forbidden marks at the start, middle and end of names, and gateway labels. This is input hygiene, not a substitute for tenant isolation, audit review or operator approval.

### Reviewed Wi-Fi site lifecycle (increment 0013)
- Only active platform administrators may approve/suspend/reopen field-survey documentation. Actions require MFA-verified recent authentication and same-origin requests, and re-validate staff privileges inside the locked transaction.
- Site states are a finite transition graph; optimistic expected-status checks reject stale updates. Decisions are recorded in an append-only API history plus the existing audit_events table, with version per site and 12–500-character validated review reason.
- The review event history is protected by PostgreSQL SELECT-only tenant RLS through its parent site. The disposable CI tenant reader receives SELECT but no event-table writes.
- Approving a site never changes gateway status, creates VPN or RADIUS secrets, activates networks, provisions entitlements or authorizes payments. This documented non-activation invariant is enforced by HTTP regression tests.
- **Production blocker:** actual gateway commissioning must have independent installation verification, mutual authentication, secret rotation, hardware inventory attestation, telemetry, quota and disconnect procedures.

### Network inventory Unicode hardening (increment 0016)
- Site, address, region, gateway label and review-note validation rejects Unicode control (`Cc`), format (`Cf`) and surrogate (`Cs`) code points **before** trimming or whitespace normalization. This includes bidirectional overrides, Arabic letter mark, zero-width controls and malformed UTF-16 surrogate input.
- Printable international letters and ordinary punctuation remain supported; NAS IDs remain deliberately ASCII-restricted for network identity interoperability. These are data-integrity checks, not a replacement for authorization, audit, or provider review.

### Synthetic Wi-Fi accounting test harness (increment 0014)
- A separate loopback-only signing key protects internal simulation events. This custom HMAC protocol is **not** the real RADIUS protocol and must not be reused for a production NAS.
- Synthetic sessions accept only a documentation-reviewed site's proposed gateway; database row locks, immutable unique event IDs and per-session sequence/counter checks prevent duplicate, stale and regressing usage updates.
- Laboratory event and session tables are separate from commercial entitlements, sessions, orders and payment records. They have no grants for customer/partner reader roles and never activate a network or bill a subscriber.
- Real deployment still requires NAS-specific shared secrets or mutual authentication, network-level firewall protection, proper RADIUS authenticators/retransmission handling, 64-bit counter wrap management, robust time/quotas, device disconnect tests and independent validation before any billable use.

- Lab accounting event UUIDs are globally unique across gateways. A transaction-scoped
  advisory lock keyed by event UUID serializes simultaneous cross-gateway submissions,
  allowing a conflicting payload to return a deterministic HTTP 409 rather than a
  raw uniqueness exception. The database unique constraint remains authoritative;
  hash collisions can only delay independent lab events, not admit duplicates.

### Profile writer restricted role (privilege regression)
The profile writer fails closed if the authenticated PostgreSQL login is a superuser,
can bypass RLS, can create roles/databases, has `row_security` disabled, owns or
inherits ownership of sensitive tables, or has direct INSERT/UPDATE/DELETE/TRUNCATE
privileges on any of the enumerated customer, network, finance, audit or lab tables.
Only the reviewed `lwc_update_customer_display_name` security-definer procedure
is allowed for this role. CI verifies the owner and DML boundaries against a
disposable non-owner login, including attempts to insert audit events and delete
lab accounting records. This does not replace a full independent production
database privilege audit.

### Lab-only quota threshold and exact byte totals (increment 0015)
- The first signed synthetic START may set an immutable positive, JavaScript-safe integer quota. Interim and stop packets cannot change the cap.
- Quota crossing is a **sticky internal advisory**, with an immutable first-crossing timestamp; late or duplicate messages cannot reset it. Cumulative upload/download totals and remaining allowance are computed using BigInt and serialized as decimal strings.
- There is deliberately no network authorization, RADIUS CoA/disconnect action, customer entitlement, charge, commercial accounting record or external gateway interaction.
- Real enforcement must additionally validate RADIUS authenticators and vendor rollover behavior, and must operate through a reviewed quota/authorization engine with explicit fail-safe handling.

### Synthetic payment accounting integrity (increment 0016)
- A confirmed internal-test callback now atomically posts a balanced two-line journal against its unique synthetic checkout and event. Neither a rejection, mismatch, final-state callback nor replay can post a test credit.
- Database restrictions require a matched applied+confirmed source event, a confirmed checkout, exact currency and amount, unique journal per checkout/event, two permitted account lines and no update/delete to test journal/lines; a deferred constraint rejects invalid journals at COMMIT.
- A globally scoped advisory lock protects sandbox callback event UUID idempotency across different checkouts, not only within one row lock. Same-ID mutated payloads are rejected.
- The disposable CI-only reconciliation command checks confirmed vs journal counts, missing records, unbalanced entries and source mismatches. It does not print customer data or access shared databases.
- This does NOT demonstrate real money custody, merchant settlements, provider callback authenticity, tax compliance or payment fraud readiness.

### Synthetic checkout tamper protection (0017)
- Sandbox events are append-only; updates and deletes fail with PostgreSQL
  `55000`. Checkout amounts, owner, quote, test-only provider flags and
  idempotency keys cannot change after insertion.
- Only the first awaiting-to-final synthetic confirmation/rejection is permitted.
  Subsequent changes to final status or reference are refused, even by the
  application database owner; the existing journal remains balanced and auditable.
- The simulator is not an actual merchant ledger. Data retention, GDPR/Act 843
  requests, real refunds and provider reconciliation require independent controls.

### Standalone signed synthetic reversal / compensating journal (increment 0018)
- Separate 32+ character HMAC signing key, loopback-only origin, signed exact raw-body timestamp, bounded payload size, UUID/amount/currency/reason checks.
- The original synthetic payment, ledger and event records remain append-only. Synthetic reversals use dedicated append-only tables with their own two-entry opposite journal and deferred commit-time balance and source checks.
- Transaction-scoped event-ID and journal-ID locks prevent duplicate credits and inconsistent concurrency, preserving deterministic same-event replays and refusing different-event second reversals.
- CI exercises unsigned, stale, payment-key-signed, mismatched, duplicate, concurrent, conflicting and forged synthetic reversal attempts, original-payment immutability and double-entry equality. CI-only reconciliation also verifies the synthetic net clearing and customer credit totals.
- No genuine funds, refunds, live provider callbacks, customer entitlements, telecom sessions or merchant settlement are touched. Real-money reversal approval, settlement, fraud analysis, legal retention and dispute handling still need independent implementation and certification.

### Synthetic test-reversal visibility without accounting-table privileges (increment 0019)

- Customer-facing test reversal status is derived from the append-only compensating journal rather than rewriting the original signed confirmation.
- `lwc_authenticated_test_reversal_time` returns only the timestamp of an owned test checkout, resolving the customer through an active, unrevoked server-issued session hash. It is SECURITY DEFINER with a fixed search path and no PUBLIC EXECUTE grant.
- Restricted reader roles receive only EXECUTE on this narrow function, **not SELECT on internal test journals or reversal details**. Ownership is independently enforced inside PostgreSQL, not by an untrusted client-supplied customer ID.
- Account HTTP and separate-login CI tests verify no cross-customer visibility or anonymous timestamp leakage. Real provider refunds remain disabled.

- Synthetic compensating reversals require a strictly positive, safe-integer pesewa amount matching the immutable source journal; zero-value reversal events are rejected before database mutation.

- Synthetic reversal audit reasons reject Unicode line and paragraph separators as well as invisible controls, preventing multi-line audit presentation ambiguity.

### Signed decoded RADIUS accounting fixtures (non-operational preview)
- No network packet listener exists in this increment. This is a signed **loopback-only JSON fixture** endpoint, guarded by the dedicated test lab secret, demo mode, explicit enablement, strict input size and HMAC replay window.
- The normalizer accepts only explicitly listed decoded RADIUS fields and refuses invalid session/NAS identifiers, malformed 32-bit counters, unsupported status types and nonzero Start counters. BigInt maintains precise byte totals across counter rollover/gigawords and explicitly flags overflow beyond the current DB and lab model.
- Neither the HMAC test key nor an untrusted NAS-Identifier is real router authentication. The response explicitly labels the NAS unverified, the session unauthorized, and all information preview-only. It has no SQL or billing mutation and no access to provider credentials.
- Production prerequisites: authenticated RADIUS Accounting-Request from a registered NAS, RADIUS packet authenticator and message security, retry handling, isolated gateway network, authoritative session/entitlement correlation, 64-bit rollover and quota controls, tested Disconnect/CoA and negative abuse tests using an actual MikroTik device and FreeRADIUS.

### Offline legacy RADIUS packet verifier — no trusted gateway (increment: packet lab)
- Pure binary RFC 2866 Accounting-Request fixture verification only: Code 4, strict packet bounds and length, legacy request authenticator comparison in constant-time, and an explicit allowlist of uniquely occurring safe accounting TLVs. All counters preserve BigInt exactness through the existing RFC 2869 normalizer.
- **Never** treat a matching legacy MD5 authenticator as sufficient production router identity. The module explicitly returns `productionSafe=false`, `nasIdentityVerified=false`, `replayProtectionVerified=false`, and `radiusTransportTrusted=false`.
- This module has no SQL, HTTP, UDP, RADIUS response, session/entitlement creation, router pairing or customer payment side effects. The shared secret supplied to tests is intentionally public test material; real secrets must never be checked in.
- Production design must choose a secure authenticated RADIUS transport (RADIUS/1.1 over TLS when compatible or an appropriately isolated protected NAS network), protect against replay/retransmission, bind a vetted router identity to a registered gateway, integrate authentic accounting with an entitled session, test real octet rollover, and audit Disconnect/CoA before permitting service.
- Standards and rationale: RFC 2866's checksum uses MD5, a legacy primitive; RFC 9765 describes a RADIUS/1.1 profile that removes MD5 dependence. Neither a valid checksum nor a source NAS-Identifier in a decoded packet guarantees business authorization.

### Offline MikroTik retry and trace diagnostics (no NAS trust)
- Strict wire parsing recognizes NAS IPv4 source hints, Acct-Delay-Time and
  Event-Timestamp (4-byte integer attributes) without using them as authenticated
  source identity, proof of a valid clock or replay prevention. Unexpected,
  malformed and duplicated attributes remain rejected.
- RFC 2866 retransmissions can change the request Identifier and authenticator
  when Acct-Delay-Time changes. A bounded ordered capture inspector compares
  accounting fields across such variants and reports **possible** duplicates,
  missing starts, regressing counters/times and records after Stop.
- Neither equal-looking records nor the lab-shared-secret checksum proves
  the same event or a trustworthy device. Capture reorder and clock errors can
  produce false anomaly hints. The inspector cannot change Wi-Fi sessions,
  provision customer access, send RADIUS replies or create financial entries.
- Network activation remains blocked without real authenticated MikroTik and
  FreeRADIUS integration, secure NAS provisioning/revocation, operational
  idempotency and independent quota/Disconnect/CoA verification.

### Combined RADIUS usage precision (offline laboratory)
- RFC 2869 Gigawords conversion and per-direction octet counters are represented with BigInt and exact decimal strings. The lab accounting compatibility flag must be **false** when either direction **or the sum of both directions** exceeds JavaScript's maximum safe integer, even if each direction individually fits. Otherwise downstream number-based total usage could silently round a byte.
- PostgreSQL signed BIGINT compatibility remains a separate check for each counter and their combined total. Neither precision flag authenticates a router, authorizes a session, or permits real billing. The laboratory packet parser and JSON preview share this normalizer and have regression tests at the exact 2^53-1/2^53 boundary.

### Tenant-bound append-only gateway field check reports (migration 0020)
- Check submissions require fresh MFA-authenticated console sessions; current administrator privilege is rechecked under organization/site/gateway locks at write time. Viewers, unassigned users, suspended organizations/sites and foreign site/gateway paths cannot mutate the reports.
- A strict allowlist limits observations to five installation/lab categories and three explicitly self-reported statuses. Notes must be printable, single-line and bounded; common credential-labelled secrets are rejected. This is not a secret storage system; operational staff must not enter credentials.
- Every state change appends a unique gateway/check/version event; immutable update/delete triggers and audit entries preserve history. Optimistic versions prevent stale overwrites, while byte-identical repeated reports are idempotent.
- Restricted partner readers can SELECT via the existing session-bound sites/gateways RLS path. The CI reader receives only SELECT on event rows, never mutation grants. Partner organization and site relationships are locked and verified by the API before insertion.
- Self-reported field passes never change gateway `proposed` status, issue RADIUS secrets or activate a customer network. Commercial launch still requires independent device and supplier verification.

### Gateway checklist reviewer separation and stale evidence (increment 0021)
- An MFA-verified platform admin with a recently established session, a currently active platform role, same-origin request and an approved site-documentation record is required to record a gateway checklist review. Tenant admins/viewers cannot review or issue credentials.
- Acceptance requires all five **self-reported** latest field observations to indicate a reported pass **and** that none was submitted by the reviewer. This is role separation for documentation acceptance, not evidence of physical device security.
- Every append-only, versioned acceptance/rejection records a hash of source field-check versions/statuses and a site review version. Gateway/site/organization locking blocks concurrent documentation mutation during review. Changing field evidence or site approval status invalidates currentness dynamically, without altering past audit records.
- The RLS-protected review list uses existing authenticated partner/site ownership; dedicated tenant readers get SELECT only, never INSERT/UPDATE/DELETE. Review notes prohibit credential-like assignments. The operator UI displays stale vs current and never represents either as hardware pairing or customer service activation.
- **No actual network credentials or pairing artifacts are generated.** Before pilot commissioning: verified device serial/certificate ownership, mutually authenticated network transport, encrypted RADIUS secrets, physical installation evidence, real router accounting/CoA tests and independent sign-off remain necessary.

### Unverified MikroTik model/serial/MAC inventory (increment 0022)
- Hardware labels are entered by authenticated, recently signed-in, MFA-verified platform or partner admins for a proposed gateway only, under strict organization → site → gateway database locks and a live membership/role recheck.
- The database stores one current claimed serial and physical interface MAC per gateway, and globally rejects duplicate current serial/MAC claims even across partners; corrections are logged in immutable versioned audit events. Tenant readers have SELECT only on the two RLS-scoped tables.
- Physical MAC input is strictly unicast and globally assigned; multicast, locally administered, all-zero and broadcast values are rejected. Serial and MAC are canonicalized to prevent trivial case/format duplication. Inspection notes must be printable and contain no credential assignments.
- Recording a serial/MAC does **not** authenticate the physical router. MAC values and factory serials can be copied or spoofed, so no NAS authorization, network secrets, device pairing, certificates, quota enforcement, user access or billable entitlements are ever derived from this inventory.
- Actual pairing remains blocked pending proof of possession through a reviewed on-device challenge or mutually authenticated transport, registered device identity, key rotation/revocation, protected FreeRADIUS client configuration, and real device tests.

### Lab-only Ed25519 possession challenge, never actual device attestation (increment 0023)

- Challenge issue requires a *currently active platform admin* with MFA/recent sign-in and a matching non-suspended organization, platform-approved site, proposed gateway, current accepted reviewer-separated field checklist and claimed hardware-version. A separate authorized administrator is required to submit the signature.
- The canonical signed message binds organization/site/gateway, current claimed-hardware version, current checklist and site-review versions, the SPKI public-key SHA-256 fingerprint, and a random 256-bit nonce. The server persists only its SHA-256 digest, not plaintext, and accepts strictly canonical public keys and 64-byte Ed25519 signatures.
- One unexpired challenge per gateway, a five-minute expiry, five failed attempts, and ten issued challenges per 24 hours are enforced under database locks. Successful evidence is atomically one-use, append-only and audit-logged with a signature hash. Wrong signatures increment a bounded failure counter; later replays are rejected.
- An accepted lab software-key proof is shown as current only while the underlying claimed hardware version, approved site version, checklist evidence and review version remain unchanged. Any mismatch leaves historical evidence but makes current=false.
- Tenant readers have no direct access to challenges, their SPKI values or any private keys. They may read only RLS-scoped **successful lab key proof summaries**, never mutate them. No key is used as a network shared secret or an operational NAS identity.
- **Crucial limitation:** key possession has no intrinsic tie to MikroTik hardware. A fully fabricated software key can satisfy this lab test. It is therefore not a production pairing, trust anchor, certificate approval, or proof of physical access. Actual manufacture/device provenance and proof of a pre-provisioned key under authenticated hardware control are required for a real rollout.

### Disconnect/CoA engineering is still **offline only** (increment: RFC 5176 lab)

- A synthetic builder produces Code 40 Disconnect-Request packets with a single signed Message-Authenticator, a correct legacy Request Authenticator, a restricted test-only User-Name/session/NAS, reserved TEST-NET IPv4 and fixed RADIUS TLV structures. It cannot address a real device or user, and has **no network I/O**.
- The pure response inspector checks Code 41/42, identifier, original request HMAC and checksum, exactly one response MAC and corresponding Response Authenticator, with constant-time digest comparisons. It fails closed on unknown/malformed attributes, tampering, wrong secrets and mismatched responses.
- An offline ACK remains `actualDisconnectConfirmed=false`, and a NAK never modifies a quota. It is forbidden to use offline authenticity checks to infer actual NAS identity, session authorization, customer disconnection, transport security or billing.
- **MD5/HMAC-MD5 are inherited RADIUS compatibility primitives, not acceptable independently for open-Internet NAS control.** Before any real CoA/Disconnect implementation: use a trusted, isolated channel and an independently verified NAS identity; map entitlements and sessions authoritatively; enforce least-privileged per-router authorization; validate source addressing, replay/clock windows, response origin/timeout and rate limits; confirm disconnection through real accounting; and complete hardware QA and secure credential rotation/revocation.
- The test module never opens a UDP socket, exposes an HTTP control endpoint, stores router secrets or sends Disconnect/CoA packets. No experimental code is connected to production or demo entitlement paths.

### Pure offline quota advisory cannot revoke real customer sessions

- The quota rehearsal exclusively composes existing non-operational accounting and Disconnect packet fixtures; it is **not** reachable through the deployed web app and has no networking, database, billing, FreeRADIUS or gateway control dependencies. Fixture URLs/IPs are restricted to RFC 5737 documentation networks and user/NAS/session names to `lab-...` patterns.
- Exact decimal quota values are validated against the safe-integer lab model. Cumulative observed bytes are compared exactly using BigInt. Suspect/mismatched session identifiers, missing Start, counter regressions and large/unrepresentable accounting payloads yield a manual-review outcome, never a forced Disconnect or entitlement change.
- A late retransmission of an earlier Interim-Update cannot overrule a separately observed Stop. A synthetic ACK, NAK or missing response is always distinguished from an actual RADIUS exchange and never sets `quotaEnforced` or `actualDisconnectConfirmed` true.
- No authenticated session lookup exists in this module. Before production, build independently reviewed secure NAS/FreeRADIUS transport, authoritative session/entitlement mapping, deduplication, time-window and rate-limit policies, real ACK+subsequent-accounting evidence, cross-NAS isolation and emergency recovery/rollback procedures. Do not wire this pure simulation into any live disconnect route.

## eSIM activation payload encryption (development-only, migration 0024)

The provider-neutral vault in `src/lib/esim-activation-vault.ts` uses AES-256-GCM with a random 96-bit nonce and 128-bit authentication tag, binds ciphertext to an immutable entitlement UUID and exact supplier reference, and authenticates the envelope header/key ID. Keys are exactly 32 bytes; a key ID selects an explicitly supplied keyring for eventual rotation. The ciphertext can be stored in the existing `entitlements.encrypted_activation_data` column. SQL migration 0024 rejects apparent plaintext, non-eSIM use and malformed envelope lengths/headers, **but the SQL constraint cannot validate AES-GCM authentication**. Do not infer an activated SIM, paid order or successful provider callback from an envelope or its metadata.

The current code is only an offline primitive and tests. It does **not** configure a key manager, decrypt over HTTP, onboard suppliers, operate in production, or authorize reads. Any future lifecycle must isolate key material outside the PostgreSQL/schema-owner and app logs, handle key backup/rotation/revocation with dual-key window, audit customer reauthentication and each attempted secret reveal, authorize only the entitled customer or narrowly verified support, rate-limit access, redact response telemetry and error reporting, and protect screenshots/QR privacy to the extent platform controls allow. Access attempts must not reveal whether another entitlement has stored data. The existing application/database owner and RLS coverage are not yet production ready; do not activate commercial provisioning until independent threat model, database role segregation, provider contract and pilot approval are completed.

## Read-only entitlement history (development only)

`GET /api/account/entitlements` is authenticated and uncached, with an explicit allowlisted projection of up to 50 tenant-bound entitlements. It requires `LWC_TENANT_READER_DATABASE_URL` and an independently restricted `LWC_TENANT_READER_ROLE` even in development; it does **not** fall back to the schema-owner connection. The disposable CI reader is granted SELECT on only nonsecret entitlement columns; no SELECT on `encrypted_activation_data`, `supplier_reference`, or `SELECT *` is granted. CI covers active session binding, cross-customer isolation, secret-column denial, forbidden writes and zero-entitlement HTTP behavior. Usage counts are decimal strings to prevent JavaScript precision loss. Empty history is not evidence of payment or network activation.

For a real deployment, a DBA must provision equivalent column-level grants on a separately authenticated, nonowner, non-BYPASSRLS runtime identity and test the same tenant-denial cases. The existing table owner, customer-auth lookup, service writes, KMS and actual supplier pairing are still not approved for production. `encrypted_activation_data` must **never** be included in account history, general admin views, analytics or logs.

## Provisioning outbox isolation (development migrations 0025–0026)

A sandbox-only `esim.provision.requested` event can be queued only for a matching eSIM plan, queued provider operation, a database-marked-paid **single-unit order with an intact amount snapshot**, and a supplier in `sandbox` status. Migration 0026 freezes quantity and amount snapshots after queueing, without preventing subsequent refund/cancellation statuses. Partial unique indexes enforce one initial provision per order and one event per operation. Event payloads must be exactly `{}` to avoid recording activation or customer secrets. Lease fields require coherent token/expiry metadata and at most five attempts. CI-only queue methods use the explicitly disposable loopback database, confirm an active SQL transaction and have **no network transport**. Expired leases are intentionally ambiguous and are not automatically reclaimed. This is NOT proof that a payment is real, nor an authorization to provide telecom access. Read `docs/PROVISIONING_OUTBOX.md` before extending it.

### CI-only sandbox eSIM lease-resolution gate (migration 0027)

- All four simulated outcomes are terminal `dead_letter` with no retry and no supplier transport. A `mock_ack`/unknown is **ambiguous**; neither can set operation state to succeeded or activate an eSIM. The helper requires a disposable CI database login, an active caller-managed transaction, and a matching, unexpired lease token.
- PostgreSQL independently checks the lease, queued operation, single-unit paid order structure and sandbox eSIM supplier before appending immutable evidence. The token and result are unique per operation/outbox. A changed or forged token, expired lease, altered replay, or UPDATE/DELETE of resolution evidence fails closed.
- No customer identity, supplier reference, payment details, EID/ICCID, activation key or raw webhook contents are stored in resolution evidence. Tenant readers and production application roles are not granted access to internal proof records.
- Current order.status='paid' is a **synthetic structural flag only**. This work must never be used to infer real payment verification, provider acceptance, fulfilment, a customer entitlement, or recovery permission on uncertain network outcomes.

## Platform-only sandbox eSIM queue diagnostics

`/api/console/provisioning-diagnostics` is a GET-only, no-store, noindex development endpoint under the existing verified-email/MFA console guard and **platform administrator** role. A separate runtime staff check happens inside a `REPEATABLE READ READ ONLY` transaction. SQL uses explicit nonsecret columns and 40-row pagination bound, omitting order/customer/supplier identifiers, activation ciphertext, outbox payload, provider references and lease tokens. CI browser HTTP tests cover signed-out accounts, partner roles, synthetic expired leases/dead-letter history, field redaction and rejected mutation. It is not a merchant reconciliation, audit log of real provider traffic, or a tool to dispatch/retry eSIM activation.

## Append-only eSIM sandbox triage — no provisioning authority

Migration 0028 adds `sandbox_esim_triage_events`: staff-linked, versioned, idempotent, structurally validated events for investigating/escalating/holding expired-lease or dead-letter CI eSIM queue items. SQL checks the staff role and outbox state under row locks; UPDATE/DELETE fail. It grants no tenant DML and has no SELECT RLS policy for customers/partners. The POST route enforces same origin, verified email, MFA, a recent session, active platform staff role, strict enumerated input and an optimistic version token. The account history, supplier references, secret activation envelopes and payment records cannot be altered through this workflow; **triage never means resolved, paid, activated or retried**.

## Three-stage CI-only payment evidence gate (0029)

The eSIM queue was explicitly hardened against an unverified `orders.status='paid'` value. It now checks all three append-only `ci_esim_payment_evidence` stages bound to the same eSIM order, amount and currency in enqueue, SQL trigger, lease and mock resolution. Inserting the first synthetic proof freezes amount and quantity. The evidence table has RLS enabled, no tenant/customer grants, single-stage uniqueness and immutable UPDATE/DELETE guards. **These are synthetic assertions generated in isolated CI—not cryptographic or independently verified merchant evidence.** They cannot authorize actual payments, production provisioning, customer entitlements or network service. The real provider verifier must use authenticated raw callbacks, independent provider lookup and independently matched settlements with least-privilege operational controls.

## Customer order history and ordered-plan scope (0030)

The customer-facing `GET /api/account/orders` uses only a dedicated tenant reader with a separate restricted login and live opaque-session-bound RLS. Orders have column-granted safe fields only (`id`, `customer_id` for RLS, `plan_id`, status, quantity, amount/currency and timestamps). The `payment_reference` and `idempotency_key` are never selected or granted. The ordered plan is exposed using `SELECT(id,name,channel)` on `plans` guarded by an RLS policy that requires an order belonging to `lwc_authenticated_customer()`; supplier linkage, wholesale price, stock and unpublished unowned catalog plans are inaccessible. Account UI labels database `paid`, `provisioning` and `fulfilled` states as **unverified**, never external payment or real activation proof. CI checks tenant A/B isolation, anonymous/revoked sessions, forbidden column access, privilege boundaries and rejected writes. No order writer, merchant callback, provider activation, public status lookup or commercial service was introduced.

## Read-only customer order progress — no external payment or activation assertion

The parameterized `GET /api/account/orders/[orderId]` requires an authenticated session and a distinct, restricted tenant-reader login. Both the order-plan join and linked entitlement lookup run within **one** session-bound read-only RLS transaction, filter by authenticated customer ID and order ID, and select explicit safe columns. Unknown, malformed and other-customer order IDs are indistinguishable 404 responses; anonymous requests are 401. No order or entitlement mutation, external supplier request, payment, refund or retry route is present. The response always declares `externalPaymentVerified:false` and `providerActivationVerified:false`, even if the order is marked `paid`/`fulfilled` or an entitlement is locally `active`. The account UI renders four diagnostic stages and safe next actions. CI tests cover all order states, cross-customer order/entitlement visibility, restricted secret columns, session revocation and rejected POST.

## Merchant reconciliation boundary — read-only comparison, no merchant trust (development)

The new `merchant-evidence-review.ts` uses exact string-encoded 64-bit minor-unit amounts and strict UTC timestamps, binds callback, independently supplied lookup and settlement values to the same order/provider/transaction and requires `gross=net+fee`. It rejects insufficient, mismatched, stale, reversed or invalid records. **Input objects are not authenticated evidence**: the module cannot verify callback signatures, API transport, statement provenance or merchant settlement. The strongest result is a diagnostic `candidate_match` which always returns four false authorization flags. `merchant-provider-contract.ts` defines but does not implement the authenticated source adapters. There are no new payment routes, credentials, databases, SQL grants or status-change capabilities. See `docs/MERCHANT_PAYMENT_VERIFICATION.md` for production acceptance criteria.

## Customer order history keyset cursors

`GET /api/account/orders` returns at most 20 records and a `nextCursor`
only when an older page exists. The opaque cursor is HMAC-protected using
the **server-held session token hash** and a versioned/customer-specific
domain separator, so it cannot be replayed across accounts or login sessions.
The PostgreSQL restricted reader still independently checks that the session
is active, non-revoked, non-superuser, bound to the customer and protected by
table RLS; a cursor is not a credential.

The cursor carries only the most recent page's oldest `created_at`
timestamp and UUID (the original PostgreSQL six-digit microsecond precision,
not the truncated JavaScript display Date). Malformed, duplicate or unknown
query parameters, tampering and cross-session cursors fail with a generic
400 after authentication; anonymous requests return 401. An indexed,
read-only keyset query enforces strict customer ownership and bounded
21-row database reads for a 20-order page. No payment reference, encrypted
eSIM activation, supplier reference or account secret is selected or returned.
Both status indicators remain permanently false for independent merchant
verification and live provisioning. This is development-stage local history,
not an external transaction statement.
