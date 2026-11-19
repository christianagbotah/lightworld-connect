# Lightworld Connect

A standalone, Ghana-first **hybrid eSIM + cloud-managed Wi-Fi** platform for Lightworld Technologies Ltd.

**Status:** Private development prototype. The storefront, captive portal, mock checkout and network dashboards are demonstrations. PostgreSQL-backed customer accounts, email verification/recovery and saved demonstration quotes are implemented for isolated development only. No live telecom provisioning, RADIUS gateway, payment capture, regulatory authorization, or production deployment is connected.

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
- `/admin` — demo network operations centre for locations, orders and provider status.
- `/api/catalog`, `/api/hotspots`, `/api/health` — read-only demo endpoints.
- `/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/email/*`, `/api/auth/password/*`, `/api/account` — DB-backed customer identity and recovery endpoints, fail closed without DATABASE_URL.
- `/api/account/quotes` — authenticated, idempotent **demo quote** save/history with server-side price snapshots. Requires NEXT_PUBLIC_DEMO_MODE=true, never charges or provisions.
- `/api/demo/orders` — validation-only order simulation. **No customer charges or provisioning.**
- `db/schema.sql`, `db/migrations/` and `db/migrate.mjs` — explicit, transaction-safe PostgreSQL migrations.
- `docs/ARCHITECTURE.md`, `docs/ROADMAP.md`, `docs/SECURITY.md` — implementation guidance and security gates.

## Product architecture

One customer identity and payment experience, **two independent entitlements**: Wi-Fi traffic is carried by partner broadband/gateways; eSIM traffic is carried by licensed carrier/wholesale providers. The cloud is the control plane, **not** the customer data-traffic path.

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
