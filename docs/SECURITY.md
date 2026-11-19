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
- No administrator privileges, email verification, purchases or network entitlement can be obtained by creating a customer account.
- Change of password, user enumeration resistance on registration, account recovery, IP/device throttles, session-device listing, MFA, retention sweeps and penetration tests are outstanding production gates.

### Automated verification
- CI validates PostgreSQL migration execution, rollback isolation, Next.js production compilation, and an HTTP registration/profile/logout/login sequence against a loopback-only local server.
- The HTTP suite verifies that cross-origin registration, missing-Origin profile updates, unauthenticated reads, stale revoked sessions and incorrect passwords fail. It checks that cookies are HttpOnly and SameSite=Lax, and that login yields a new token.
- `SMOKE_BASE_URL` is restricted to `127.0.0.1`/`localhost`; no CI tests initiate real payments or provision telecom networks.
