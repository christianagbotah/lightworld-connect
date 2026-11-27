# Lightworld Connect — isolated PostgreSQL pilot and private UAT

**Verified:** 25 November 2026, Africa/Accra (UTC).
**Environment:** restricted development pilot only. Not production-ready.

## Topology and lifecycle

- Public preview: https://lightworldconnect.lightworldtech.com is still
  **read-only**, with all authenticated and transactional `/api/` endpoints
  denied by Webuzo's persistent Nginx include. Public `/`,
  `/api/health` and `/api/catalog` remain available.
- Canonical source and running Next.js deployment:
  `/home/lightworld/webapps/lightworld-connect` (GitHub releases only;
  no duplicate app deployment directory).
- Isolated PostgreSQL 18.1 data directory:
  `/var/lib/pgsql/lightworld-connect-pilot`; permission `0700`,
  OS owner `postgres`. Database state is intentionally not stored
  inside the application checkout or version-control repository.
- PostgreSQL service: `lightworld-connect-pilot-postgresql.service`,
  enabled on boot and limited to **300 MB systemd memory**.
- Database listener: **127.0.0.1:55449 only**; PostgreSQL superuser
  peer socket: `/run/lightworld-connect-pilot-pg`, restricted to
  the `postgres` OS account.
- Database name: `lightworld_connect_pilot`. This is separate from
  all other Webuzo applications, databases and PostgreSQL servers.
- Three separate, SCRAM-authenticated, non-superuser logins:
  `lwc_pilot_owner` (migration and authenticated app operations),
  `lwc_pilot_reader` (session-bound RLS read allowlist),
  `lwc_pilot_profile_writer` (EXECUTE-only restricted profile procedure).
- Root-only credentials: **`/etc/lightworld-connect/pilot-db.env`**,
  permissions `0600`. Never commit, log, print or attach this file.
  The publicly deployed demo service **does not load this file**.
- Previous stale local development `.env.local` points to an inactive
  PostgreSQL port 55447. Its credentials were not reused or altered.
  Do not use it to provision pilot accounts.
- The isolated database has **all 31** audited SQL schema migrations,
  through `0031_order_history_keyset_index`. The source migration
  runner enumerates numbered files and refuses gaps, preventing
  silent omission when new migrations are added.
- `db/pilot-role-grants.sql` explicitly checks the intended database
  and port, revokes PUBLIC schema/table/function access, and grants
  only the read-only tenant columns and profile-update procedure.

## What was independently verified

- 33 tables have PostgreSQL row-level security enabled.
- Dedicated reader is neither a superuser nor a database owner and
  cannot read credential hashes, session-token hashes or payment
  reference columns; it cannot update orders.
- Reader's allowed order-history columns are visible **only for an
  authenticated session**, as enforced by RLS and security-definer
  session resolution.
- Profile writer cannot directly read sessions or update customers,
  but may call `lwc_update_customer_display_name(text,text)`.
- Nine actual PostgreSQL login permission checks all passed.
- Nine end-to-end account HTTP checks passed against a **temporary
  localhost-only** Next.js process: anonymous 401, registration 201,
  session login 200, scoped empty order history 200, profile update
  200, cross-origin login 403, password login 200, logout 200, and
  revoked session 401. Only a randomized `example.invalid` account
  and random test password were used. No real funds, eSIM entitlement,
  modem/router, SMS, emails or network sessions were touched.
- The temporary `127.0.0.1:3168` auth test process was stopped
  and its temporary systemd unit removed. Port 3168 is closed.
- Real public `/api/account` and `/api/auth/login` still return
  503 intentionally. Public preview and Nginx remain HTTP 200 and
  healthy.

## Local backups and recovery status

- Backup script in Git: `ops/backup-pilot-db.sh`, installed as
  `/usr/local/sbin/lightworld-connect-pilot-backup`.
- Restore drill in Git: `ops/verify-pilot-backup.sh`, installed as
  `/usr/local/sbin/lightworld-connect-pilot-verify-restore`.
- Daily timer: `lightworld-connect-pilot-backup.timer`, at **04:30 UTC**
  plus up to 10 minutes of randomized delay. The timer runs only
  a one-shot, restricted OS `postgres` service and is bounded
  to **three** compressed local snapshots.
- Local destination, permissions `0700`, OS owner `postgres`:
  `/var/lib/pgsql/lightworld-connect-pilot-backups`.
- A 218,606-byte compressed local backup was created and its archive
  inspected. The restore drill populated a brand-new temporary
  database and verified **31 migrations and the order-history index**.
  The temporary restore database was removed afterward.
- **Off-VPS backups are NOT configured.** A local successful restore
  is not disaster recovery for a complete VPS loss. Do not accept
  real customer data until an independently located encrypted backup
  and a restore rehearsal are in place.

## Operational checks

```bash
systemctl is-active \
  lightworld-connect-pilot-postgresql.service \
  lightworld-connect-pilot-backup.timer \
  lightworld-connect-demo.service nginx

ss -lntp | grep ':55449 '
systemctl list-timers --all lightworld-connect-pilot-backup.timer
curl --fail https://lightworldconnect.lightworldtech.com/api/health

# Run a strictly local pilot-only backup; do not target another database.
runuser -u postgres -- /usr/local/sbin/lightworld-connect-pilot-backup
runuser -u postgres -- /usr/local/sbin/lightworld-connect-pilot-verify-restore
```

The `lightworld-connect-demo.service` web runtime still runs **without
pilot DB credentials**. Do not connect it or loosen its public Nginx
allowlist before the next security gates are complete.

## Remaining gates to a customer-visible interactive UAT

1. Configure verified authenticated SMTP/transactional email so users
   can confirm email ownership, reset passwords and recover accounts.
   SMTP is currently deliberately disabled in the pilot.
2. Independently review all authentication, MFA, session, CSRF,
   tenant isolation and privileged write paths, including the
   high-privilege pilot owner connection. RLS on read-only roles is
   not a substitute for a production least-privilege authorizer.
3. Create controlled demo-account onboarding with password handling
   and no shared or hard-coded public credentials.
4. Add and test full Cloudflare/Webuzo rate limits, security monitoring,
   offsite backups and a tested rollback. Disc usage and swap pressure
   on the shared VPS remain relevant operational risks.
5. Only after sign-off, enable narrowly allowlisted HTTP account
   endpoints for interactive UAT. Keep checkout, live merchant,
   eSIM supplier, MikroTik and FreeRADIUS connections disabled.
6. Obtain supplier contracts, settlement/callback certification,
   security assessment and legal/regulatory approval separately before
   enabling any real-money or active telecom flows.

This document records completed infrastructure and private
acceptance tests, **not approval to open public registration yet**.
