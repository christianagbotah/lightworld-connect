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
