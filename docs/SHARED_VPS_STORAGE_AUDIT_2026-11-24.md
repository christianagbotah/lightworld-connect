# Shared VPS storage cleanup audit — 24 November 2026

**Scope:** read-only inventory plus narrowly guarded removal of generated
dependencies and build caches in two detached workspaces. The active services
and all original source trees, Git metadata, credentials, database data,
uploads, and recovery folders were left intact.

## Post-cleanup verification

- Filesystem: `/dev/sda4`, ext4, approximately 313 GB total; at audit end
  `df -B1 /` reported **38,094,376,960 bytes available** and **89% used**.
  The shared VPS has significant concurrent writes; change in available bytes
  is not an exact measurement of removed files.
- Shiloh Store, iEventPlux web, and iEventPlux realtime:
  `systemctl is-active` returned `active` for all three after cleanup.
- Lightworld Connect Git checkout remained clean on
  `feat/identity-postgres-foundation`, with the only approved project path
  `/home/lightworld/webapps/lightworld-connect`.
- Both cleared detached workspaces remained present with source files:
  the Variety Groceries OTP workspace measured **26 MB** after cleanup,
  and the iEventPlux checkout measured **37 MB** after cleanup. The
  detached iEventPlux Git checkout stayed clean.

## Removed in this increment — generated files only

| Detached workspace | Generated cache paths | Size before (approx.) |
| --- | --- | ---: |
| `/home/lightworld/workspaces/vgroceries-otp-build-20261121` | `node_modules/`, `.next/` | 975 MB + 568 MB |
| `/home/lightworld/webapps/ieventplux-merch-checkout-release-20261119` | `node_modules/`, `.next/`, `tsconfig.tsbuildinfo` | 1.6 GB + 298 MB + 376 KB |

The pre-deletion checks confirmed both workspaces were detached, their
paths were not found in active systemd/cron/nginx configurations or process
command lines/working directories, and no top-level external symlink was
pointing into them. The iEventPlux checkout had no uncommitted modifications;
the cache paths were Git-ignored and untracked. The Variety Groceries
workspace did not have `.git` metadata, so its **source tree was preserved**
and only obvious, regenerable dependency/build directories were removed.

The earlier Lightworld Connect cleanup separately removed
`node_modules/`, `.next/` and `tsconfig.tsbuildinfo` from its unserved
canonical development checkout, recovering about 0.64 GiB.

## Intentionally preserved — do not delete without separate certification

- `/home/lightworld/webapps/shiloh-store/releases` — ~2.7 GB.
  The live systemd `WorkingDirectory` is
  `/home/lightworld/webapps/shiloh-store/current`, which resolves to
  `releases/shiloh-mobile-cta-20261120-46ee68c`. The other release
  directories may be rollback targets; first retain verified GitHub packages
  and a tested recovery plan before considering any individual older release.
- `/home/lightworld/webapps/.ievx-meeting-fix-20261121` — ~379 MB.
  Two systemd overrides reference it directly:
  `ieventplux-web.service.d/95-meeting-invite-mobile-20261121.conf` and
  `ieventplux-realtime.service.d/95-meeting-invite-mobile-20261121.conf`.
  This checkout must be treated as potentially active even when its
  processes temporarily change.
- `/home/lightworld/webapps/irexpro-research/release-backups` —
  ~523 MB of possible trading research rollback snapshots. Not cleaned.
- `/root/.npm/_cacache` — approximately 1 GB. The remote-management
  connector is executing under `npm exec`, so clearing this global
  cache could interfere with the active management channel.
- Other releases, PostgreSQL data directories, production secrets,
  uploaded media, backup schedules, and logs were left unchanged.

## Permanent operating policy

Lightworld Connect versions, tested development artifacts and manifests
remain on **GitHub Releases**. Its VPS checkout stays at one canonical path.
Other applications must be migrated **project by project**: first identify
active systemd/web-server/symlink targets, validate source/release integrity,
ensure off-VPS backup and rollback, and only then retire obsolete release
trees. Never delete a folder solely because its name contains `old`,
`backup`, `release`, `staging` or a timestamp.

This audit describes an executed maintenance action, not authorization for
unattended deletion or automatic cleanup of other projects.
