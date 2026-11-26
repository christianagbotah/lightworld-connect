# Lightworld Connect — execution backlog
Updated: 2026-11-26 UTC. Owner: Lightworld Technologies Ltd.
Canonical working branch: `feat/identity-postgres-foundation` until reviewed integration PR #1 merges to `main`. This file is the execution source of truth; ROADMAP.md and detailed design/acceptance docs supplement it. No production status is inferred from a demo or synthetic test.

## Execution protocol
- P0 = security, integrity, availability or release gate; P1 = pilot vertical slice; P2 = scale/product polish. [x] means only the specifically named task has verified evidence; [ ] = outstanding; BLOCKED = external dependency, not permission to bypass.
- Each session: read this checkpoint, inspect current remote HEAD/open PRs/CI/releases and deployed artifact, choose highest-priority unblocked task, implement with scoped branch/PR, add migration/API/UI/tests/docs as needed, verify on GitHub, merge only compatible verified work, build/release on Actions, verify checksum/runtime on staging, update checkpoint and continue. Do not wait for repeated prompts inside the active session; do not create hourly substitutes.
- Definition of done per module: acceptance criteria, authorization/tenant isolation, database migration/rollback safety, unit/integration/browser/device tests as applicable, accessible responsive UX, logs/metrics with PII redaction, reviewable commit/PR + green CI, versioned artifact + digest, applicable deployment smoke and documentation. External acceptance must be recorded separately. No fabricated completion.
- GitHub first: code, builds, tests, Android/iOS packages, versioned releases and evidence in GitHub; no build worktrees/dependency installs on VPS. One public runtime entry path `/home/lightworld/webapps/lightworld-connect`; maintain verified bounded rollback only until recovery proven. Secrets/production data/backup keys never in Git. No destructive action on other projects.
- Keep real payments, network authorization, public registration and eSIM activation fail-closed until explicit evidence gates pass. No provider contracts, fees or physical installs without authorization. Demo data must be labeled.

