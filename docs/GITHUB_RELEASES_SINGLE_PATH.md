# Releases and VPS disk policy — Lightworld Connect

## One canonical VPS path

**Only** `/home/lightworld/webapps/lightworld-connect` is an accepted
checkout/deployment path for this project. The GitHub repository and releases
are the canonical source of code versions and tested package archives.
Do **not** create `lightworld-connect-v2`, `lightworld-connect-old`,
`lightworld-connect-releases`, timestamped sibling worktrees, local tarball
archives, rollback copies or per-release applications on the VPS.

Keep secure, untracked `.env.local` at the canonical checkout. Preserve Git
history, the entire `src` / `db` / `docs` / `tests` / `ops` tree and
external database/storage. Do not rely on the VPS for release retention.
Backup policy still applies independently to production databases and uploads
via their dedicated backup targets—**never delete necessary backups**.

## Development candidate versions — on GitHub only

The first candidate family is `v0.1.0-rc.N`. A tag must follow
`vMAJOR.MINOR.PATCH-rc.NUMBER` exactly, with positive N and version equal
to `package.json`. Stable tags without `-rc.N` are deliberately rejected
until external merchant, telecom and security approval is complete.

1. Merge or otherwise commit reviewed development changes in Git.
2. Confirm the `Foundation checks` workflows are green and worktree is
   clean; create a **lightweight** `v0.1.0-rc.1` Git tag on the intended
   reviewed commit and push the tag to GitHub.
3. On the tag, GitHub Actions repeats the same code-quality, Node 22 build,
   PostgreSQL 16 integration and HTTP checks. Only after both `quality`
   and `auth-integration` pass does the GitHub prerelease job download the
   generated demo archive, verify the archive's hash, manifest, source
   SHA and tag version, then publish the archive, hash and manifest in
   GitHub Releases with **prerelease** status.
4. GitHub Actions retains intermediate build artifacts for three days.
   GitHub Releases retains the named versioned candidate. Nothing is sent
   to or deployed on the VPS automatically.

The archive contains only the **development-demo-only** Next.js standalone
runtime with flags prohibiting live payment, eSIM dispatch, provisioning or
production usage. A GitHub prerelease is not a production deployment or
permission to run real services.

## Local disk cleanup (one project only)

**Current operational correction (2026-11-26): the canonical path is serving the restricted development demo via systemd, with its working directory inside `.next/standalone`. Do not run the cleanup apply command on this live path.** The following historical tool is for a verified *unserved* checkout only and removes only `node_modules/`,
`.next/`, and `tsconfig.tsbuildinfo` from this **exact** checkout:

```bash
cd /home/lightworld/webapps/lightworld-connect
node ops/prune-vps-build-cache.mjs           # dry run; changes nothing
node ops/prune-vps-build-cache.mjs --apply   # only when not serving
```

The cleanup refuses to apply if the Git worktree is dirty, the path differs,
a candidate is symlinked or tracked by Git, or another process has its
working directory within this checkout. It never removes source files,
credentials, uploads, PostgreSQL data, backups, Git metadata, other projects,
or release history. **Do not run against any actively deployed Next.js app**
as its runtime may depend on the local build and dependencies.

## Future production deployment (not enabled)

Restricted demo artifact deployment and rollback rehearsals exist; see the current execution backlog and runtime manifest for verified provenance. The demo is not a production service. Do not use the historical cleanup example as a cutover procedure.

When all operational, legal and payment gates are independently satisfied,
design a separately approved, audited **single-directory** cutover procedure
that validates the signed/versioned GitHub artifact, checks file paths and
hash, checks current rollback/recovery capability, pauses only this service,
and updates the canonical directory. Keep historical code and tarballs on
GitHub, not under sibling VPS release paths. Never blindly wipe an active
site or replace a production tree without a tested rollback and a backup
restore plan.

## Shared VPS cleanup boundaries

Other webapps have their own services, deployments, credentials and backup
policies; a Lightworld Connect cleanup must not remove them. Audit each
project's active process, web-server root, launch config, rollback pointer,
snapshot/backup retention, open files and release provenance **before** any
deletion. In particular, folders with `backup`, `release`, `research`,
`workspaces` or staging names are **not** automatically redundant.

### Verified cleanup audit (24 November 2026)

See [shared VPS storage cleanup audit](SHARED_VPS_STORAGE_AUDIT_2026-11-24.md)
for executed cache-only deletions, retained live release targets, and
post-cleanup service/disk verification. This record does not authorize
unattended cleanup of other projects.
