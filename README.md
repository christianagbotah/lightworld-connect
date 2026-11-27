# Lightworld Connect

A standalone, Ghana-first **hybrid eSIM + cloud-managed Wi-Fi** platform for Lightworld Technologies Ltd.

**Status:** Private development prototype. The storefront, captive portal, mock checkout and network dashboards are demonstrations. PostgreSQL-backed customer accounts, email verification/recovery, saved demonstration quotes, and restricted partner/platform administration and TOTP multi-factor authentication are implemented for isolated development only. No live telecom provisioning, RADIUS gateway, payment capture, regulatory authorization, or production deployment is connected.

## Local development

```bash
npm install
npm run dev
npm run typecheck
npm test
npm run build
```

Open `http://localhost:3000`.

## Surfaces

- `/` — customer storefront, eSIM plans, hotspot selection and simulated checkout.
- `/portal` — captive-portal demonstration for users without SIM/eSIM.
- `/account` — customer identity, email confirmation/recovery, profile, security and saved demo quotes (isolated PostgreSQL).
- `/admin` — **public, unprivileged demo** network operations screen; not real administration.
- `/console` — restricted platform/partner organization and membership console; requires an authorized, email-verified role.
- `/api/catalog`, `/api/hotspots`, `/api/health` — read-only demo endpoints.
- `/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/email/*`, `/api/auth/password/*`, `/api/account` — DB-backed customer identity and recovery endpoints, fail closed without DATABASE_URL.
- `/api/account/quotes` — authenticated, idempotent **demo quote** save/history with server-side price snapshots. Requires NEXT_PUBLIC_DEMO_MODE=true, never charges or provisions.
- `/api/account/entitlements` — authenticated, read-only connectivity-plan history via a separate RLS-restricted database login. Activation data and supplier references are never exposed.
- `/api/console/self`, `/api/console/organizations`, `/api/console/organizations/[id]/members` — restricted, audited platform/partner operations that require verified email and a verified MFA session.
- `/api/console/provisioning-diagnostics` — read-only development-mode, platform-admin/MFA-gated eSIM queue status with no customer or provider secrets and no retry action.
- `/api/auth/mfa/setup`, `/api/auth/mfa/confirm`, `/api/auth/mfa/status` — authenticated TOTP enrollment with encrypted secrets and one-time recovery codes.
- `/api/demo/orders` — validation-only order simulation. **No customer charges or provisioning.**
- `db/schema.sql`, `db/migrations/` and `db/migrate.mjs` — explicit, transaction-safe PostgreSQL migrations.
- `docs/ARCHITECTURE.md`, `docs/ROADMAP.md`, `docs/SECURITY.md`, `docs/PROVISIONING_OUTBOX.md` — architecture, release gates, security and CI-only provisioning-outbox controls.

## Product architecture

One customer identity and payment experience, **two independent entitlements**: Wi-Fi traffic is carried by partner broadband/gateways; eSIM traffic is carried by licensed carrier/wholesale providers. The cloud is the control plane, **not** the customer data-traffic path.

### eSIM activation data protection (development-only cryptographic primitive)

`src/lib/esim-activation-vault.ts` seals future supplier-delivered activation strings as a versioned AES-256-GCM binary envelope for the existing `entitlements.encrypted_activation_data` field. Each seal uses a fresh 96-bit nonce and authenticated associated data for the **entitlement UUID, supplier reference, and versioned key ID**. Key identifiers support managed rotation; key bytes must be kept outside PostgreSQL, source control, telemetry and customer-visible responses. The helper can inspect non-sensitive envelope metadata, while opening the secret requires the matching entitlement/reference and an explicitly supplied keyring. Migration `0024_esim_activation_envelope` rejects obvious plaintext/non-eSIM blobs in this column; its SQL marker check **does not** establish authenticity without AES-GCM verification.

This is **not** a provisioning or activation feature and is not wired to HTTP, suppliers or payments. No eSIM activation string is stored by a live service yet. Real integration still needs contracted suppliers, encrypted key management with rotation/recovery, narrowly authorized audited customer reveal, endpoint redaction, deletion/retention policies, and independent threat-model/security review. Treat any supplier `activationCode` as sensitive plaintext in transit and immediately seal it before persistence.

## Safety gates

- Do not advertise real bundles or accept real payments until wholesale contracts, coverage, price and regulatory terms are verified.
- Never simulate a successful real purchase, payment or activation.
- Production requires server-side auth, provider-backed inventory, persistent DB transactions, verified payment webhooks, outbox/idempotency, RADIUS over VPN, guest-network isolation, audit trails, and live endpoint monitoring.
- Do not deploy the prototype publicly on the existing multi-tenant PHP VPS. Use dedicated isolated infrastructure.

Copyright (c) 2026 Lightworld Technologies Ltd.

## Isolated development database setup

Use a dedicated PostgreSQL database and a restricted database role. Never point a development environment at an existing application database. Set `DATABASE_URL` in **untracked** `.env.local` (not committed to GitHub). The Next.js runtime reads `.env.local`; the explicit Node migration command needs `--env-file`:

```bash
ALLOW_CONNECT_DB_MIGRATE=yes node --env-file=.env.local db/migrate.mjs
npm run dev
```

The migration script acquires a PostgreSQL advisory lock, applies each migration in a transaction, and records applied versions. Running it twice skips already-applied migrations. The explicit `ALLOW_CONNECT_DB_MIGRATE=yes` confirmation prevents accidental schema changes. Set `APP_ORIGIN` to the precise HTTPS origin **before any production-like testing**; production-mode mutation endpoints fail closed if it is absent.

Registration is email/password with optional, explicitly configured SMTP ownership verification. Email ownership and regulated customer identity are **separate**; even a verified email does not authorize paid purchases, telecom provisioning or partner/admin operations. Sessions use a random opaque 256-bit token in an HttpOnly cookie, with only its SHA-256 digest stored in the DB. Session expiry is 7 days, and logout revokes the server-side record. Passwords are salted and hashed using Node scrypt. Authenticated profile updates and sign-in audit logs are stored transactionally.

The isolated-DB rollback test is opt-in by setting `TEST_DATABASE_URL` to a known disposable database with all migrations applied. The full HTTP account regression suite is opt-in via `SMOKE_BASE_URL` and refuses non-loopback addresses. GitHub Actions now runs PostgreSQL 16, explicit migrations, transactional tests, a production-mode Next server on loopback, and the end-to-end session/cookie/origin tests. Local unit tests do not touch a database or HTTP server unless explicitly configured.

**Not yet built:** MFA, partner/admin RBAC, provider-verified payments, production orders/entitlements, webhook inbox/reconciliation, production monitoring, live eSIM/Wi-Fi integration or mobile binaries. The private development VPS is **not approved** as a public production host.