## Persistent checkpoint
- 2026-11-26: verified private repository; main `bd070673ef15727cc9aed9926db614dacd34b434`, integration pre-merge `de8e449a98e1e64c71850fe4c7e126f73c2d7baf`.
- [x] E00.1 Audit remote branches, PRs, workflow results, release inventory and read-only VPS state. PR #1 draft; historical PRs #3–11 integrated. VPS checkout clean but older `3e4c296`; do not git-pull/build in runtime path. Public HTTP 200; /api/health mode development-demo, all real providers not_connected. Local pilot backup and retention service last result success, not proof of independent restore. Disk 90%, 34G free, one matching webapps entry. Historical failed not-found private smoke unit requires investigation.
- [x] E00.2 Review PR #13 (voucher pure policy + six tests; no issuance/sale) and merge into integration: `169f7279bfa62bd2a6ea2b00a7fe9aef1ea95a4a`. Head CI [45726359436](https://github.com/christianagbotah/lightworld-connect/actions/runs/45726359436) quality, PostgreSQL/auth integration, browser E2E success; release job skipped intentionally. Previous integration checks [45726278688](https://github.com/christianagbotah/lightworld-connect/actions/runs/45726278688), [45726278444](https://github.com/christianagbotah/lightworld-connect/actions/runs/45726278444), [45726278493](https://github.com/christianagbotah/lightworld-connect/actions/runs/45726278493), [45726278576](https://github.com/christianagbotah/lightworld-connect/actions/runs/45726278576), [45726278421](https://github.com/christianagbotah/lightworld-connect/actions/runs/45726278421) passed on prior HEAD, not current.
- [ ] E00.3 IN PROGRESS: PR #1 draft remains deliberate (commercial gates, 282 changed files); current merge commit `169f727` foundation CI 45793241456, recovery 45793241512, rollback 45793241461 and RADIUS 45793241475 passed; Android still running at last inspection. Backlog commit `fd262db` recovery 45793400910 and rollback 45793400810 passed; other jobs still running. All five workflows on `169f727` and `a8034d4` now succeeded (a8034d4 foundation 45793594939, Android 45793594894, RADIUS 45793594932, recovery 45793594960, rollback 45793594920). Full diff review and default-branch protection not yet verified. Never merge main solely to clear draft.
- Runtime manifest verified read-only: active source `7a8ba32f5f8b832072003de9cc0f1daa1c5f3b66` (rc.5 development-demo-only), all activation/capture/dispatch flags false. Latest published rc.7 source `479375941b1aadfee36e8ee44f255fc8be2d911c` has tar.gz, manifest and SHA256 assets. Do not switch until current artifact gates pass. Historical private smoke service is not-found/failed, exit 143, journal empty; no active-service failure established. Retention CLI requires audit/prestage, not status; no cleanup performed.
- [x] V01.2 development UI implementation and CI verification: PR #14, head `851bbcab9d9ee9f6ac9a9c31926896bb297e605a` corrected TS7053 from initial failed CI. [45795324205](https://github.com/christianagbotah/lightworld-connect/actions/runs/45795324205) quality, PostgreSQL/auth integration, desktop/mobile Chromium E2E passed. Merged `513f1bb6658820b31c17c8e467c6f9542d2d9c1b`. Public deployment remains unverified.
- V01.3 IN PROGRESS: schema slice [PR #15](https://github.com/christianagbotah/lightworld-connect/pull/15) head `68f22248f75329bbb0dc95d7a3a1251a6cb6af2b`; [45795457554](https://github.com/christianagbotah/lightworld-connect/actions/runs/45795457554) quality, PostgreSQL/auth integration and Chromium E2E passed; merged `40eea2e373d36b4f79ee73ba32cfe64980fbb3d6`. No live migration, grants, API, agent records or issuance. NEXT V01.3: controlled session-bound read/write service, authorized console, agent lifecycle, audit/idempotency and regression.
- E00.5 IN PROGRESS: packaging hardening [PR #16](https://github.com/christianagbotah/lightworld-connect/pull/16) passed foundation 45795628940 and recovery 45795629070, merged `4bdc02a49e96c5351198551dcca68031dd0084e9`. Combined integration foundation 45795903514, Android 45795903377, RADIUS 45795903368, recovery 45795903381 and rollback 45795903372 all passed. Remaining SBOM, dependency scans, release provenance and controlled deployment gates.
- V01.3 creation slice [PR #17](https://github.com/christianagbotah/lightworld-connect/pull/17), head `c82e68b2b73b4ec5a568579fe92db1acfcec7239`, migration 0035, restricted session-bound create procedure, independent execute-only CI login, disabled-by-default API, atomic audit, replay/conflict and concurrent HTTP tests. [45796145882](https://github.com/christianagbotah/lightworld-connect/actions/runs/45796145882) quality, PostgreSQL/auth integration and browser E2E passed; merged `6a7e451cc67b709e92bc4aab877ec6ae655f487c`. Combined recovery and rollback passed; other workflows pending at inspection. No public runtime enablement or live migration.
- V01.3 history/console slice [PR #18](https://github.com/christianagbotah/lightworld-connect/pull/18) head `6e9f0e2d090d2bc32eb94c1e951df35e6502b94a`: migration 0036, restricted history, viewer/admin console, same-mounted-session retry. [45797535657](https://github.com/christianagbotah/lightworld-connect/actions/runs/45797535657) all three required jobs passed (real isolated SQL/HTTP, browser fixtures, quality). Merged `57214c517cd3c1ebfbcf1207be4c388419fbed4c`. No deployment.
- V01.3 agent registry [PR #19](https://github.com/christianagbotah/lightworld-connect/pull/19), latest head `f7bf960955d1c0544ada481247642abd3d98dfe5`: migration 0037, immutable tenant registry/events, recent MFA, versioned lifecycle, audit/replay, restricted API and console, SQL/HTTP/browser fixtures. Added direct isolated PostgreSQL role-denial, unauthorized helper execution, tenant scope, replay, stale state, version overflow, immutable events and revocation tests. Previous head `041b8f7` CI 45801506449 failed before steps; rerun also failed before recorded steps. Latest head CI 45815379035 also failed before recorded job steps. Do not merge until verified. No agent login, sale, payout or network access.
- V01.4 approval/issuance policy [PR #20](https://github.com/christianagbotah/lightworld-connect/pull/20), head `8ac1cb425a4eb4acce50cdaa71032dc2ca83fec1`: independent pure maker-checker policy, seven tests, detailed digest-only issuance, delivery, stock, revocation and redemption acceptance design. Local isolated Node 22.16.0: 7/7 tests passed, strict standalone TypeScript 5.8.3 no errors. Exact source/test Git blobs verified locally `7c82ce2a8a3d55f4c3891b51a76c72b8e5e9d555` and `2de8ef237f29358f144a1b58985e14ac7010cb94`. GitHub CI 45815282476 failed with null steps/log URLs; full suite not verified. No actual approval persistence, API, generation, issuance or network rights; persistent review implementation tracked separately in stacked PR #21.
- V01.4 persistence/API/UI [PR #21](https://github.com/christianagbotah/lightworld-connect/pull/21) head `625dff7a407c833bb181e945178d6d67d6d4b1cc`, based on PR #19 head `f7bf960` to preserve sequential migration 0038 and reuse its private authorization helper. Immutable review events, maker/checker checks, tenant/session locking, exact replay, atomic audit, restricted GET/POST, lazy console controls and isolated HTTP tests authored. CI not verified. Retarget after #19 merges; compare with #20 policy, add direct-role and browser review tests, check complete integration before any tag or release. No live review, issuance, payment or deployment.
- P0 CI BLOCKER: combined `57214c5` all five workflows failed (foundation 45801260312, rollback 45801260316, recovery 45801260365, RADIUS 45801260266, Android 45801260360); subsequent checkpoint `7ce824f` five workflows also failed (45801599816 foundation, 45801599817 rollback, 45801599815 recovery, 45801599884 RADIUS, 45801599853 Android). Null job steps/log URLs; quality log request 404 BlobNotFound; PR #19 rerun and PR #20 new head also failed before recorded steps. Cause unconfirmed, account billing/runner/settings notice not accessible through available GitHub connector. Check account Actions usage/budget and exact run notice; no spend or settings change authorized. No proof of code regression from these failures. No tags, merges of unverified PRs or deployment until appropriate checks pass. NEXT: restore CI, verify latest PR #19/#20, add durable review persistence/API/UI, safe stock and delivery design; continue isolated independent tests where possible.
- External blockers: real SMTP sender delivery, independent encrypted backup destination and external key custody, approved test merchant/supplier accounts, physical MikroTik/AP and lawful backhaul access, regulatory/partner evidence. Continue independent engineering.

## E00 — Integration, audit and delivery (P0)
- [x] E00.1–2 initial audit and PR #13 integration; evidence above.
- [ ] E00.3 Review current PR #1 changes, CI and branch protection; split unsafe or incomplete migrations; establish reviewed default branch and required checks without dropping in-flight work.
- [ ] E00.4 Inventory release manifests, signatures/digests, active/rollback provenance, disk footprint, environment config names, systemd timers and health; investigate historical smoke unit safely. Confirm actual runtime artifact vs source branch.
- [ ] E00.5 Validate release packaging allowlist, SBOM, dependency/secret scanning, archive traversal/size controls, deterministic manifest, minimum runtime, retention limits and shared deploy lock in GitHub Actions.
- [ ] E00.6 Rehearse clean install, upgrade, rollback and database expand/contract on disposable environments; publish verified dev prerelease; stage only matching artifact; check HTTP/TLS, health and protected-route denials; record deployment and rollback SHAs.
- [ ] E00.7 Move obsolete source/build material only after proving inactive, recoverable and no unique work; preserve .env and service ownership; verify disk/health before and after. Never delete active or independent backups.

## I01 — Customer identity, security and privacy (P0)
- [ ] I01.1 Inventory auth, MFA, sessions, email and migrations; enumerate privilege boundary and threat model; verify rate limits per IP/account, session fixation/CSRF, lockout, replay and recovery.
- [ ] I01.2 Split remaining runtime database identities (auth, payment, operator, worker, migrations); least privilege, session-bound tenant RLS on reads/writes, revoke grants, validate SECURITY DEFINER search path, concurrency and cross-tenant negative tests.
- [ ] I01.3 Implement account security UI (verified mail, recovery codes, device session list/revocation, accessible errors); mobile/PWA parity; audit events and admin access revocation.
- [ ] I01.4 BLOCKED external SMTP: configure protected sender with actual delivery, SPF/DKIM/DMARC, bounces, expiry/replay, throttling and reset UAT; remain disabled until evidence. See SMTP_OFFSITE_RECOVERY_GATES_2026-11-25.md.
- [ ] I01.5 Key custody/rotation, retention/deletion/export consent workflows, secret redaction, audit tamper resistance, independent penetration review and sign-off.

## D01 — Database, recovery and reliability (P0)
- [ ] D01.1 Review all migrations, constraints, indexes, role grants, idempotency, transaction isolation, schema drift and production-safe rollback; test from empty and prior release.
- [ ] D01.2 Confirm local pilot snapshot age, restore integrity and RPO/RTO; no customer secrets in evidence.
- [ ] D01.3 BLOCKED independent offsite repository/key custody: dedicated encrypted restic remote, independently held recovery password, verified remote archive digest and isolated full PostgreSQL restore, monitor freshness; do not create fake acknowledgement.
- [ ] D01.4 Alerting, service health, resource/disk budgets, restore runbook, dependency vulnerability scans, disaster drill and security incident tabletop.

## C01 — Storefront, plans, checkout and customer accounts (P1)
- [ ] C01.1 Catalog country/currency/duration/data plan lifecycle, effective prices, tax, supplier mapping, visibility and immutable quote snapshots; Ghana ₵ display, ISO codes internally.
- [ ] C01.2 Web responsive storefront search/filter, coverage limitations, plan comparison, checkout, account orders, entitlements, receipt history and help; accessible loading/error/empty states; browser E2E.
- [ ] C01.3 Idempotent quote/order/entitlement lifecycle, pagination, concurrency, cancellation and expiry; secure guest-to-account linking where supported.
- [ ] C01.4 Connect native clients to versioned API with secure storage and retries; never display simulated offers as available real service; verify on real devices.

## P01 — Payments, financial ledger and refunds (P0/P1)
- [ ] P01.1 Review synthetic signed checkout/reversal, immutable double-entry journals and reconciliation tests; add mismatch/replay/concurrent callback/partial failure cases.
- [ ] P01.2 BLOCKED merchant credentials/contract: provider-specific sandbox checkout and webhook signature, callback replay, currency/amount/order matching, pending timeout, verification and reconciliation; no real charges.
- [ ] P01.3 Refund/dispute/partial reversal, approval workflow, immutable journal, balance/settlement match, commission/tax treatment and segregation of duties; export audit reports.
- [ ] P01.4 Customer checkout/mobile MoMo and card UX with provider-hosted sensitive fields, receipt/status, accessibility; confirm actual sandbox payment and refund before commercial gate.

## V01 — Ghana prepaid Wi-Fi vouchers and agents (P1)
- [x] V01.1 Pure batch estimate and eligibility rehearsal; PR #13, six unit tests and foundation CI, no actual code/redemption.
- [x] V01.2 Development implementation and CI (PR #14 merged; runtime deployment not yet verified): Add accessible, responsive development-only voucher estimate/rehearsal UI; validate integer pesewas, quantity, duration and expiry; show gross/net/commission, clearly non-binding; unit and browser tests.
- [ ] V01.3 IN PROGRESS (PRs #15/#17/#18 verified and merged; #19 agent slice awaiting CI; approvals and full acceptance outstanding): Tenant-scoped draft plan/batch/agent models, migrations, immutable quote snapshot, authorized create/read/review, role-bound APIs/UI, audit, stale-write and RLS tests.
- [ ] V01.4 IN PROGRESS (PR #20 policy and stacked PR #21 persistence/API/UI authored; CI pending): Approval and issuance design: secure random single-use codes, digest-only storage, no code in logs, secure delivery, batch stock and revoke lifecycle; development fixtures first; no live issuance until payment/network gates.
- [ ] V01.5 Atomic redemption with DB locks, trusted server clock, anti-enumeration rate limits, idempotency/replay, expired/revoked/used/concurrent negative tests; entitlement linkage only after payment verification and approved NAS.
- [ ] V01.6 Agent portal/PWA offline queue and receipt reconciliation, consent, duplicate prevention, commissions, refund/fraud workflows, settlement reports; no offline network access claim.
- [ ] V01.7 Physical pilot acceptance for voucher purchases/redemption, quota, expiry, reconnect and refunds; partner agreement and reconciliation evidence.

## W01 — Wi-Fi captive portal, FreeRADIUS and MikroTik (P0/P1)
- [ ] W01.1 Review isolated container lab, packet parser/authenticator, Gigawords exact counters and synthetic disconnect; test invalid NAS secrets, replay, stale events, wraparound and duplicate Start/Stop.
- [ ] W01.2 Implement controlled RADIUS authorization tied to approved site/NAS and paid entitlement with fail-closed transport, accounting/quota and session locks; isolated lab only.
- [ ] W01.3 Gateway provisioning via authenticated private tunnel, certificate rotation/revocation, serial/hardware proof, monitored config deployment, signed evidence, separation of guest/management traffic.
- [ ] W01.4 Captive portal responsive browser UX without cellular data; minimal walled garden, support, accessible login and voucher flow, privacy and session status.
- [ ] W01.5 BLOCKED physical router/AP: bench test actual MikroTik + FreeRADIUS accounting, quota enforcement, reconnect, Disconnect/CoA, failure recovery, malicious NAS rejection; record device/firmware and sanitized captures per PHYSICAL_WIFI_PILOT_ACCEPTANCE.md.
- [ ] W01.6 Wi-Fi site outage/health dashboard, alerts, service-level reporting and safe remote diagnostics; no active public access until all gates.

## N01 — Rural/community backhaul, sites and partner operations (P1)
- [ ] N01.1 Validate existing site feasibility/power estimator, survey versioning and blocker summary with field acceptance and tenant-bound APIs/UI.
- [ ] N01.2 Site pipeline: proposal, host permission, demand, power, RF, safety, backhaul, costs, review/commissioning, versioned approvals and evidence attachments; enforce two-person review.
- [ ] N01.3 Partner organization onboarding, delegated roles, contracts, coverage map with measured vs proposed distinction, equipment inventory, installer tasks, asset lifecycle and outage response.
- [ ] N01.4 BLOCKED field/commercial: survey underserved Ghana community, written host/ISP resale permission, NCA clarification, safe installation, power reserve, measured RF/backhaul, maintenance and unit economics.
- [ ] N01.5 Schools/markets/events/transit capacity and tenant bundles; in-motion service authorization separately; local installers and agent model; international country-specific regulatory and currency configuration.

## S01 — eSIM and mobile carrier integration (P1)
- [ ] S01.1 Supplier abstraction, capability/coverage/catalog normalization, contract and wholesale pricing review; do not claim domestic coverage without verification.
- [ ] S01.2 BLOCKED supplier sandbox: provision/activate/expire/top-up/usage on supported devices, idempotency, signed lifecycle callbacks, retry/compensation, reconciliation and error classes.
- [ ] S01.3 Activation vault encryption, short-lived authorized reveal, prevent logs/analytics exposure, audit access, retention and rotation.
- [ ] S01.4 Customer app instructions, QR/manual activation where supported, compatibility check and support, real device acceptance. No guarantee of ordinary cellular calls/SMS.
- [ ] S01.5 Separate regulated voice/SMS feasibility, emergency service and licensing assessment; no activation without approvals.

## O01 — Provisioning, platform admin and partner console (P1)
- [ ] O01.1 Review transactional outbox, retry/lease, dead-letter and manual triage, idempotency and event integrity; add worker restart/failure tests.
- [ ] O01.2 Operator dashboards, order/provisioning evidence, site review, RBAC, scoped searches, audit trails, exports and notifications; keyboard/mobile accessibility.
- [ ] O01.3 Partner commissions/settlements, reconciliation, approval/revocation, immutable records and support permissions, tenant privacy tests.
- [ ] O01.4 Support case workflow, knowledge base, outage notifications, localized customer communications and audited incident handling.

## A01 — Web/PWA, Android, iOS and desktop applicability (P1/P2)
- [ ] A01.1 Define design system, responsive nav, typography, contrast, focus, performance, empty/loading/error states and accessible offline behavior across storefront/account/console/portal.
- [ ] A01.2 Verify PWA install/update, offline cached catalog (not stale purchase), safe sync/idempotency, browser/device matrix.
- [ ] A01.3 Native Android API/auth secure keystore, voucher UX, eSIM device compatibility, network handoff, telemetry consent, CI build and signed internal release; physical device UAT.
- [ ] A01.4 iOS architecture and secure keychain/API parity, Apple entitlements and provisioning review, CI signed TestFlight candidate and real device UAT; BLOCKED signing credentials if unavailable.
- [ ] A01.5 Desktop: responsive browser/installable PWA is first-line operator experience; evaluate native desktop only for documented hardware/offline requirements, package/sign via GitHub if justified. No redundant runtime.
- [ ] A01.6 Localizations (English first; Ghana language needs validated), low-bandwidth and low-end phone usability; usability and WCAG audit.

## Q01 — Verification, compliance and launch (P0)
- [ ] Q01.1 CI matrix unit/typecheck/PostgreSQL integration/browser desktop-mobile/security/RADIUS/recovery/native builds; coverage of negatives, migrations, secrets and artifact checks; release provenance.
- [ ] Q01.2 Staging load, rate limits, reliability, failover, synthetic monitoring, backup recovery, security review and dependency/SBOM evidence; independent security sign-off.
- [ ] Q01.3 BLOCKED external: Ghana NCA authorization/ISP resale and wholesale agreements; data protection registration/assessment, consumer terms/privacy, tax and payment compliance, network installation permissions. Verify with competent advisers before launch.
- [ ] Q01.4 Pilot acceptance matrix: customer identity and email, independent backup restore, actual payment/refund, signed provisioning, real Wi-Fi accounting/disconnect, eSIM device activation only if in scope, partner settlement and incident response. Require owner-reviewed go/no-go evidence and rollback plan.
- [ ] Q01.5 Controlled limited pilot, feedback and incident monitoring, accessibility, operational runbooks, staff training, scale plan, release and post-launch audit.

## Session log
- 2026-11-26: remote read-only audit; PR #13 merged at 09:34 UTC. Backlog established; PR #14 opened at 09:36 UTC with UI and E2E. No provider activation, public auth opening, VPS cleanup or deployment performed. Desktop Commander reported 99% monthly usage; preserve remote calls for essential verification. Next inspect PR #14 and integration checks, then E00.3–6 and V01.3. Continue independent GitHub tasks if VPS access becomes unavailable.

- 2026-11-26 continuation: diagnosed PR #14 failed CI, committed literal union fix; opened independent PR #15 migration and tests. Both current heads await CI. Integration checkpoint a8034d4 five workflows green. No deployment or external activation.

- 2026-11-26 continuation evidence: PRs #14 and #15 merged after all three required foundation jobs succeeded. PR #16 packaging hardening awaiting CI. Combined integration tests, runtime release and deployment still pending. No live DB migration or provider calls.

- 2026-11-26: PR #16 merged and combined five workflows verified; PR #17 opened for restricted voucher creation. CI pending; no deployment. Continue V01.3 listing and UI once creation contract is verified.

- 2026-11-26 continuation: PR #17 verified and merged; PR #18 authored with bounded history and management UI plus mocked browser fixture coverage. No deployment or live database mutation; current-head verification remains pending.

- 2026-11-26: PR #18 verified and merged; PR #19 authored, CI pre-step failures and one rerun request recorded. Combined integration check failure cause not verified. No deployment or live migration.

- 2026-11-26 continuation: PR #19 direct-role tests authored, independent PR #20 opened, exact source/test blobs matched and 7 focused tests plus strict standalone typecheck passed locally. GitHub Actions still failing before steps; no production changes, tag, live migration, merge or deployment.

- 2026-11-26 continuation: PR #19 latest CI 45815379035 confirmed pre-step failure; PR #20 remains unverified on GitHub. PR #21 opened stacked on #19 with migration 0038 and review console. No live migration or deployment. Next direct-role and browser review tests, restore GitHub execution, then reconcile stacked changes and verify before merge.
