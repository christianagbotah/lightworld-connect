# Chromium browser acceptance tests — desktop and Android-size preview

**Goal:** replace manual-only confidence with headless real-browser regression
tests before releasing or updating Lightworld Connect's public demo.

## Scope

The `browser-e2e` GitHub Actions job:
1. Runs exclusively in GitHub-hosted CI, not on the resource-constrained VPS.
2. Uses locked `@playwright/test` and a downloaded Chromium in CI.
3. Builds the tagged Next.js production standalone app using
   `NEXT_PUBLIC_DEMO_MODE=true`.
4. Serves the new build only on **127.0.0.1:3105** with no customer
   database, SMTP, payment, SIM supplier or Wi-Fi/RADIUS credentials.
5. Exercises actual browser UI on desktop Chrome and emulated Android
   Chrome (Pixel 7), at several viewport widths.
6. Retains failure-only screenshots/traces as short-lived GitHub artifacts;
   no customer data is present.
7. Must pass alongside `quality` and `auth-integration` before the
   GitHub development prerelease is published.

## Tested public flows

- Landing-page hydration and accessible sample-plan filtering:
  All plans (6), Wi-Fi (3), eSIM (3), back to all.
- Horizontal overflow checks at **360px, 393px, 412px, 1024px and 1280px**.
- Custom guest checkout modal, focus and Escape behaviour.
- Wi-Fi plan selection, quantity changes, site B selection, exact Ghana
  **₵** amount, receipt clearing after edits, no account/payment/activation.
- eSIM plan selection, maximum five units, correct price and no Wi-Fi site.
- Assert that the browser performs **no mutating /api requests** during
  the guest checkout and captive portal demonstrations.
- Captive portal is explicitly simulated; changing the chosen Wi-Fi
  package clears the previous demonstration.
- Public customer account remains unavailable; localhost no-DB
  `/api/account` returns **503**.
- PWA manifest has its standalone name/maskable icon; Chromium
  confirms the installed service worker controls the page, and Cache
  Storage contains **only** the generic, nonpersonal offline page.
  A separate deterministic worker unit test verifies that rejected
  network navigations return this fallback. Real device disconnection
  is not certified by the headless-browser test.

## Local invocation (on a development computer, not the shared VPS)

```bash
npm ci
npx playwright install chromium
NEXT_PUBLIC_DEMO_MODE=true npm run build
NEXT_PUBLIC_DEMO_MODE=true npm run test:browser
```

The loopback-only `ops/start-browser-uat.sh` script rejects injected
customer database or SMTP secrets. E2E tests cannot send payments or
activate any provider. Browser regression jobs do not start the pilot
PostgreSQL instance, change the Webuzo domain or require access to
production services.

## Actual device testing still needed

Emulated Android Chrome is not physical Android acceptance testing.
Device installation from Chrome's browser menu, home-screen icon,
safe areas on physical notches, offline transitions, keyboard sizes and
real touch interaction remain real-device acceptance gates.
Native **APK / AAB / iOS IPA** creation and telecom service approval
are separate project milestones.

## First real Chromium findings

The first full job exposed an actual **370px document width at a 360px
Android viewport**. The decorative hero glow had a fixed 380px width;
it now uses a container-bounded width. Browser tests confirm the layout
no longer overflows at 360, 393 or 412px.

The initial offline test revisited the cached homepage even though the
service worker was active and the generic fallback had been precached.
The worker now explicitly uses `fetch(request, {cache:'no-store'})`
for same-origin document navigation, and an updated offline cache
version (`lwc-preview-offline-v2`) retires earlier cache entries.
However, Chromium's Playwright-emulated offline mode still returned
the main page even for an uncached navigation. The E2E job therefore
verifies the actual registered worker, cache contents, and the absence
of private records. The worker's network-failure fallback is tested
by injecting a rejected fetch into the worker unit harness; manual
disconnect testing on physical Android/iOS devices is **still required**.
The release must pass these accurately scoped CI gates before deployment.