### Account verification and password recovery (development)
Explicitly apply migration `0003_account_security` after choosing an isolated PostgreSQL database; it adds email verification and one-time password-reset challenges. SMTP is disabled by default. To enable delivery in an authorized staging environment, set `SMTP_ENABLED=yes`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`, `SMTP_USERNAME`, `SMTP_PASSWORD` (when required), and a canonical HTTPS `APP_ORIGIN`. Never commit these credentials. TLS/STARTTLS with certificate verification is mandatory outside the explicitly opted-in loopback Mailpit test setup. Verification links expire after 30 minutes; reset links after 15 minutes. Password changes or resets revoke all active sessions. Email ownership remains **separate from identity/KYC verification**. GitHub Actions runs SMTP and recovery regression tests against an isolated local Mailpit service.

### Saved demonstration quotes (increment 0004)
An authenticated customer can save a sample plan selection from the storefront and view the last 20 quotes on their account page. The server validates the plan, hotspot and quantity, calculates the amount in integer pesewas, saves a snapshot, and enforces a per-customer idempotency key and a 60-new-quotes-per-hour limit. Retrying with the same key returns the existing quote; reusing it for a different selection is rejected. Each quote is explicitly `simulated_only`, `paid=false`, `provisioned=false`, and **never creates an order, payment, or entitlement**. The endpoint requires a signed-in customer and `NEXT_PUBLIC_DEMO_MODE=true`. The feature is a transactional UI/UX rehearsal, not a licensed commercial service.

### Secure operations console (development increment 0005)

Migration `0005_partner_access` adds **offline-assigned platform administrator** roles, organization-scoped partner administrator/viewer memberships, and partner contact records. Registration never grants operations privileges. The console at `/console` requires a valid customer session, an email-verified account and a platform/partner role. The server scopes organization and member reads and writes by authorized membership; partner administrators can add **only viewers** to their own organization, and only the platform administrator can appoint another partner administrator or create a pending organization. A fresh sign-in within 30 minutes is required for privileged mutations. Organization creation **never activates an organization, gateway or payment provider**.

An MFA-enabled, email-verified existing customer's first platform role can be assigned **only by an authorized operator** running an offline command after checking the intended database and user, and exporting these values in the operator's shell (never commit or log secrets):

```bash
# Only from an authorized isolated development shell with DATABASE_URL already configured
LWC_ADMIN_EMAIL=verified-operator@example.com \
LWC_ALLOW_ADMIN_BOOTSTRAP=I_UNDERSTAND_THIS_GRANTS_PLATFORM_ACCESS \
npm run admin:bootstrap
```

The script fails closed without both the exact gate and a previously verified customer, writes an audit event, and is never exposed through HTTP. Do not run it against a shared/prod database without a separate approved access process. Production requires MFA, a formal operator approval/revocation workflow, tenant database RLS, penetration testing and an isolated application/database host before enabling real operations. The public `/admin` page is still a mock dashboard and must not be used to access customer records.

### Authenticator-based MFA (development increment 0006)

Migration `0006_mfa` adds encrypted authenticator enrollment, one-time recovery-code hashes, replay-resistant TOTP counters and session-level MFA verification. Set `MFA_ENCRYPTION_KEY` to a secret, random 32-byte base64url key in **the host's secret manager or untracked environment** before offering MFA setup; otherwise setup fails closed. Do not reuse the public GitHub CI-only key. Losing/changing the encryption key will break existing second factors; production requires managed key rotation, backups and documented account-recovery procedures.

An email-verified customer signs in, enters their current password to start a 10-minute enrollment, adds the secret manually to an authenticator app, then confirms with a six-digit time-based code. They receive eight 128-bit recovery codes displayed **only once**. Existing sessions except the enrolling session are revoked. After activation, every subsequent login requires an unused, time-windowed authenticator code or a previously unused recovery code, in addition to the password. Replayed TOTP steps and recovery codes are rejected transactionally. Privileged console access requires an enabled MFA method and a session whose MFA has been verified.

**Limitations:** There is deliberately no customer-controlled MFA disable/bypass endpoint. Locked-out customers need a separately designed identity-verified support recovery process; possession of email alone never bypasses MFA. Production also requires MFA account recovery governance, monitored alerting, key rotation/KMS and independent security testing.

### Account session controls (increment 0007)
Migration `0007_session_controls` adds a non-secret public identifier to each session. On the customer `/account` page, active sign-ins can be listed, individually revoked or signed out across other/all devices. The database never returns the login token or its persisted digest to the browser. Writes require a session created within 30 minutes and matching browser Origin, and are tenant-filtered, transactional and audited. Logins cap a customer to 20 unrevoked, unexpired sessions.

### Safe deployment preflight
Run `npm run readiness` on a planned deployment environment to enumerate failing launch gates. The script is deliberately **read-only and fails with a nonzero exit code** until live provider implementations, finance reconciliation, tenant RLS, compliance, infrastructure and independent security checks are actually complete. It reports status but never secrets. Passing a Next.js build or GitHub CI is not the same as production release approval.

Basic response-hardening headers now deny iframe embedding, sniffing, and object plugins; prevent referrer leakage and restrict sensitive browser permissions. Full nonce-based script CSP still requires dedicated per-request testing and is not claimed implemented.

### Signed internal payment webhook simulator (increment 0008)

This is an **isolated loopback-only test harness**, NOT a real Hubtel, Paystack or Flutterwave adapter. Migration `0008_sandbox_payments` creates `sandbox_payment_intents` and `sandbox_payment_events`, deliberately separate from commercial `orders`, `payment_events`, `entitlements` and settlement ledgers. No real gateway, currency transfer, refund or network activation takes place.

Enable it **only in a disposable development environment** with all of:
```dotenv
APP_ORIGIN=http://127.0.0.1:3100
NEXT_PUBLIC_DEMO_MODE=true
PAYMENT_SANDBOX_ENABLED=yes
PAYMENT_SANDBOX_LOOPBACK_ONLY=yes
PAYMENT_SANDBOX_SIGNING_KEY=<unique locally generated secret of at least 32 characters>
```
The app denies all sandbox requests if any of these gates fail, if the canonical application origin is non-loopback, or if the webhook is unsigned. An email-verified signed-in customer can start a simulated checkout from a saved demo quote using `POST /api/account/sandbox-checkouts` with `{ "quoteId": "<UUID>", "idempotencyKey": "<16-120 alphanumeric/dash/underscore>" }`; the quote's server-stored amount/currency is used, and a quote gets at most one checkout. `GET /api/account/sandbox-checkouts` lists only the current customer's test records.

An internal test driver can send `POST /api/internal/sandbox-payments/webhook` with a raw JSON object containing `eventId`, `intentId`, `result` (`confirmed` or `rejected`), `amountPesewas`, `currency` and `providerReference`. It must include `x-lwc-sandbox-timestamp` (Unix seconds) and `x-lwc-sandbox-signature` (lowercase hexadecimal HMAC-SHA256 of `timestamp + '.' + exact_raw_json` using the local signing key). The receiver limits requests to 8 KiB, requires a timestamp within five minutes, stores each event ID once, rejects conflicting replays, quarantines mismatched amounts/currencies and ignores contradictory notifications once the test state is final.

Even a valid `confirmed` event produces only `test_confirmed`; it **never** sets a commercial order to paid or creates an entitlement. Signed API callbacks from actual providers are **not** compatible with this custom test signature and must be implemented only from each provider's current official sandbox specification. Further required work: provider-specific verified callbacks, persisted immutable order ledger, merchant reconciliation, refunds and settlement, independent sandbox certification and provider contracts.

### Partner role revocation and tenant row policies (increment 0009)

The authenticated `/console` now includes a team roster with **Revoke** controls and a backdrop-confirmation dialog. `DELETE /api/console/organizations/[id]/members/[customerId]` suspends scoped memberships without deleting the customer's account. Platform administrators can revoke partner admins or viewers; partner admins can revoke **viewers only** and cannot change their own administrator status. Revocation is transactionally audited, idempotent, same-origin protected, and requires a recently authenticated MFA session. Writes re-check the actor's current database privileges under locks so stale role snapshots do not authorize new changes. Reactivation is an explicitly audited platform/partner role assignment.

For exceptional platform-level revocation, an operator must use `npm run admin:revoke` **offline** with `LWC_ALLOW_ADMIN_REVOKE=I_UNDERSTAND_THIS_REVOKES_PLATFORM_ACCESS`, `LWC_ADMIN_EMAIL=<target>`, `LWC_REVOKE_BY_EMAIL=<distinct-active-operator>`, and a carefully verified `DATABASE_URL`. The script refuses an unauthenticated operator assertion or the last active platform admin, and invalidates all sessions of the revoked platform administrator. The database operator still needs an independently authenticated human approval process before running this command in production.

`0009_partner_rls` introduces SQL `SELECT` row-level-security policies for organizations, contacts, memberships, sites, gateways and partner settlements. A dedicated non-owner, non-`BYPASSRLS` role can read only rows owned by a customer with active, unsuspended membership, as set in transaction-scoped `lwc.customer_id`. Database writes by that role are denied. This is a **defense-in-depth prototype**: the application's table-owner connection still bypasses those policies for many paths. The partner organization listing uses the restricted role only when `LWC_TENANT_READER_ROLE` is explicitly configured and granted by an operator; otherwise it falls back to existing app-scoped SQL and is **not production-isolated**. CI creates a disposable reader role and tests full tenant isolation, missing context, revocation and denied writes. Never use the CI provisioning script on a shared or production database.

**Production caveat:** transaction-scoped custom PostgreSQL GUCs can be changed by a sufficiently privileged or SQL-injected session. The final deployment therefore needs a restricted service database identity, strongly bound/attested tenant context, full RLS coverage for all sensitive tables and write paths, privilege review, isolated infrastructure and independent penetration testing. None of these launch gates are waived by creating policies.

### Customer-data RLS defense in depth (increment 0010)

Migration `0010_customer_rls` introduces `SELECT`-only PostgreSQL RLS policies scoped to `lwc.customer_id` for customer profiles, devices, saved demonstration quotes, test payment intents and test events, commercial orders, entitlements, Wi-Fi sessions, and payment/provider operation histories. The latter commercial tables are still **unactivated** and are guarded by their existing launch policies. No provider contract, real checkout, entitlement or live network access is enabled by this migration.

`GET /api/account/quotes` and `GET /api/account/sandbox-checkouts` now use the same `withTenantReader` restricted-role transaction as the partner-organization reader if the deployment sets `LWC_TENANT_READER_ROLE`. The SQL query still filters by authenticated `customerId` and the database simultaneously limits visibility under RLS. The reader refuses a superuser, `BYPASSRLS` role, RLS-disabled session or tenant-table owner. The CI-only role grants `SELECT` on necessary tables and **no** identity credentials, MFA secrets, session hashes, payment token credentials or update rights. Direct SQL tests cover missing tenant context, cross-customer reads and denied writes. Existing HTTP integration tests exercise the real restricted reader.

The development server's default database connection remains a table owner and is **not a production runtime identity**. Setting a customer UUID through `set_config` is not a cryptographic trust boundary against arbitrary SQL injection, because a PostgreSQL role may change its own custom GUC. Production still requires database login separation (unprivileged read and write roles), trusted tenant binding or security-definer context verification, full write-surface hardening, comprehensive RLS coverage, and penetration tests. No RLS milestone alone can authorize a production launch.

### Server-session-bound tenant identity (increment 0011)

Migration `0011_session_bound_rls` replaces the custom customer-ID trust boundary in the customer and partner PostgreSQL RLS policies with a **database-verified active login session**. The PostgreSQL function `public.lwc_authenticated_customer()` is defined as `SECURITY DEFINER` with a fixed `pg_catalog` search path and fully qualified customer-session table. It resolves the customer from the high-entropy hashed session token already used by customer authentication, and returns no ID for an unknown, expired or revoked session. `EXECUTE` is denied to `PUBLIC`; a separately provisioned restricted reader must be granted function execution.

`withTenantReader` now accepts a verified server-side session hash, starts a read-only transaction, assumes a validated non-owner reader, puts the hash in a **transaction-scoped database setting**, and checks that PostgreSQL resolves the exact authenticated customer ID before executing the read. The account quote, sandbox history and partner organization list paths now supply the currently authenticated session hash. The database policies no longer trust `lwc.customer_id`, which an injected SQL statement could change.

CI proves that changing a customer-ID setting does not switch tenants, that invalid session hashes return no records, that a revoked session loses data access, and that the restricted role cannot read the `customer_credentials` table or update orders. This is a major security improvement, **not** a production-ready database topology: the default application connection still owns tables, session hashes must be protected as bearer-like credentials for restricted SQL context, and many non-reader writes/operations remain privileged. Production still requires an independently authenticated restricted writer/service identity, no owner/superuser in the web runtime, role/privilege review, monitoring, security testing, and secure secret/backup management.

### Separate PostgreSQL reader login (development increment 0012)

The `LWC_TENANT_READER_DATABASE_URL` setting provides a completely independent PostgreSQL login for all currently restricted tenant reads (partner organizations, customer saved demo quotes and internal test checkout history). With dedicated credentials present, the helper connects **directly as the non-owner role**, instead of connecting as the table owner and relying on `SET ROLE`. The connection uses a read-only transaction, short connection/query timeouts and the existing active-session-bound RLS identity verifier. A misconfigured reader is rejected if its login/user role differs, it has superuser/BYPASSRLS/role-creation/database-creation privileges, owns protected tables, inherits protected ownership, or disables RLS.

In production, a configured `LWC_TENANT_READER_ROLE` **requires** separate `LWC_TENANT_READER_DATABASE_URL` credentials; the table-owner role-switching compatibility path is only allowed in local, non-production development. Store the credentials in the host secret manager, never source control. The production-readiness report has a new `separate_tenant_reader_login` gate to require credential separation, but this is only a configuration check—not a substitute for the database privilege assessment.

GitHub Actions creates a one-off PostgreSQL LOGIN for the restricted reader on the disposable CI database, uses that login in the application, and tests that the user cannot `SET ROLE` to the migration owner, SELECT password/session hashes or change operational records. The CI password is public test-fixture material and **must never be reused** outside CI.

**Remaining limitations:** customer authentication, administrative writes, migrations, outbox processing and commercial transactions still need distinct and thoroughly reviewed least-privilege runtime identities before production. This increment does not enable any real payment, entitlement or eSIM/Wi-Fi service.

### Isolated customer-profile writer (development increment 0013)

Migration `0012_profile_writer` adds the tightly scoped `public.lwc_update_customer_display_name(session_hash,display_name)` database function. It is `SECURITY DEFINER` with a fixed PostgreSQL system search path and explicit `PUBLIC` execution denial. It validates a current, unrevoked customer session, allows only a 2–80-character printable display name, updates just the authorized customer's display name and timestamp, and writes an audit event in the same transaction. It returns only the fields needed by the profile response. No customer identifier supplied by the client can select a different account. No order, payment, entitlement, organization privilege, MFA or email-verification fields are changed by this procedure.

The `LWC_PROFILE_WRITER_DATABASE_URL` and `LWC_PROFILE_WRITER_ROLE` variables direct the profile PATCH endpoint through a **separate PostgreSQL LOGIN** with permission only to invoke the named routine. The application checks that this user is distinct from both the privileged development pool and the read-only tenant pool, has no superuser/BYPASSRLS/CREATEROLE/CREATEDB privileges, is not a member of protected table owners and has no direct UPDATE grant on customers or SELECT grant on customer sessions. The owner-backed local development fallback is disabled whenever Next.js runs in production mode.

CI creates a disposable restricted profile-writer login after migrations and verifies direct table-read/write denial, inability to assume the migration owner, session spoofing resistance, proper audit records and immediately effective session revocation. Full browser profile-edit tests also run with the writer credentials.

**Outstanding before production:** remove the privileged database-owner account from every remaining web-runtime authentication, console, sandbox and service write path, independently audit SECURITY DEFINER routines and secrets, and obtain required supplier, payment, regulatory and security approvals.

### Secure pilot Wi-Fi site & gateway inventory (development increment 0014)

Within the protected `/console`, platform administrators and partner administrators can now prepare **pending** site records with a name, full address, region/province, two-letter country code (defaults to Ghana) and optional paired GPS coordinates. A pilot-site list is visible to that organization's authorized partners, including read-only viewers. Each site can contain **proposed MikroTik gateway records** (NAS ID and public label) created by an administrator. Creating these records does not connect a device, issue credentials, enable a RADIUS account, alter customer entitlements or provision a paid service.

The scoped API endpoints are `GET/POST /api/console/organizations/{orgId}/sites` and `POST /api/console/organizations/{orgId}/sites/{siteId}/gateways`. They enforce email-verified MFA role access, recent sign-in and Origin checks for writes, and revalidate the actor's live database permissions under organization locks. Partner viewers and members of other organizations cannot create or inspect foreign records. Site creation is capped at 100 per organization and proposals at 20 gateways per site. Duplicate NAS identifiers are rejected, and writes append auditable `console.site.propose` or `console.gateway.propose` events in the same database transaction.

When a restricted tenant reader is configured, partner site and gateway lists run through session-bound PostgreSQL RLS and the **separately authenticated reader LOGIN**. The disposable CI fixture grants explicit SELECT on `sites` and `gateways`; sensitive network connection keys, VPN identities and RADIUS credentials are never returned by these endpoints.

**Not yet implemented:** on-site installation verification, router pairing with mutual authentication, FreeRADIUS integration, voucher/usage accounting, quota enforcement and automatic network shutdown, topology diagnostics, provider/partner agreement approvals and production network activation. These are separate acceptance gates, not implied by an inventory entry.

### Wi-Fi pilot site review and suspension (migration 0013)

Platform administrators can review proposed Wi-Fi site **documentation** in `/console`. The site records an explicit, human-readable field-survey note, reviewing administrator, timestamp and monotonically increasing review version. Review history is immutable from the API and visible to the partner's authorized personnel. Review actions use `PATCH /api/console/organizations/[id]/sites/[siteId]/review` with `{ "expectedStatus": "pending", "status": "approved", "note": "..." }`.

Only an MFA-verified, recently authenticated platform administrator can submit a review, with same-origin protection, a transaction-time database staff-role check and a row lock. Legal transitions are `pending -> approved`, `pending -> suspended`, `approved -> suspended`, and `suspended -> pending`. A previously suspended site needs a fresh pending review before approval. Optimistic `expectedStatus` prevents stale decisions, and repeat same-state submissions do not duplicate audits. The note is limited to 12–500 printable characters without invisible or bidi controls.

The site's `approved` state means **documentation accepted for laboratory preparation only**. It neither approves the commercial partner nor changes a gateway out of `proposed`, issues RADIUS credentials, pairs a router, creates network access, charges a customer or provisions an eSIM. Site suspension prevents new proposed gateways, but service suspension and active session disconnect are NOT implemented; these must be designed, verified and independently tested before any real gateway can be activated.

Migration `0013_pilot_site_reviews` adds review metadata, a versioned event log, read-only tenant-scoped RLS visibility of the event log, and audit events for changed decisions. The CI-only restricted reader explicitly receives SELECT on the event log. End-to-end tests verify role restrictions, cross-partner visibility, input validation, stale decisions, reversible review history and the no-network-activation invariant.

### Lab-only signed Wi-Fi usage accounting foundation (migration 0014)

The internal endpoint `POST /api/internal/lab/wifi-accounting` models router start/interim/stop accounting without connecting to an actual RADIUS server. This **is not a RADIUS packet decoder, MikroTik adapter, network authorization endpoint or real billing system**. It can be enabled only when `APP_ORIGIN` resolves to the configured loopback HTTP port, `NEXT_PUBLIC_DEMO_MODE=true`, `WIFI_LAB_ACCOUNTING_ENABLED=yes`, and `WIFI_LAB_ACCOUNTING_SIGNING_KEY` is a separate 32+ character internal test secret. Never expose the endpoint publicly.

A local test client submits JSON with UUID `eventId` and `gatewayId`, safe `sessionKey`, ascending integer `sequence`, `kind` (`start`, `interim`, `stop`) and cumulative integer `inputOctets`/`outputOctets`. The caller must sign the **exact raw JSON body** with lowercase HMAC-SHA256 of `unix_seconds + '.' + raw_body` using the lab key. Headers are `x-lwc-lab-timestamp` and `x-lwc-lab-signature`; timestamps older than five minutes, unsigned messages, mutated JSON, large messages, invalid counters and malformed identifiers are rejected.

Only **proposed MikroTik gateways at documentation-approved sites** can receive synthetic lab messages. A gateway-level database lock serializes events. Each event ID is immutable and idempotent; out-of-order records, counter regressions, invalid starts and messages after a terminal stop are persisted with an explicit decision but cannot corrupt session state. Lab sessions track cumulative counters and terminal state, never creating or modifying `wifi_sessions`, `entitlements`, `orders` or `payment_events`. The lab schema is separate and has no grants to partner or customer roles.

These are internal simulation semantics; **real RADIUS Accounting-Request handling will require protocol-correct authenticators, duplicate semantics, network security and vendor-specific octet wrap/gigaword behavior verified against current official specifications and real MikroTik/FreeRADIUS lab hardware**. The CI end-to-end suite signs synthetic events, tests duplicate and conflicting IDs, missing/forged signatures, session ordering and monotonic counters, final stop behavior, site suspension and lack of commercial side effects.

Lab accounting concurrency regression: the HTTP suite concurrently submits six
copies of the same signed event, verifies one insert and five idempotent replays,
and rejects reuse of that event ID from a different proposed gateway with HTTP
409 and no second session. This covers a cross-gateway race that the per-gateway
row lock alone cannot serialize.

- Profile-writer defense in depth: dedicated PostgreSQL LOGIN checks include
  `row_security=on`, no sensitive table ownership or inherited owner membership,
  and no direct DML grants across customer, finance, Wi-Fi and audit tables.
  CI checks the restricted login against real PostgreSQL permissions.

### Advisory Wi-Fi laboratory quota threshold (migration 0015)

Synthetic accounting `start` events may optionally include a positive safe-integer `quotaBytes`. The server freezes that quota at the first accepted session start; subsequent `interim` and `stop` events cannot change it. The quota is written only to isolated `lab_wifi_accounting_sessions` and its signed test event history, and is **not a purchased customer entitlement**.

The lab response now includes a decimal-string `totalOctets`, decimal-string or null `remainingOctets`, `quotaBytes` and sticky `quotaReached`. Totals use exact integer arithmetic (BigInt), even when upload plus download exceeds JavaScript's safe-integer limit. An optional first-crossing timestamp is recorded once in PostgreSQL, after a valid cumulative report reaches the threshold. Older, duplicate, rejected, or out-of-order events cannot reduce usage or clear the crossed flag. An accounting stop may arrive after a threshold crossing and is still recorded.

**This is a simulated quota alarm, NOT quota enforcement.** It does not authorize or disconnect a router, emit CoA/Disconnect-Request packets, revoke any customer session, debit an account or modify commercial Wi-Fi `entitlements`, `wifi_sessions`, `orders` or `payment_events`. It does not imply working MikroTik or FreeRADIUS integration. A production quota controller still requires a trusted NAS/session identity, protocol-accurate 64-bit counters and retransmission behavior, a licensed customer entitlement, fail-safe authorization, device disconnection and recovery.

### Atomic double-entry internal TEST ledger and reconciliation (migration 0016)

Migration `0016_sandbox_test_ledger` introduces two *sandbox-only* tables: `sandbox_test_ledger_journals` and `sandbox_test_ledger_entries`. When a loopback-signed synthetic checkout callback becomes `test_confirmed`, the application now creates a journal with two equal entries in the **same transaction** as the confirmed event and checkout update: `test_clearing` debit and `test_customer_credit` credit. These are fictional test accounting labels, NOT merchant receipts, actual cash, customer funds, a wallet, accounts receivable or spendable balances. Test rejections, mismatches, late callbacks, retries and duplicate events never create additional credits.

The database uses unique intent/event references, explicitly restricted test account codes/sides, immutable update/delete triggers and a deferred commit-time constraint to require exactly one matching debit and one matching credit AND a legitimate applied/confirmed test event tied to an equal-amount, confirmed synthetic checkout. An orphan, unbalanced or fabricated test journal cannot commit. A transaction-scoped advisory lock on the globally unique event ID prevents conflicting concurrent callbacks for different intents from triggering an unexpected uniqueness exception; those must return a controlled conflict response instead.

`scripts/reconcile-sandbox-test-ledger.mjs` is restricted to disposable loopback CI database `lightworld_connect_ci`. It checks all simulated confirmed intents, expected journal count, missing journals, balance totals and source-event validity without exposing customer details. GitHub Actions runs it after the full HTTP smoke suite and fails the build on any discrepancy. It is not a replacement for real payment-provider reconciliation, merchant statements, reversals/refunds, tax handling or regulated finance controls.

**Production boundaries:** no Hubtel/Paystack/Flutterwave charge is made, no external provider credential is used, no commercial `orders`, `entitlements` or `payment_events` rows are created, and no eSIM or Wi-Fi service is activated. The lab cannot be enabled on a public origin. The complete production ledger, payment provider integration, independent reconciliation, immutable financial controls and third-party certification remain launch blockers.

### Synthetic payment audit immutability (migration 0017)

Synthetic callback event records are now append-only. Checkout identity, quoted
amount, currency, provider and test-only flags are immutable; a checkout may
transition from awaiting confirmation to exactly one final test result with a
reference, but its final status/reference cannot subsequently change. Deletes
are refused to avoid orphaning or silently erasing simulated audit evidence.
CI regression tests attempt and reject payment-event tampering, amount changes,
status rewrites and deletion. This applies only to the **internal simulator**;
commercial provider settlement, retention/erasure policy and refund workflows
still require separate design and legal approval.

### Full simulated reversal with an immutable compensating journal (migration 0018)

Internal test confirmations now have an independent **full synthetic reversal** workflow. Only a signed loopback POST to `/api/internal/sandbox-payments/reversal` using `PAYMENT_SANDBOX_REVERSAL_SIGNING_KEY` may reverse a *previously confirmed synthetic journal*. The 32+ character reversal key must differ from the test-confirmation signing key and must be stored externally. Calls require the original journal UUID, unique event UUID, exact amount in integer pesewas, `GHS` currency and a printable 12–240 character reason. The dedicated signature headers are `x-lwc-reversal-timestamp` and `x-lwc-reversal-signature`, over the exact raw JSON using the same five-minute timestamp protection. The endpoint remains unavailable on all non-loopback origins.

Migration `0018_sandbox_test_reversal` creates separate, append-only test reversal events and compensating entries. For a valid full reversal, it inserts exactly two equal opposite entries: `test_customer_credit` debit and `test_clearing` credit. The original confirmed payment event, confirmation status, and original ledger journal are **never modified**. Globally unique reversal event IDs are idempotent under concurrent signed replays, and a separate source-journal lock ensures at most one full test reversal per original. A repeated event ID with a different signed payload or a second different reversal request for the same journal returns a conflict. Unbalanced, incomplete or unsupported-source reversals are rejected at transaction COMMIT. Test-only reversal history and audit events remain immutable from the API.

The disposable CI reconciliation now checks both confirmation and reversal journals, signed-event/source validity, debit-credit balance, count and the exact net remaining synthetic credit. It rejects negative or asymmetric net simulated balances. This is **not an actual refund**, does not send money through Hubtel/Paystack/Flutterwave, does not change `sandbox_payment_intents.status`, and cannot create or revoke live orders, entitlements or router sessions. Partial refunds, currency exchange, disputes, real regulatory accounting and merchant reconciliation remain unimplemented launch blockers.

### Tenant-authenticated synthetic reversal history (migration 0019)

The account's saved demo-quote section now distinguishes `Test reversal recorded — no real money refunded` from `test_confirmed`. Original synthetic payment facts remain immutable: a compensating reversal does **not** change the confirmed test checkout into a commercial refund. The account GET API exposes only `testReversed` and `testReversedAt` alongside existing test-only checkout fields.

The restricted PostgreSQL reader never gains direct read access to original test journals or reversal entries. Instead `lwc_authenticated_test_reversal_time(uuid)`, a fixed-search-path `SECURITY DEFINER` function, resolves the active opaque session inside the database and returns a timestamp only if the requested demo checkout belongs to that authenticated customer. PUBLIC function execution is revoked; the dedicated reader receives an explicit narrowly scoped EXECUTE grant through provisioning. Local development without the restricted role uses an owner-scoped subquery, retaining the existing customer-id filter; production continues to require dedicated restricted reader credentials.

CI verifies owner-visible reversal state, a different customer's empty checkout history, a rejected/unreversed checkout's null marker, no direct restricted-reader SELECT on test ledger/reversal tables, and the function returning null without an authenticated session. These facts are not a real payment reversal, merchant refund, financial balance or service entitlement.

### Signed lab-only MikroTik/FreeRADIUS accounting attribute preview

`POST /api/internal/lab/radius-preview` accepts a **decoded, synthetic RADIUS Accounting-Request attribute fixture**, not a real UDP packet. The endpoint is available only with `APP_ORIGIN=http://127.0.0.1:<port>`, `NEXT_PUBLIC_DEMO_MODE=true`, `WIFI_LAB_ACCOUNTING_ENABLED=yes` and a separate 32+ character `WIFI_LAB_ACCOUNTING_SIGNING_KEY`. Like the existing internal accounting test endpoint, it requires a fresh lowercase HMAC-SHA256 signature over `timestamp + '.' + exact raw JSON body` in headers `x-lwc-lab-timestamp` and `x-lwc-lab-signature`. It caps JSON at 8 KiB and refuses public-origin requests. Do not expose or reuse this test endpoint/signature protocol on a customer network.

