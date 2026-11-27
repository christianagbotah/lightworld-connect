#!/usr/bin/env bash
set -Eeuo pipefail
stage=preflight
trap 'rc=$?; echo "RADIUS lab failed at $stage (exit $rc)" >&2; for f in /tmp/lwc-config.log /tmp/lwc-radius.log /tmp/lwc-accept.log /tmp/lwc-reject.log /tmp/lwc-start.log /tmp/lwc-interim.log /tmp/lwc-stop.log; do if test -f "$f"; then echo "--- $f" >&2; tail -20 "$f" | sed -E "s/[a-fA-F0-9]{48}/[fixture-redacted]/g" >&2; fi; done; exit "$rc"' ERR
# Disposable container only. Report each failed condition without printing secrets.
die() { printf "RADIUS preflight refused: %s\n" "$1" >&2; exit 1; }
echo "RADIUS lab preflight starting"
[[ -f /.dockerenv ]] || die "Docker marker missing"
[[ -d /sys/class/net/lo ]] || die "loopback device missing"
interfaces=$(ip -o link show | awk -F": " "{print \$2}")
[[ "$interfaces" == lo ]] || die "expected exactly one loopback network interface"
[[ "$(id -u)" == 0 ]] || die "container user must be root"
config=/etc/freeradius/3.0
[[ -d "$config" ]] || die "FreeRADIUS configuration directory missing"
echo "RADIUS lab preflight passed"
stage=fixture_generation
echo "Generating ephemeral test fixtures"
secret=$(openssl rand -hex 24) || die "client fixture generation failed"
password=$(openssl rand -hex 24) || die "subscriber fixture generation failed"
bad_password=$(openssl rand -hex 24) || die "invalid-password fixture generation failed"
# Remove stock virtual servers and replace all RADIUS clients with one
# ephemeral loopback NAS. Nothing is inherited from a VPS or real gateway.
stage=virtual_server_setup
echo "Preparing disposable virtual server directory"
find "$config/sites-enabled" -mindepth 1 -maxdepth 1 -type l -delete || die "cannot remove stock virtual server links"
# Some distro image versions install regular config files, not symlinks.
# Preserve them outside the enabled directory in this disposable container.
mkdir -m 0700 /tmp/lwc-stock-sites
shopt -s nullglob dotglob
for entry in "$config/sites-enabled/"*; do
    [[ -f "$entry" && ! -L "$entry" ]] || die "unexpected stock virtual server entry type"
    mv -- "$entry" /tmp/lwc-stock-sites/ || die "cannot isolate stock virtual server"
done
shopt -u nullglob dotglob
[[ -z "$(ls -A "$config/sites-enabled")" ]] || die "enabled virtual server directory not empty"
echo "Stock virtual servers isolated"
stage=module_isolation
# The disposable PAP-only lab does not define an EAP Auth-Type.
# Isolate unused stock modules instead of modifying production authentication.
mkdir -m 0700 /tmp/lwc-stock-modules
shopt -s nullglob dotglob
for entry in "$config/mods-enabled/"*; do
    name=${entry##*/}
    case "$name" in files|pap|detail) continue ;; esac
    [[ -f "$entry" || -L "$entry" ]] || die "unexpected stock module entry type"
    mv -- "$entry" /tmp/lwc-stock-modules/ || die "cannot isolate unused stock module"
done
shopt -u nullglob dotglob
for module in files pap detail; do
    [[ -f "$config/mods-enabled/$module" ]] || die "required lab module missing"
done
echo "PAP, files and detail modules retained for isolated lab"
stage=client_configuration
cat > "$config/clients.conf" <<EOF
client lwc_ci_loopback {
    ipaddr = 127.0.0.1
    secret = $secret
    require_message_authenticator = yes
}
EOF
cat > "$config/mods-config/files/authorize" <<EOF
lwc-ci-subscriber Cleartext-Password := "$password"
    Session-Timeout := 3600,
    Acct-Interim-Interval := 60
EOF
cat > "$config/sites-enabled/lwc_ci" <<'EOF'
server lwc_ci {
    listen {
        type = auth
        ipaddr = 127.0.0.1
        port = 1812
    }
    listen {
        type = acct
        ipaddr = 127.0.0.1
        port = 1813
    }
    authorize {
        files
        pap
    }
    authenticate {
        Auth-Type PAP {
            pap
        }
    }
    accounting {
        detail
    }
}
EOF
stage=config_check
echo "Checking isolated FreeRADIUS configuration"
if freeradius -XC -l stdout -d "$config" >/tmp/lwc-config.log 2>&1; then
    echo "PASS: isolated configuration validation"
else
    rc=$?
    printf "FreeRADIUS configuration validation failed (exit %s)\n" "$rc" >&2
    # Random fixtures only, but never print credential-bearing debug lines.
    sed -E "s/[a-fA-F0-9]{48}/[fixture-redacted]/g" /tmp/lwc-config.log |
        grep -viE "secret|password|private.key" | tail -60 >&2 || true
    exit "$rc"
