# GitHub-first restricted demo operations

Scope: Lightworld Connect only. The VPS serves the restricted demo and pilot database; GitHub Actions builds, tests and packages. Never upload .env files, signing keys, database dumps, uploaded/customer data, or VPS backups. Do not execute npm install, next build, or installer packaging on the VPS.

## Release boundary and retention

Canonical path: `/home/lightworld/webapps/lightworld-connect`. The currently served legacy path is `.next/standalone` within it. Future immutable runtimes should be under `runtime-releases/<full-source-sha>` within the canonical path; the existing service path must remain valid until a reviewed cutover. Keep at most two recognized runtime copies total (including the legacy path): active and verified rollback. Source checkouts, database directories, logs and backups are not release slots and must not be deleted by this gate.

Run `node ops/runtime-retention-gate.mjs audit` from a trusted checkout or operator copy for a read-only inventory. Before staging, invoke `node ops/runtime-retention-gate.mjs prestage` **while holding the existing shared heavy-deploy lock** for the entire deployment operation. This gate fails closed if the active service cannot be identified, an unknown directory exists, provenance is invalid or two slots already exist. It does not acquire the lock itself or delete anything. The gate must be integrated into the future authorized deployment command before live migration; it does not enforce retention for commands that bypass it.

Also call `/usr/local/sbin/lightworld-vps-capacity-check artifact <compressed-MiB>`, respect HOLD, and verify exact tag SHA, checksum, manifest and extracted tree. Do not switch runtime or run migrations until the release has passed quality, authentication integration, browser E2E, RADIUS lab where applicable, and project-specific safety gates. Never enable real provider actions from development-only releases.

If both slots are occupied, no third copy may be created. Retire only the explicitly identified non-active release after verified GitHub recovery, database compatibility and rollback confirmation, and independent data backup verification. If any proof is missing, stop. Never remove a database, customer information or a live process's directory. Record exact removed path, bytes and health before/after.

## Recovery rehearsal

The release recovery workflow downloads immutable rc.5 (the deployed source) and rc.7, verifies tag SHA/checksum/manifest, extracts with Python's data filter and boots the isolated bundle with an empty environment except safe runtime settings. It checks the health, homepage and account route. This is application artifact recovery only, not a pilot database restore, payment, RADIUS, commercial certification or live migration. Update the pinned tag/SHA pairs when a new active/rollback pair is selected. Retain durable GitHub Releases; ordinary CI artifacts already expire automatically.

Do not retire the local rollback until recovery passes. Independent encrypted offsite backup of pilot database and any customer data must be verified separately. Keep existing local backups and dormant development database pending separate retention approval and proof.
