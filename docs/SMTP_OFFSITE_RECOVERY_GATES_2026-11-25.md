# Lightworld Connect — protected SMTP and independent pilot backup gate

**25 November 2026.** Status: the operator tooling is prepared and
unit-tested. **External SMTP delivery and independently located database
backups are not configured or verified.** Public account APIs stay closed.

## SMTP safeguards

The account email transport now uses `src/lib/mail-configuration.ts`
as a centralized fail-closed configuration gate. Live delivery requires:

- `SMTP_ENABLED=yes`, a valid host, TCP port and sender email address,
  with a canonical `APP_ORIGIN=https://lightworldconnect.lightworldtech.com`.
- A paired `SMTP_USERNAME` and `SMTP_PASSWORD`; partial credentials or
  unauthenticated production mail are not accepted.
- TLS certificate verification and TLS 1.2+ (direct TLS on port 465,
  required STARTTLS on non-465 ports).
- Explicit unauthenticated, plaintext SMTP is permitted **only**
  for a *loopback mail catcher plus loopback application origin* with
  `SMTP_ALLOW_INSECURE_LOOPBACK=yes`; this is solely for isolated CI.
- Correct one-time email verification and password-recovery token
  handling remains in `src/lib/account-security.ts`.
- No credentials or SMTP reset tokens may appear in GitHub, public
  pages, account errors or status logs.

These checks establish a valid configuration shape, **not actual mail
delivery or sender-domain authentication**. Before opening accounts,
configure a real sender and test real inbound delivery, SPF/DKIM/DMARC,
expired/replayed tokens, throttling, bounce handling and password reset.

The current pilot service explicitly sets `SMTP_ENABLED=no`. Do not
enable public auth merely because this configuration gate is implemented.

## Isolated PostgreSQL offsite recovery

Current daily backup remains local to
`/var/lib/pgsql/lightworld-connect-pilot-backups`, with at most three
local snapshots and a successful local restore drill. Local backups
**do not survive the loss of this VPS**.

`ops/pilot-offsite.mjs` and `ops/pilot-offsite-policy.mjs` implement a
dedicated encrypted restic remote backup workflow. They never back up or
read other Lightworld databases. The offsite tool:

1. Requires root execution, a root-owned `0600` configuration file at
   `/etc/lightworld-connect/pilot-offsite.env`, and a separate
   root-owned `0600` restic password file outside app code and backups.
2. Requires a root-only human acknowledgement file
   `/etc/lightworld-connect/pilot-offsite-recovery-ack` whose exact
   content is `RECOVERY_PASSWORD_SAVED_OUTSIDE_VPS=yes`. Only create
   this after storing an independent password copy outside this VPS.
3. Rejects local paths, loopback and the known VPS's own public IP/name
   as recovery destinations. Requires an independent SFTP, S3, B2,
   Azure, GCS, Swift, rclone or HTTPS Rest Server backend.
   Destination checks cannot prove organizational independence;
   operator verification is still required.
4. Checks the most recent pilot-only `pg_dump` custom-format snapshot
   against `pg_restore --list`, file permissions and a 36-hour
   freshness bound.
5. Authenticates to an existing independent, initialized restic
   repository. **It never initializes, destroys, forgets, prunes or
   rewrites the remote repository.**
6. Uploads only the selected pilot snapshot with the explicit
   `lightworld-connect-pilot` tag and restricted host label.
7. Retrieves the **exact remote snapshot's archive bytes** via
   `restic dump` and verifies size and SHA-256 against the local
   source. On mismatch the tool fails and records no success proof.
8. Writes only a root-private checksum, snapshot ID and timestamp
   at `/var/lib/pgsql/lightworld-connect-pilot-backups/.offsite-verified.json`.
   The proof is treated as fresh for at most 36 hours. It includes
   **no passwords, remote URLs, access keys or account credentials**.
9. Does not modify the public account API allowlist, publish a release
   directory or touch production databases.

### Operational commands

```bash
# Current status. Nonzero means remote restoration has NOT been verified.
node /home/lightworld/webapps/lightworld-connect/ops/pilot-offsite.mjs status

# Once the independent repository and recovery key custody are configured:
node /home/lightworld/webapps/lightworld-connect/ops/pilot-offsite.mjs preflight
node /home/lightworld/webapps/lightworld-connect/ops/pilot-offsite.mjs sync
node /home/lightworld/webapps/lightworld-connect/ops/pilot-offsite.mjs status
```

Example **variable names only** for a root-only config (not usable as-is):

```text
RESTIC_REPOSITORY=sftp:dedicated-backup-user@independent-backup.example:/separate-repository/lwc
RESTIC_PASSWORD_FILE=/etc/lightworld-connect/restic-recovery-password
```

Cloud object storage also needs its provider's normal access keys and
least-privilege bucket permissions; never commit these. Restic credentials
must be generated and held securely by the authorized operator.
The offsite encryption password **must be available off the VPS** to
recover after total server loss. Perform full restic repository
authentication and remote data integrity verification before enabling
the systemd timer.

`ops/lightworld-connect-pilot-offsite.service` and
`ops/lightworld-connect-pilot-offsite.timer` are supplied for **manual
operator activation only**. The timer is scheduled for 05:10 UTC (+ up
to 10 minutes) after local daily backups at 04:30 UTC (+10 minutes).
**Do not enable the timer** until `preflight` and `sync` both return
success and the external recovery key copy has been separately checked.

```bash
# Only after all independent-restore checks succeed:
sudo systemctl enable --now lightworld-connect-pilot-offsite.timer
sudo systemctl list-timers --all lightworld-connect-pilot-offsite.timer
```

For future offsite issues, do not log secrets or permit failing jobs to
clear or rewrite a prior success proof. The last proof is historical;
a successful status check merely establishes recent restoration proof,
not perpetual remote availability.

## Test and release

```bash
node --test tests/mail-configuration.test.mjs tests/pilot-offsite.test.mjs tests/pilot-ops.test.mjs
```

All GitHub `quality` and `auth-integration` checks must pass and
the development-only artifact must be verified before updating the
existing single runtime directory.

No live payment, eSIM activation, Wi-Fi device provisioning, public
registration or outbound email was performed by this change.