The decoded fixture supports `Acct-Status-Type` (`Start`, `Interim-Update`, `Stop` or their standard numeric codes 1, 3, 2), `Acct-Session-Id`, `NAS-Identifier`, `Acct-Input-Octets`, `Acct-Output-Octets`, `Acct-Input-Gigawords`, `Acct-Output-Gigawords` and optional `Acct-Session-Time`. Counter words are strict unsigned 32-bit integers. The normalizer calculates each exact cumulative 64-bit counter as `Gigawords × 2^32 + Octets`; combined input+output can exceed 64 bits and is returned as a **decimal string**, never a JavaScript floating-point number. It explicitly reports whether the values fit the current signed PostgreSQL BIGINT and JS-safe lab-counter limits, rather than quietly rounding or overflowing. For `Start`, missing counters are treated as zero, but nonzero start counters are refused by this deliberately conservative test fixture.

This preserves the original RADIUS *input*/*output* labels instead of guessing customer upload/download direction. RouterOS documents client-perspective accounting directions, which must be mapped and verified against real equipment before usage is displayed commercially.

The response sets `previewOnly=true`, `authenticatedNas=false`, `gatewayPaired=false`, `sessionAuthorized=false`, `billed=false`, `requiresTrustedNasMapping=true` and `requiresTrustedSequenceAndEventId=true`. The preview **never writes to SQL, creates a payment, maps a router, issues a RADIUS credential or activates a network session**. Real FreeRADIUS integration still requires packet authenticity checks, restricted RADIUS clients, network firewalling/VPN, session and NAS mapping, retransmission-safe event identities, signed accounting records, counters under vendor testing, quota enforcement and Disconnect/CoA procedures.

References: [MikroTik RouterOS RADIUS Manual](https://manual.mikrotik.com/docs/authentication-authorization-accounting/radius/) and [RFC 2869 RADIUS Extensions](https://datatracker.ietf.org/doc/rfc2869/).

### Offline RADIUS Accounting-Request binary verification (lab fixture only)

`src/lib/radius-packet-lab.ts` now verifies an **offline test-only RADIUS Accounting-Request buffer**, extending the previous decoded JSON preview with basic RFC 2866 packet integrity checks. The pure `inspectOfflineRadiusAccountingRequest(packet, labSecret)` function does **not** open UDP/TCP sockets, send Accounting-Responses, connect to a router, create a database event or account for billable usage. It is not exposed by any HTTP endpoint.

The function checks Code 4, the 20–4095-byte packet envelope, a declared length matching the fixture exactly, its 16-byte Request Authenticator against RFC 2866's **legacy MD5** calculation over `Code | Identifier | Length | sixteen zero octets | attributes | lab-only shared secret`, then parses only the explicitly allowlisted binary TLVs: NAS-Identifier (32), Acct-Status-Type (40), Acct-Input-Octets (42), Acct-Output-Octets (43), Acct-Session-Id (44), Acct-Session-Time (46), Acct-Input-Gigawords (52) and Acct-Output-Gigawords (53). It rejects truncated, unsupported, repeated or incorrectly sized attributes; trusted NAS identity, packet replay protection and customer authorization are **not inferred** from an authenticator match. Byte counters are then passed to the same exact BigInt normalizer used by the JSON lab preview.

The unit suite contains an independently precomputed fixed binary/MAC test vector and tests valid gigaword fields, tampering, wrong shared secrets, untrusted attributes, duplicate TLVs, malformed lengths, unacceptable accounting codes and the unreplay-protected nature of the legacy protocol. Test fixture secrets are synthetic and must never be copied to any deployed router.

**Important:** The MD5-based Request Authenticator is a legacy **protocol compatibility check**, not modern cryptographic assurance. A production lab/rollout still requires an authenticated and isolated NAS connection, a dedicated FreeRADIUS or supported managed-RADIUS deployment, device allowlists, encrypted transport such as RADIUS over TLS/RADIUS/1.1 when supported, rigorous replay and retransmission handling, authenticated session mapping, accounting reconciliation and tested Disconnect/CoA. Real RouterOS may send vendor, NAS-IP-Address or other optional attributes; this deliberately strict offline subset is not a complete RouterOS interoperability parser. No customer network is enabled.

Standards: [RFC 2866](https://www.rfc-editor.org/rfc/rfc2866.html) (legacy RADIUS Accounting), [RFC 2869](https://datatracker.ietf.org/doc/html/rfc2869) (Gigawords), [RFC 9765](https://www.rfc-editor.org/rfc/rfc9765.html) (RADIUS/1.1 and MD5 removal) and [MikroTik RouterOS RADIUS manual](https://help.mikrotik.com/docs/spaces/ROS/pages/328097/RADIUS).

**Accounting precision boundary:** Offline RADIUS preview marks a fixture as compatible with JavaScript-number-based lab counters only when **both directional totals and their combined total** are at most `Number.MAX_SAFE_INTEGER`. Values beyond that boundary remain available as exact decimal strings for diagnostics but must not be imported into number-based lab usage ledgers. This is not a production billing or router authorization path.

### Pilot gateway field observations and readiness checklist (migration 0020)

Authorized platform or partner administrators can now record **self-reported installation findings** for each proposed MikroTik gateway through the Operations Console. Supported check types: physical installation, power/backup, guest-network isolation, RADIUS laboratory connectivity and traffic-counter laboratory test. Each finding is explicitly `not_tested`, `reported_pass` or `reported_fail`, with a mandatory single-line 15–600 character note and immutable version history.

These are **not independently verified laboratory certifications**. The API at `POST /api/console/organizations/:id/sites/:siteId/gateways/:gatewayId/field-checks` requires a recently authenticated, email-verified, MFA-enabled platform/partner administrator, same-origin request and currently active organization-manager authority verified again under PostgreSQL locks. Gateway, site and partner IDs must match; suspended sites or organizations are not editable. An `expectedVersion` field protects against conflicting edits and identical retries return the existing observation without a new event. The service stores only non-secret observations and writes a separate audit event per real change.

The new `gateway_field_check_events` table is append-only and supports SELECT-only row-level security through an assigned partner's site/gateway inventory. The CI tenant reader role receives no UPDATE/INSERT/DELETE grant. The console displays each gateway's latest observations and clearly labels every result as self-reported; it does not mark proposed gateways ready for actual network operation.

**Safety:** No router credential, shared secret, NAS authorization, RADIUS configuration, device installation proof, live access, quota enforcement, telecom subscription or customer entitlement is generated. Do not paste passwords, tokens or secrets into field notes. Independent on-site inspection and equipment-backed RADIUS and guest-isolation verification are still required before any live pilot.

### Platform gateway checklist review (migration 0021; documentation only)

The Operations Console now separates **partner/installer self-reported gateway field observations** from the platform's versioned review of those reports. `POST /api/console/organizations/:id/sites/:siteId/gateways/:gatewayId/checklist-review` is restricted to recently authenticated, MFA-verified **platform administrators**, validates same-origin requests and writes an append-only `gateway_checklist_review_events` entry. It accepts only `{decision:"accepted"|"rejected",expectedVersion:number,note:string}`. The note must contain 20–500 printable characters without hidden controls or credential-like assignments. All decisions require the site to have platform-approved **documentation**, a non-suspended organization and a proposed gateway belonging to that site.

To **accept**, the latest version of all five self-reported checks must be `reported_pass`. The reviewer must be a **different person from every latest reporting actor**, preventing a platform administrator from approving their own field reports. Rejection can be recorded while checks are missing or failing. Each review fingerprints the exact latest field-check versions/statuses and stores the site documentation review version. The write transaction locks organization, site and gateway, rechecks the current platform role, enforces optimistic review versioning and audits the decision. Duplicate identical submissions are harmless.

The organization site GET response and gateway card now expose the latest checklist review with a `current` indicator. **Any newer field observation, site approval/version change or organization suspension invalidates a previous acceptance immediately** without rewriting the historical decision. Tenant readers can SELECT their own organization's review metadata through PostgreSQL RLS but have no DML privileges. The console clearly distinguishes a current documentation review from actual hardware attestation.

**Absolutely no activation:** `documentationOnly=true`, `gatewayPaired=false`, `hardwareVerified=false`, `networkActivated=false`, `credentialsIssued=false`. An accepted checklist does not generate a certificate, router shared secret, access pass, FreeRADIUS registration, Wi-Fi session or entitlement; real on-site independent device validation and secure pairing remain launch blockers.

### Proposed MikroTik hardware-label inventory (migration 0022)

The Operations Console now accepts **self-reported physical device identification** for a proposed MikroTik gateway: model, RouterBOARD serial number and one globally assigned unicast physical Ethernet MAC address. `POST /api/console/organizations/:id/sites/:siteId/gateways/:gatewayId/hardware` is available only to a recently authenticated MFA-backed platform or partner administrator managing the exact non-suspended organization/site and proposed gateway. The request is same-origin checked and versioned. Input includes the observation source (`device_label` or `routerboard_screen`) and a credential-free, single-line inspection note.

The model, uppercase normalized serial and uppercase colon-separated MAC are stored in `gateway_hardware_inventory`. The database has **global unique constraints** on serial number and MAC to prevent two currently proposed gateways from claiming the same device, even across different organizations. Each correction advances the version and appends an immutable `gateway_hardware_inventory_events` record containing the actor, original claim source and note; retries with unchanged model/serial/MAC are idempotent. Both tables are tenant-scoped for SELECT under RLS; the dedicated partner reader can view but cannot edit them. Partner viewers cannot submit claims. Incorrect versions, cross-organization paths, invalid/multicast/locally-administered MACs and credential-like notes are rejected.

These are **unverified inventory claims** and not hardware ownership proof, authenticated RADIUS NAS identity, device certificate or pairing. The API and UI explicitly set `reportedOnly=true`, `identityVerified=false`, `gatewayPaired=false`, `credentialsIssued=false`, `networkActivated=false`. The existing gateway status remains **proposed**. Correct hardware inventory is a prerequisite for a future independent attestation and real FreeRADIUS device connection, not evidence that either has occurred.

MikroTik reference: [RouterBOARD hardware and serial info](https://help.mikrotik.com/docs/spaces/ROS/pages/40992878/RouterBOARD) / `/system/routerboard/print`.

### Controlled Ed25519 software-key possession lab (migration 0023)

A **non-operational, browser-assisted laboratory key challenge** now allows an MFA-verified platform administrator to issue a five-minute, one-time Ed25519 proof request for a proposed gateway. This proves only that a *separate offline software key* signs a message: it **cannot establish that any MikroTik owns the key**, even when the gateway's self-reported model, serial and MAC are present.

Two admin-only endpoints, `POST /api/console/organizations/:id/sites/:siteId/gateways/:gatewayId/lab-key-challenge` and `.../lab-key-proof`, require the same-origin CSRF check, fresh MFA-backed console session, active database role, approved site documentation, current accepted five-item checklist and a registered *claimed* hardware record. The challenge issuer **must** be a currently active platform administrator; the signing response must be provided by a **different** authorized organization administrator. The server accepts only an Ed25519 **PUBLIC** key encoded in canonical base64 SPKI DER and a 64-byte Ed25519 signature; private keys are never requested or uploaded.

The challenge binds the organization, site, gateway, hardware record version, checklist review version, site-review version, registered public-key SHA-256 fingerprint and cryptographically random 256-bit nonce into an exact signed message. Only a SHA-256 of the one-time message is stored; the plaintext challenge is shown once to the issuer and is never logged. The challenge expires in five minutes, permits up to five failed signature attempts, restricts issuance to ten challenges per gateway per 24 hours, and is consumed atomically on success. Signature mismatches count toward the attempt limit and return 401; repeated valid signatures return a conflict. A changed hardware record, checklist or site approval invalidates outstanding challenges and the *current* status of any previous lab software-key proof.

The database retains an immutable `gateway_lab_key_proof_events` record with key/signature hashes and source versions (never private keys), plus a mutable expiring challenge row. Partner reader roles receive RLS-scoped SELECT on the proof events **only**, not the challenge table. The Operations Console displays `labKeyProof.current` and explicitly identifies the proof as **software-key only, not physical device ownership**. No trust credentials, FreeRADIUS clients, equipment certificates, payment events, Wi-Fi sessions or entitlements are created.

**Optional standalone offline fixture tool:** On a trusted *test computer*, use `node scripts/lab-ed25519-fixture.mjs new /private/path/lwc-test-key.pem` to generate a throwaway Ed25519 private key outside the repository with mode 0600. Paste only the returned `publicKeySpkiBase64` into the platform issuer form. After the challenge is issued, transfer its exact text securely to a different authorized admin. That operator saves the exact challenge text to a local text file and runs `node scripts/lab-ed25519-fixture.mjs sign /private/path/lwc-test-key.pem < /private/path/challenge.txt`. Paste the returned `signatureBase64` and challenge ID/text into the response form. **Never use this key for actual router authentication, never check it into Git, and never treat this demonstration as a MikroTik device signature.** Delete throwaway keys when finished.

**Still needed for real pairing:** a demonstrably provisioned/registered device identity and verifiable private-key storage/attestation on *actual hardware*, a trusted transport to a controlled lab RADIUS service, physical ownership verification, certificate issue/rotation/revocation, genuine Accounting-Request/response interoperability, disconnect/CoA, and independent hardware QA. A software-key signature alone is neither authenticated NAS transport nor a network service authorization.

### RFC 5176 Disconnect lab fixture — offline, NO real network action

The new pure `src/lib/radius-disconnect-lab.ts` module prepares a constrained **offline** legacy RADIUS Disconnect-Request (Code 40) with only test-only identity attributes: `User-Name=lab-...`, `NAS-IP-Address` in RFC 5737 reserved TEST-NET IPv4 ranges, `NAS-Identifier=lab-...`, `Acct-Session-Id=lab-...`, `Event-Timestamp` and `Message-Authenticator`. It uses the exact RFC 5176 compatibility algorithm: HMAC-MD5 over a temporary zeroed Request Authenticator and zeroed Message-Authenticator, followed by the MD5 Request Authenticator calculated using the populated attributes and a synthetic 16–128-byte lab secret. **These legacy hashes are protocol compatibility requirements, not modern security or proof of trusted network transport.**

`inspectOfflineRadiusDisconnectResponse(request,response,testSecret)` then checks a bounded complete binary response, the matching Identifier, the authentic original request, exactly one correctly sized Message-Authenticator, its HMAC-MD5 against the **request's** authenticator, and the MD5 Response Authenticator, with constant-time comparisons. The deliberately restricted response format accepts a synthetic Disconnect-ACK (Code 41) without Error-Cause or a synthetic Disconnect-NAK (Code 42) containing one valid Error-Cause (400–599). Unknown, repeated, malformed or unsigned attributes are rejected; the code does **not** implement vendor extensions or a general FreeRADIUS/RADIUS client. An ACK from an offline packet does not prove the session was ever present or terminated.

The response always has `labOnly=true`, `sourceVerified=false`, `actualDisconnectConfirmed=false`, `networkTrafficSent=false` and `customerAccessChanged=false`. There is **no UDP/TCP socket, RADIUS send, API request, database mutation, session revoke, account refund, customer notification or entitlement change**. No real NAS address, actual username, live shared secret or operational router connection is accepted. This module is not imported into any public API or background task.

Run `node scripts/run-radius-disconnect-fixture.mjs` to inspect the included RFC 5176 deterministic offline ACK and NAK examples. The unit suite checks independently calculated Python hashlib/hmac fixed packet vectors, authenticator tampering, wrong shared secrets, response Identifier mismatch, invalid frames, and refusal of real-world IP ranges or non-lab subscriber identifiers. These tests are development acceptance checks, **not a live MikroTik validation**.

**Hardware-stage prerequisites still blocking actual quota disconnect:** a physically deployed/approved MikroTik, independently authenticated NAS identity, protected FreeRADIUS-to-router transport, configured RouterOS `/radius incoming` listener with a firewall-restricted port matching the chosen policy, authorized session mapping, replay/duplicate handling, actual packet capture, NAK and timeout retry behavior, confirmation by subsequent real accounting, and independent outage/recovery tests. Port 3799 is the RFC 5176 convention but RouterOS documentation and actual configuration may differ; never open or configure a port from this offline fixture alone.

References: [RFC 5176](https://datatracker.ietf.org/doc/html/rfc5176), [MikroTik RouterOS RADIUS manual](https://manual.mikrotik.com/docs/authentication-authorization-accounting/radius/).

### Offline quota-to-Disconnect rehearsal (no live network action)

`src/lib/radius-quota-rehearsal.ts` now connects the existing **offline RADIUS accounting trace inspector** to the existing **offline RFC 5176 Disconnect ACK/NAK fixture verifier**, without creating any on-wire RADIUS traffic or changing a subscriber. It is a pure standalone development diagnostic, never imported into a deployed API route.

The rehearsed input requires a bounded array of synthetic accounting packet Buffers, an isolated **test-only** accounting secret, a positive safe-integer quota as an exact decimal string, and a Disconnect fixture with `lab-...` synthetic NAS/session/user identifiers and one of the RFC 5737 TEST-NET documentation IPv4 addresses. It validates that all accounting packets belong to the same unverified synthetic session, checks exact cumulative usage against the requested cap and rejects forged packet authenticators or impossible/unsafe quota values.

Outcomes are explicitly distinct:

- `quota_remaining`: the observed cumulative test usage remains below the cap; no Disconnect proposal is produced
- `session_already_stopped`: accounting already shows a Stop; do not infer an active session, including if an earlier Interim-Update is retransmitted later
- `review_accounting_evidence`: a missing Start, anomalous/reordered event, regressed counter, unsupported large count, or inconsistent NAS/session requires investigation; no Disconnect is proposed
- `quota_reached_response_missing`: threshold crossed, but no simulated response exists; outcome remains unconfirmed, with an offline request SHA-256 only
- `quota_reached_synthetic_ack`: a known-answer lab ACK validates against the exact generated request, **not** a physical disconnect
- `quota_reached_synthetic_nak`: an authentic lab NAK was observed, with its synthetic Error-Cause; **not** an operational failure or subscriber change

All results have `productionSafe=false`, `trustedNas=false`, `sessionAuthorized=false`, `quotaEnforced=false`, `actualDisconnectConfirmed=false`, `customerAccessChanged=false`, `networkTrafficSent=false` and `billed=false`. Identical interim reports and capture-order duplicates are **only possible retransmissions**, not authenticated replay identities; the rehearsal uses the most recent non-duplicate accepted accounting observation instead of a late retransmission after Stop.

To inspect all five sample outcomes, run `node scripts/run-offline-quota-rehearsal.mjs`. This demonstration uses only public, synthetic constants; it never opens UDP/TCP sockets, calls a live gateway, writes SQL, or touches the customer payments/entitlement system.

**Real quota enforcement remains blocked** on a deployed/tested MikroTik + FreeRADIUS setup with independent registered NAS identity, trusted transport, authoritative customer-session and quota binding, server-side deduplication, actual CoA/Disconnect ACK/NAK/timeout handling, and post-disconnect accounting confirmation. A checksum-valid lab ACK or self-reported serial is not evidence of real device termination.

- `/api/console/provisioning-diagnostics/[outboxId]/reviews` — administrator-only, same-origin, recent-login, structured sandbox triage actions (investigating/escalated/on hold) with append-only versioned audit evidence. **Never retries, activates, bills or contacts suppliers.**

- `/api/account/orders` — authenticated, uncached, read-only history of existing order records and ordered plan names. Uses a separate least-privileged PostgreSQL reader with session-bound RLS and column grants (no payment references, provider secrets, idempotency keys or activation codes). Recorded `paid`/`fulfilled` states are NOT independently verified payment or activation evidence in this development build.

- `/api/account/orders/[orderId]` — customer-owned, read-only order detail and four-step progress timeline. All reads happen through the same authenticated RLS tenant-reader transaction; no merchant reference, provider response, installation code or device credential is accessible. Database payment, fulfilment and entitlement statuses remain explicitly unverified.

### GitHub releases and one-directory VPS policy

Lightworld Connect versions and development-only runtime archives are retained
in GitHub Releases, not duplicated on the VPS. The only approved local project
directory is `/home/lightworld/webapps/lightworld-connect`. Candidate tags
(`v0.1.0-rc.N`) run all checks and publish **prerelease-only** demo bundles
after both CI jobs pass; no live deployment, charging or provisioning occurs.
See [GitHub releases and single-path cleanup](docs/GITHUB_RELEASES_SINGLE_PATH.md).

### Scalable customer order history

The signed-in account lists 20 local order records at a time and can load
older records using the session-bound `nextCursor` from
`GET /api/account/orders?cursor=...`. The cursor is not a payment token and
never authorizes access or updates. Exact PostgreSQL microsecond keyset
ordering prevents missing records with identical visible timestamps. SQL
uses the restricted tenant RLS reader; accounts and revoked sessions cannot
read each other's pages. Migration `0031` adds the composite read index.
Local payment/fulfilment statuses are not independent merchant or supplier
confirmation.

### Public read-only development preview

Lightworld Connect is available at https://lightworldconnect.lightworldtech.com
as a **read-only development preview**. Only the synthetic homepage,
health check and catalogue are currently exposed. No account APIs,
checkout, real payments, eSIM provisioning or hotspot authorization are
publicly enabled. See [Public pilot deployment and safety gates](docs/PUBLIC_PILOT_DEPLOYMENT_2026-11-24.md).

**VPS domain management:** `lightworldconnect.lightworldtech.com` is
registered under Webuzo → Domains → Manage Domains for the `lightworld`
account. Its document root is the canonical `webapps/lightworld-connect`
directory. Webuzo's generated Nginx virtual host uses a persistent
per-domain Next.js proxy configuration, with Let's Encrypt SSL synchronized
at renewal. No parallel manual Nginx virtual host or duplicate app directory
is required.

### Isolated pilot authentication and PostgreSQL foundation (25 November 2026)

The public demo remains read-only. A separate localhost-only PostgreSQL 18
pilot database now has all 31 migrations, three distinct non-superuser logins,
tenant RLS and verified restricted grants. Nine private authentication flow
checks and nine separate database-role tests passed. A bounded daily local
backup and a verified temporary-database restore drill are in place; **offsite
backups, verified email delivery, independent security review and public
login activation are not complete**. See the [isolated pilot operations and
security runbook](docs/ISOLATED_PILOT_POSTGRES_2026-11-25.md).

### Installable mobile web development preview

The public storefront includes an **Install web preview** action, Android
Chrome/iOS Safari home-screen instructions, a standalone web app manifest,
launcher icons, safe-area handling and a non-personal offline screen. Its
service worker never caches API, account, order or payment responses; live
payments, carrier eSIM, Wi-Fi provisioning and account APIs remain disabled.
This is a browser-installed PWA, **not an APK or native iOS app**. See
[mobile installation and verification](docs/INSTALLABLE_WEB_PREVIEW_2026-11-25.md).

### Browser-only guest checkout demonstrations

The public development preview now completes a **temporary, browser-only**
checkout walkthrough for sample eSIM/Wi-Fi plans without sending payment,
account, order or provisioning requests. Interactive receipt summaries use
₵ values and clear zero-payment/zero-activation disclaimers; protected API
routes stay blocked. See [guest checkout UAT](docs/BROWSER_ONLY_CHECKOUT_UAT_2026-11-25.md).

### SMTP and offsite pilot recovery gates

SMTP configuration now rejects invalid sender/origin, missing credentials
and insecure external transport settings. Isolated CI Mailpit remains
available on loopback only. Encrypted remote PostgreSQL backup tooling
supports an independent restic repository, SHA-256 verification of
remote-restored archive bytes and bounded verification freshness; it
fails closed until external credentials and off-VPS recovery password
custody are configured. The offsite timer is **disabled by default**.
Account access and live telecom/payment functionality remain disabled.
See [SMTP and offsite recovery runbook](docs/SMTP_OFFSITE_RECOVERY_GATES_2026-11-25.md).

### Automated desktop and Android-sized browser UAT

GitHub now runs real Chromium browser tests for sample plan filters,
fully browser-only ₵ checkout, captive portal, the restricted account
page, the installable PWA's offline fallback, keyboard focus and
mobile horizontal overflow. These checks gate development-only releases
alongside unit/build and PostgreSQL integration tests. No Chromium
installation or extra deployment directory is needed on the VPS.
See [browser UAT runbook](docs/CHROMIUM_BROWSER_E2E_2026-11-25.md).
