# CI-built standalone development bundle — safety pilot

**Status: development-only / NOT authorized for production.** This pilot implements part of the shared VPS capacity directive in issue #2. It changes neither the running Lightworld Connect service nor any payment, router, eSIM, database, or customer entitlement. Do not call this a live artifact-based deployment.

## GitHub-first build

The normal PR quality job now runs locked npm ci, typecheck, unit tests and a Next.js **standalone** build with NEXT_PUBLIC_DEMO_MODE=true on an isolated GitHub runner. The job then packages only .next/standalone, .next/static and optional public/; it does **not** package the repository, migrations, development worktrees, uploaded files, .env*, .git, .ssh or credentials.

It publishes a GitHub Actions artifact (3-day retention) containing:
- lightworld-connect-development-demo-only-<12-hex-SHA>.tar.gz
- matching .tar.gz.sha256 and .tar.gz.manifest.json sidecars

The embedded RELEASE_MANIFEST.json records the exact 40-character source SHA and states productionAllowed=false, demoMode=true, paymentCaptureAllowed=false, networkActivationAllowed=false and esimDispatchAllowed=false. The packager rejects unsafe/external symlinks and special files; trusted Next.js dependency symlinks resolving entirely inside the checkout are dereferenced into ordinary files. It also rejects secret-like entries, a non-standalone build or inconsistent GITHUB_SHA. The verification step checks the archive digest, safe filenames, server/static payload, manifest, sidecar and expected commit; failures break CI.

**A checksum and manifest alone are not cryptographic proof of who built or uploaded an artifact.** Operators must separately verify the trusted GitHub repository, workflow/run conclusion, commit SHA, approval and original download source. Never use the same downloadable sidecars as a substitute for trusted artifact provenance or authorization.

## Verification (read-only)

After obtaining an artifact from the verified repository/run and extracting the *outer GitHub Actions artifact ZIP* to a private, non-served directory, use the script from the trusted matching source checkout:

    node ops/ci-artifact.mjs verify /path/to/lightworld-connect-development-demo-only-<12-hex-SHA>.tar.gz <exact-40-character-SHA>

The package command is intentionally restricted to NEXT_PUBLIC_DEMO_MODE=true. The verify command validates files but deliberately **does not extract the runtime tarball**, install dependencies, migrate, deploy or restart anything.

## Shared VPS controls

At the last baseline on 2026-11-21 the shared VPS root reported **90% usage, approximately 32 GiB available**. Before contemplating any *future* release:

1. Read /home/lightworld/AGENTS.md and /home/lightworld/SHARED_VPS_DEPLOYMENT_POLICY_20261121.md.
2. Run /usr/local/sbin/lightworld-vps-capacity-check inspect and df -h /. Use the build preflight before **any** discretionary VPS compile/install (exit 10 means HOLD). For a prebuilt archive, use artifact with its compressed size in MiB and respect a HOLD.
3. Inspect current systemd/PM2/Nginx service, release paths, process references and other agents' operations. Never compile a duplicate dependency tree on a disk-constrained live VPS to make this pilot pass.
4. A genuine future release requires a separate, reviewed production build **without demo mode**, trusted checksum/commit provenance, migration and external provider sign-offs, isolated environment secrets, health tests, atomic cutover and tested rollback.
5. Retain the active and at least one verified previous release. Prune only proven redundant generated *project-owned* files after reference checks; never delete databases, .env, customer/user files, pending orders, payments/refunds, audit data, backups, sources or another app's directory.

There is **no** automated VPS artifact downloader, deployment, garbage collector, migration, rollback switch or periodic timer in this pilot. The production readiness preflight remains authoritative and blocked until independent infrastructure, supplier, partner, compliance and recovery gates are completed.

## Acceptance evidence

- npm test includes tests/ci-artifact.test.mjs: path and secrets screening, SHA and manifest policy, positive synthetic archive verification, checksum tampering and wrong expected source.
- GitHub quality must pass package + verify and produce a bounded artifact.
- GitHub auth-integration must independently continue to pass its database, HTTP, email and sandbox-ledger suites.
- Issue #2 remains open until CI artifacts are verified in practice and a safe, approved cutover and rollback are demonstrated. A successful pilot is not proof of production readiness.
