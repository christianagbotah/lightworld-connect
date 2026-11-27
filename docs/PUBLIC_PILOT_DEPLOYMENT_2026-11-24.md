# Lightworld Connect — public read-only pilot

**Verified:** 24 November 2026. **Status:** public HTTPS read-only development
preview only. This document does not declare the platform production-ready or
certify merchant, telecom, eSIM, network-device or legal integrations.

## URL, origin and deployment paths

- User-facing: https://lightworldconnect.lightworldtech.com
- Origin VPS IPv4: `163.245.212.15`. DNS is served through Cloudflare; the
  Cloudflare edge may return its own IPs, which is normal when proxied.
- **Single canonical application directory:**
  `/home/lightworld/webapps/lightworld-connect`.
- Local running bundle: `/home/lightworld/webapps/lightworld-connect/.next/standalone`,
  **inside the canonical directory**—no sibling release directory.
- GitHub release: `v0.1.0-rc.1`, immutable verified development-only
  standalone archive from commit `286cef3b009fa523daf1d7d164fa59e94c4a10c1`.
  Verified checksum, embedded manifest and source SHA before unpacking.
- Built Next.js runtime: approx. 72 MB.
- **Webuzo-registered subdomain**: `lightworldconnect.lightworldtech.com`,
  owned by `lightworld`, type `subdomain`, parent `lightworldtech.com`,
  canonical document root `/home/lightworld/webapps/lightworld-connect`.
- Webuzo-generated Nginx vhost:
  `/usr/local/apps/nginx/etc/conf.d/webuzoVH.conf`.
- Webuzo-persistent per-domain Next.js proxy/security configuration:
  `/var/webuzo-data/nginx/custom/domains/lightworldconnect.lightworldtech.com.conf`.
  There is **no duplicate manually managed server block** for this hostname.
- Loopback-only systemd service:
  `/etc/systemd/system/lightworld-connect-demo.service` on `127.0.0.1:3167`.
- ACME HTTP-01 webroot: `/var/www/lightworldconnect-acme`.
- Let's Encrypt certificate:
  `/etc/letsencrypt/live/lightworldconnect.lightworldtech.com/fullchain.pem`,
  valid through **2027-02-22**. Webuzo's vhost reads the matching
  fullchain and key copied into its own per-domain SSL files. The
  scoped certbot deploy hook
  `/etc/letsencrypt/renewal-hooks/deploy/35-lightworldconnect-nginx-reload.sh`
  verifies the certificate/key pair, updates Webuzo's files with secured key
  permissions, tests the Nginx configuration and reloads it upon renewal.
  This avoids relying on the self-signed certificate initially generated
  by Webuzo.

## Verified request behavior

Publicly via Cloudflare with a verified TLS connection:

| Route | Status | Interpretation |
| --- | --- | --- |
| `GET /` | 200 | Read-only showcase of the development storefront |
| `GET /api/health` | 200 | Returns `mode: development-demo`, suppliers unconnected |
| `GET /api/catalog` | 200 | Synthetic sample catalogue |
| `GET /_next/static/...` | 200 | Static JavaScript bundles |
| `GET /api/account` | 503 | Deliberately blocked from public preview |
| `GET /api/auth/login` | 503 | Deliberately blocked from public preview |
| `POST /api/account` | 503 | Deliberately blocked from public preview |
| `GET http://...` at the origin | 308 | Redirects to HTTPS |
| HTTP-01 ACME challenge route | 200 when token exists | Certificate issuance/renewal working |

**No public account registration, login, orders, payments, eSIM activation,
Wi-Fi authorization or console access is enabled.** All `/api/` routes
are denied by the HTTPS virtual host except the two read-only
`/api/health` and `/api/catalog` routes. Requests other than GET and
HEAD are denied for remaining public paths. The underlying systemd service
binds only to loopback, never a public interface.

At the origin, the artifact manifest explicitly sets
`productionAllowed: false`, `networkActivationAllowed: false`,
`paymentCaptureAllowed: false` and `esimDispatchAllowed: false`.
The service has provider, email and sandbox execution disabled, and does
not load `.env.local` or commercial provider credentials. Attempts to
access account API routes directly on loopback currently return 503:
**an isolated database and restricted accounts are not set up yet**.

## Operator verification

```bash
systemctl is-active lightworld-connect-demo.service nginx
ss -lntp | grep ':3167 '
curl --noproxy '*' -fsS http://127.0.0.1:3167/api/health
curl --noproxy '*' -fsS https://lightworldconnect.lightworldtech.com/api/health
/usr/local/apps/nginx/sbin/nginx -t -c /usr/local/apps/nginx/etc/nginx.conf
```

For origin checks that bypass Cloudflare:

```bash
curl --noproxy '*' --resolve lightworldconnect.lightworldtech.com:443:163.245.212.15 \
  -I https://lightworldconnect.lightworldtech.com/
```

Use caution with a shared Webuzo VPS. Never replace existing Nginx configs,
restart other services, modify unrelated releases or clean the canonical
application directory while the loopback service is running. The
`ops/prune-vps-build-cache.mjs` cleanup explicitly refuses to run against
an active checkout.

## Gates before interactive customer UAT

1. Create a **dedicated disposable pilot PostgreSQL database** (not a
   production or shared live customer database) with isolated read and
   write roles; apply and validate all migrations, tenant RLS and
   session-revocation tests.
2. Set strong, separately managed pilot encryption keys, account email
   verification/MFA and transactional SMTP. Never use CI test keys,
   demo shortcuts or provider secrets in a public demo.
3. Validate account creation, login, customer orders, role isolation,
   security and user-facing error states end-to-end.
4. Review the public-vhost deny rules with a least-privilege allowlist
   for only the workflows certified for interactive UAT; retain
   payment, provisioning and hardware execution bans.
5. Confirm Cloudflare SSL/TLS is **Full (strict)** and run external
   user acceptance, backup/restore and incident-response checks.
6. Separately certify any live eSIM/merchant/MikroTik/FreeRADIUS
   integrations with suppliers and regulatory/commercial agreements;
   none are turned on by this deployment.

This is a **browser-accessible development preview**. No Android APK,
iOS IPA or installable mobile app has been generated by this deployment.