fi
stage=server_start
echo "Starting isolated FreeRADIUS server"
freeradius -f -l stdout -d "$config" >/tmp/lwc-radius.log 2>&1 &
pid=$!
cleanup() {
    # The server can drop to freerad while the restricted container lacks
    # CAP_KILL. Never wait indefinitely after a denied signal. PID 1 exits
    # the isolated namespace and Docker removes remaining processes.
    if kill "$pid" 2>/dev/null; then
        for attempt in 1 2 3 4 5; do
            kill -0 "$pid" 2>/dev/null || break
            sleep 0.2
        done
    fi
    echo "Disposable RADIUS lab shutdown bounded"
}
trap cleanup EXIT
for i in $(seq 1 30); do
    # The service drops privileges; kill -0 may return EPERM for a
    # running server. Check existence and the actual bound UDP sockets.
    [[ -d "/proc/$pid" ]] || die "RADIUS process exited before readiness"
    if ss -lun | grep -q '127.0.0.1:1812' && ss -lun | grep -q '127.0.0.1:1813'; then break; fi
    sleep 1
done
ss -lun | grep -q '127.0.0.1:1812'
ss -lun | grep -q '127.0.0.1:1813'
# radclient receives the secret via a private file, not its command line.
umask 077
printf '%s\n' "$secret" >/tmp/lwc-radius.secret
auth() {
    printf 'User-Name = "lwc-ci-subscriber"\nUser-Password = "%s"\nNAS-Identifier = "lwc-ci-nas"\nMessage-Authenticator = 0x00\n' "$1" |
        radclient -x -r 1 -t 3 -S /tmp/lwc-radius.secret 127.0.0.1:1812 auth
}
stage=authentication
auth "$password" >/tmp/lwc-accept.log 2>&1
grep -q 'Received Access-Accept' /tmp/lwc-accept.log
grep -q 'Session-Timeout = 3600' /tmp/lwc-accept.log
grep -q 'Acct-Interim-Interval = 60' /tmp/lwc-accept.log
auth "$bad_password" >/tmp/lwc-reject.log 2>&1 || true
grep -q 'Received Access-Reject' /tmp/lwc-reject.log
echo 'PASS: real FreeRADIUS Access-Accept, policy attributes and invalid-password Access-Reject'
account() {
    printf 'User-Name = "lwc-ci-subscriber"\nNAS-Identifier = "lwc-ci-nas"\nAcct-Session-Id = "lwc-ci-session-1"\nAcct-Status-Type = %s\nAcct-Session-Time = %s\nAcct-Input-Octets = %s\nAcct-Output-Octets = %s\nAcct-Input-Gigawords = %s\nMessage-Authenticator = 0x00\n' "$1" "$2" "$3" "$4" "$5" |
        radclient -x -r 1 -t 3 -S /tmp/lwc-radius.secret 127.0.0.1:1813 acct
}
stage=nas_credential_rejection
# Ephemeral incorrect NAS credential, used exclusively on isolated loopback.
# A response to a request signed with the wrong secret must never authorize.
openssl rand -hex 24 >/tmp/lwc-invalid-nas.secret
if printf "User-Name = \"lwc-ci-subscriber\"\nUser-Password = \"%s\"\nNAS-Identifier = \"lwc-ci-nas\"\nMessage-Authenticator = 0x00\n" "$password" |
    radclient -x -r 1 -t 2 -S /tmp/lwc-invalid-nas.secret 127.0.0.1:1812 auth >/tmp/lwc-invalid-nas.log 2>&1; then
    die "incorrect NAS credential unexpectedly accepted"
fi
if grep -q "Received Access-Accept" /tmp/lwc-invalid-nas.log; then
    die "incorrect NAS credential received Access-Accept"
fi
echo "PASS: incorrect NAS shared secret cannot authenticate"
stage=accounting
account Start 0 0 0 0 >/tmp/lwc-start.log 2>&1
account Interim-Update 60 100 200 1 >/tmp/lwc-interim.log 2>&1
account Stop 120 300 400 1 >/tmp/lwc-stop.log 2>&1
for phase in start interim stop; do grep -q 'Received Accounting-Response' "/tmp/lwc-$phase.log"; done
# Require the actual server-side accounting log, not only client ACKs.
stage=server_records
python3 - <<'CHECK'
from pathlib import Path
root=Path('/var/log/freeradius/radacct')
records='\n'.join(p.read_text(errors='replace') for p in root.rglob('detail*') if p.is_file())
for status in ['Start','Interim-Update','Stop']:
    assert f'Acct-Status-Type = {status}' in records, status
assert 'lwc-ci-session-1' in records
assert 'Acct-Input-Gigawords = 1' in records
assert 'Acct-Input-Octets = 300' in records
assert 'Acct-Output-Octets = 400' in records
print('PASS: actual server accounting records include Start, Interim, Stop and gigaword counters')
CHECK
echo 'Lab only: no customer access, commercial entitlement, billing or physical NAS tested.'
