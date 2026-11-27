# Lightworld Connect — installable mobile web development preview

**Stage:** Web PWA testing only, not a native Android APK or iOS IPA.

## What was added

- `/manifest.webmanifest`: application name explicitly states **Development Preview**,
  standalone display mode, own start URL and high-resolution PNG icons.
- Browser icons: 180px Apple, 192px launcher, 512px launcher and 512px maskable.
  All four are original Lightworld Connect artwork.
- `/sw.js`: small network-first service worker. It stores **only** the public
  `/offline.html` document; it never caches server responses, account details,
  API results, login credentials, cookies, plans, orders, payments or eSIM
  activation data. Background sync, payment handling, push notifications,
  traffic interception and telecom device access are **not** enabled.
- `/offline.html`: standalone branded explanation and Retry action when the
  network is disconnected; it cannot grant real connectivity.
- `Install web preview` button in the existing mobile-responsive landing page.
  On eligible browsers, it presents the native OS/browser install prompt
  **only after explicit user interaction**. Otherwise it displays a custom,
  accessible instructions dialog (Android Chrome, iOS Safari, desktop).
- Safe-area insets for notched phones and standalone full-screen mode.

## Installing the development preview

Open `https://lightworldconnect.lightworldtech.com` in Chrome on Android.
Choose **Install web preview** in the hero section. Confirm the browser's
install invitation. If Chrome does not display an invitation, open the Chrome
menu (three dots) and use **Install app** or **Add to Home screen**.

On iPhone, open in Safari and choose **Share → Add to Home Screen**.
In an embedded in-app webview (such as an in-app ChatGPT browser), first
open the link in Chrome or Safari.

Installed web preview launches in a standalone window. It is still a
website, not a packaged, signed native app; it cannot install an APK.
It does not imply Wi-Fi/eSIM provisioning, connected hotspots, access to
carrier networks, payment collection or merchant certification.

## Safety boundaries

- The existing Webuzo HTTPS domain and its read-only API allowlist do not
  change. Public `/api/account`, `/api/auth/login`, payments and all
  sensitive `/api/` routes remain disabled (503).
- The service worker intercepts only **same-origin GET navigations**.
  API requests and non-navigation requests never enter the worker handler.
  For online navigation it returns the direct network response; only
  a network rejection triggers the generic offline page.
- No offline order or financial data are written to Cache Storage,
  IndexedDB, Local Storage or Session Storage by the PWA component.
- A future version changing the service worker must update its offline
  cache version and preserve the no-account-caching boundary.

## Release and verification

`node --test tests/pwa-preview.test.mjs` checks manifest icon dimensions,
worker network/offline interception, absence of caching sensitive content,
self-contained offline fallback and user-controlled install UI.

The GitHub Actions `quality` and `auth-integration` workflows must both
pass for each new candidate before a development-only GitHub release and
the single-path VPS deployment. The source is versioned on GitHub;
only the verified standalone artifact is placed under the canonical app
checkout at `/home/lightworld/webapps/lightworld-connect/.next/standalone`.

### Launch checks

```bash
curl -fsS https://lightworldconnect.lightworldtech.com/manifest.webmanifest
curl -fsS https://lightworldconnect.lightworldtech.com/sw.js
curl -fsS https://lightworldconnect.lightworldtech.com/offline.html
curl -fsS -o /dev/null https://lightworldconnect.lightworldtech.com/icons/connect-512.png
curl -s -o /dev/null -w '%{http_code}\n' https://lightworldconnect.lightworldtech.com/api/account
```

The last command should remain **503** in the restricted public preview.
The installation flow still needs acceptance testing on real Android and iOS
devices, including offline navigation and browser permission behavior.
