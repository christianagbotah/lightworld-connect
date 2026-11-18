# Lightworld Connect roadmap

## 0. Repository and mock app
- [x] Independent private GitHub repository.
- [x] Customer storefront and plan filters.
- [x] Simulated checkout using a server-validated demo endpoint.
- [x] Captive portal UX demo.
- [x] Operations portal with explicit placeholder data.
- [x] Provider adapter interfaces.
- [x] Initial PostgreSQL schema.
- [ ] Automated CI and browser regression tests.

## 1. Real platform foundation
- [ ] Identity, authorization, RBAC and customer sessions.
- [ ] Database migrations, transactions, audit and idempotency.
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
