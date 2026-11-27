# Ghana-first connectivity expansion

Owner-approved direction: community broadband, rural satellite/fibre backhaul,
public Wi-Fi, transit, wholesale eSIM and local installation/voucher partners.
The platform must support countries and local currencies independently; Ghana
is the first market, with cedi pricing. Voice is a separate licensed workstream.

## Delivery sequence

1. Survey a candidate underserved community with its local authority and a
   willing site host. Record signal conditions, demand, terrain, power and
   available wholesale backhaul. Obtain written ISP redistribution permission
   and confirm applicable NCA authorization before public sales.
2. Build an isolated bench pilot: gateway, managed access point, separate guest
   network, RADIUS over trusted transport, session-bound entitlement, replay-safe
   accounting, rate and quota enforcement and observed disconnect tests.
3. Install a permitted community pilot with measured RF coverage, electrical
   safety, weatherproof equipment, power reserve and local maintenance.
4. Add prepaid voucher and agent redemption (single-use codes, immutable ledger,
   fraud controls), verified payments and auditable partner settlements.
5. Expand to sites, markets, schools, events and transit only after measured
   acceptance. Mobile transit needs a service and equipment explicitly approved
   for in-motion operation. No claim of universal coverage.
6. Add contracted eSIM inventory and regulated voice separately. Wi-Fi cannot
   guarantee normal cellular calls, SMS, USSD or emergency service.

## Product workstreams

- Site survey and demand planning; backhaul and power feasibility; country,
  district, coordinates, site host, capacity, equipment, installation evidence.
- Partner-scoped network inventory and commissioning; registered NAS identity,
  secure transport, separate guest traffic, health and outage monitoring.
- Unified customer account, transferable Wi-Fi package policy, vouchers,
  merchant verification, auditable usage, revenue sharing and dispute handling.
- Native mobile apps; captive portal that works without cellular service;
  customer support, local agents and offline voucher options.
- Provider contracts, operational security, independent recovery, regulatory
  approvals and physical acceptance remain separate launch gates.

The public network planner is a non-binding engineering estimate only. Its
assumptions must be replaced with measured throughput and site survey results.
It does not identify actual coverage, choose equipment, create a site, or grant
network access. No residential ISP resale or public installation is authorized
by this document.

## Power feasibility

The network planner also estimates continuous loads, daily energy, nominal battery Wh/Ah for a chosen backup duration, and daily-energy solar array watts under explicit efficiency and sun-hour assumptions. This is not a certified electrical design: seasonal weather, surge, recharge after outages, grounding, wiring, protection and battery chemistry require field engineering.

## Proposed site feasibility records

Migration 0032 extends the existing partner-scoped pilot registration with site classification, proposed backhaul and power technology, and estimated peak users. Existing sites remain unspecified, unknown or unassessed. The initial proposal and audit event are written together; only the existing authorized console administrators can propose sites. These are not measured survey results or contractual approvals, and no service is activated. A future reviewed survey and commissioning workflow must verify and revise the proposal.

Migration 0033 adds append-only, versioned site survey observations for host permission, backhaul, power, RF coverage, installation safety and community demand. Organization administrators submit findings and viewers read their own organization via existing session-bound RLS. All findings remain self-reported; no change to service activation gates.
