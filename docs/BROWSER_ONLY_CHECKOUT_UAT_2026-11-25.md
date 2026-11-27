# Lightworld Connect — browser-only guest checkout preview

## Scope (development only)

The original landing-page checkout modal called `POST /api/demo/orders`.
That write request was intentionally denied by the public Webuzo/Nginx
virtual host, so mobile testers could select a plan but not complete the
illustrative flow.

This change makes the public preview usable while preserving its
non-transactional, read-only security boundary.

- All six sample Wi-Fi/eSIM plans can be selected.
- Wi-Fi plans require one of the pre-defined **proposed, uninstalled**
  hotspot sites; eSIM plans cannot use a Wi-Fi site.
- Quantities are restricted to integers from **1 through 5**.
- Plan amounts are calculated in Ghana pesewas and rendered with the
  correct Ghana cedi symbol **₵**, two decimal places.
- The selected plan, channel, optional proposed hotspot, quantity and
  total appear in a clear, temporary checkout summary.
- No checkout receipt reference, payment reference, order ID, account,
  entitlement or provisioning code is fabricated.
- `charged`, `provisioned` and `savedToAccount` remain **false**.
- No API request, database write, browser storage, session storage or
  service worker cache write occurs in the guest checkout workflow.
- Changes to quantity or hotspot clear the previous result; new
  calculations never reuse stale results.
- The modal supports keyboard Escape, initial close-button focus,
  wrapping Tab focus and restoring the previous focus on exit.
- The public preview hides the broken `Save demo quote` action;
  this action is available only after controlled authenticated UAT
  is enabled and separately reviewed.

## Guardrails

The guest checkout is only enabled when the build explicitly has
`NEXT_PUBLIC_DEMO_MODE=true` and is deployed as a restricted
`development-demo-only` verified GitHub artifact. The code path
refuses a browser-only simulation outside that build condition.

The real backend `POST /api/demo/orders` is **not** exposed on the
public website. Webuzo/Nginx still returns **503** for non-allowlisted
`/api/` routes, including account registration, login, quote saving,
merchant activity and provisioning. Payments, eSIM supplier APIs,
MikroTik and FreeRADIUS are still disabled.

No purchased service is shown as paid or active. The browser-only result
is discarded on page reload, modal close or fresh selection.

## Verification

```bash
node --test tests/guest-checkout.test.mjs tests/pwa-preview.test.mjs
```

Automated checks cover all sample plans, both connection channels,
input rejection (quantity, unknown plans and hotspots, wrong channel),
immutable catalogue behaviour, absence of network calls and browser
storage in the checkout handler, and screen-reader-friendly receipt
feedback.

The GitHub CI `quality` and `auth-integration` jobs must pass before
tagging and releasing this change. The immutable release package
is downloaded, hash/manifest verified and deployed to the **one**
canonical VPS checkout path.

## Manual mobile UAT

1. Open `https://lightworldconnect.lightworldtech.com` in Android
   Chrome or the installed Lightworld Connect web preview.
2. Select **Quick Connect** (Wi-Fi), choose sample hotspot B,
   set quantity to 2 and select **Preview checkout — no payment**.
   Expect a temporary Wi-Fi selection summary with sample site and
   correctly formatted amount, without payment capture.
3. Change quantity and confirm the prior summary disappears.
4. Select an eSIM plan. Confirm it shows no Wi-Fi hotspot selector.
5. Close the modal with Escape or the custom close button.
6. Confirm no new account, order, payment or entitlement appears.
   `/api/account` should remain 503 from the public domain.

The separate test database, private authentication UAT and bounded
local backup service are unchanged. An independent remote backup
destination and verified SMTP are still outstanding before public
login/account access is enabled.
