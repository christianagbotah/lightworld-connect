#!/usr/bin/env bash
set -Eeuo pipefail
PG=/usr/local/apps/pgsql18/bin
SOCK=/run/lightworld-connect-pilot-pg
PORT=55449
DEST=/var/lib/pgsql/lightworld-connect-pilot-backups
[[ "$(id -un)" == postgres ]] || exit 21
[[ ! -L "$DEST" && -d "$DEST" ]] || exit 22
mapfile -t candidates < <(find "$DEST" -maxdepth 1 -type f -name 'lwc-pilot-*.dump' -printf '%f\n' | sort -r)
[[ ${#candidates[@]} -ge 1 ]] || exit 23
snapshot="$DEST/${candidates[0]}"
[[ -f "$snapshot" && ! -L "$snapshot" ]] || exit 24
"$PG/pg_restore" --list "$snapshot" > /dev/null
restore_db="lwc_restorecheck_$(date -u +%H%M%S)_$$"
[[ "$restore_db" =~ ^lwc_restorecheck_[0-9]+_[0-9]+$ ]] || exit 25
created=0
cleanup() {
  if [[ "$created" == 1 ]]; then
    "$PG/dropdb" --if-exists --force -h "$SOCK" -p "$PORT" -U postgres "$restore_db" >/dev/null 2>&1 || echo 'WARN temporary restore database cleanup incomplete'
  fi
}
trap cleanup EXIT
"$PG/createdb" -h "$SOCK" -p "$PORT" -U postgres -T template0 "$restore_db"
created=1
timeout 95 "$PG/pg_restore" --exit-on-error --no-owner --no-acl -h "$SOCK" -p "$PORT" -U postgres -d "$restore_db" "$snapshot" > /tmp/lwc-pilot-restore-stdout.out 2>/tmp/lwc-pilot-restore-stderr.out
migrated=$("$PG/psql" -X -A -t -q -v ON_ERROR_STOP=1 -h "$SOCK" -p "$PORT" -U postgres -d "$restore_db" -c "SELECT count(*) FROM public.connect_schema_migrations")
last=$("$PG/psql" -X -A -t -q -v ON_ERROR_STOP=1 -h "$SOCK" -p "$PORT" -U postgres -d "$restore_db" -c "SELECT max(version) FROM public.connect_schema_migrations")
idx=$("$PG/psql" -X -A -t -q -v ON_ERROR_STOP=1 -h "$SOCK" -p "$PORT" -U postgres -d "$restore_db" -c "SELECT to_regclass('public.orders_customer_created_id_desc_idx') IS NOT NULL")
[[ "$migrated" == 31 && "$last" == 0031_order_history_keyset_index && "$idx" == t ]] || { echo 'Restore schema validation failed'; exit 26; }
echo "RESTORE_DRILL_PASS: recovered $migrated migrations through $last; keyset index exists."
echo "Local compressed snapshot has been restore-tested; off-VPS backup still required."
