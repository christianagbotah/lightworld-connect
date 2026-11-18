# Lightworld Connect

A standalone, Ghana-first **hybrid eSIM + cloud-managed Wi-Fi** platform for Lightworld Technologies Ltd.

**Status:** Private development prototype. The dashboard, storefront, mock order flow and APIs are demonstrations only. No live telecom provisioning, RADIUS gateway, payment capture, regulatory authorization, or production deployment is connected.

## Local development

```bash
npm install
npm run dev
npm run typecheck
npm test
```

Open `http://localhost:3000`.

## Surfaces

- `/` — customer storefront, eSIM plans, hotspot selection and simulated checkout.
- `/portal` — captive-portal demonstration for users without SIM/eSIM.
- `/admin` — demo network operations centre for locations, orders and provider status.
- `/api/catalog`, `/api/hotspots`, `/api/health` — read-only demo endpoints.
- `/api/demo/orders` — validation-only order simulation. **No customer charges or provisioning.**
- `db/schema.sql` — proposed PostgreSQL production data model.
- `docs/ARCHITECTURE.md`, `docs/ROADMAP.md`, `docs/SECURITY.md` — implementation guidance and security gates.

## Product architecture

One customer identity and payment experience, **two independent entitlements**: Wi-Fi traffic is carried by partner broadband/gateways; eSIM traffic is carried by licensed carrier/wholesale providers. The cloud is the control plane, **not** the customer data-traffic path.

## Safety gates

- Do not advertise real bundles or accept real payments until wholesale contracts, coverage, price and regulatory terms are verified.
- Never simulate a successful real purchase, payment or activation.
- Production requires server-side auth, provider-backed inventory, persistent DB transactions, verified payment webhooks, outbox/idempotency, RADIUS over VPN, guest-network isolation, audit trails, and live endpoint monitoring.
- Do not deploy the prototype publicly on the existing multi-tenant PHP VPS. Use dedicated isolated infrastructure.

Copyright (c) 2026 Lightworld Technologies Ltd.
