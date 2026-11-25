#!/usr/bin/env bash
set -Eeuo pipefail
# Lightworld Connect PILOT-only, localhost-only database backup.
# Never back up another database or retain unlimited local releases.
PG=/usr/local/apps/pgsql18/bin
SOCK=/run/lightworld-connect-pilot-pg
PORT=55449
NAME=lightworld_connect_pilot
DEST=/var/lib/pgsql/lightworld-connect-pilot-backups

[[ "$(id -un)" == postgres ]] || { echo "Only postgres OS user may run pilot backups"; exit 21; }
[[ -S "$SOCK/.s.PGSQL.$PORT" ]] || { echo "Isolated pilot socket missing"; exit 22; }
[[ ! -L "$DEST" ]] || exit 23
install -d -m 0700 "$DEST"
[[ "$(stat -c %U "$DEST")" == postgres ]] || exit 24
db=$("$PG/psql" -X -Atq -v ON_ERROR_STOP=1 -h "$SOCK" -p "$PORT" -U postgres -d "$NAME" -c 'SELECT current_database()')
[[ "$db" == "$NAME" ]] || { echo "Wrong target"; exit 25; }

stamp=$(date -u +'%Y%m%dT%H%M%SZ')
target="$DEST/lwc-pilot-$stamp.dump"
[[ ! -e "$target" && ! -L "$target" ]] || exit 26
partial=$(mktemp "$DEST/.pending-XXXXXX")
trap 'rm -f -- "$partial"' EXIT
timeout 75 "$PG/pg_dump" -h "$SOCK" -p "$PORT" -U postgres -d "$NAME" -Fc -Z 6 -f "$partial"
[[ -s "$partial" ]] || { echo "Empty backup"; exit 27; }
"$PG/pg_restore" --list "$partial" >/dev/null
chmod 0600 "$partial"
mv -n -- "$partial" "$target"
trap - EXIT

# Three local pilot snapshots maximum. Off-VPS backups are a separate launch gate.
mapfile -t files < <(find "$DEST" -mindepth 1 -maxdepth 1 -type f -name 'lwc-pilot-*.dump' -printf '%f\n' | sort -r)
if (( ${#files[@]} > 3 )); then
  for ((i=3;i<${#files[@]};i++)); do
    old="$DEST/${files[i]}"
    [[ -f "$old" && ! -L "$old" ]] && rm -- "$old"
  done
fi
printf 'Pilot-only PostgreSQL backup OK: filename=%s size_bytes=%s\n' "${target##*/}" "$(stat -c %s "$target")"
