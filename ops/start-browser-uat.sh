#!/usr/bin/env bash
# Start only the standalone development build on loopback for CI browser UAT.
set -Eeuo pipefail
[[ "${NEXT_PUBLIC_DEMO_MODE:-}" == "true" ]] || { echo "Browser UAT requires demo mode"; exit 12; }
[[ "${PORT:-}" == "3105" && "${HOSTNAME:-}" == "127.0.0.1" ]] || { echo "Browser UAT must bind loopback port 3105"; exit 13; }
[[ ! -n "${DATABASE_URL:-}" && ! -n "${SMTP_PASSWORD:-}" ]] || { echo "Browser UAT must not have customer DB or SMTP credentials"; exit 14; }
[[ -f .next/standalone/server.js && -d .next/static ]] || { echo "Browser UAT requires a finished standalone build"; exit 15; }
mkdir -p .next/standalone/.next
cp -a .next/static .next/standalone/.next/static
cp -a public .next/standalone/public
exec node .next/standalone/server.js
