#!/usr/bin/env bash
# Restricted demo artifact staging ONLY. No build, service restart, database
# migration, live symlink switch, provider activation, or deletion of releases.
set -Eeuo pipefail
umask 077
root=/home/lightworld/webapps/lightworld-connect
repo=christianagbotah/lightworld-connect
lock=/run/lock/lightworld-deploy/heavy-deploy.lock
gate=/etc/lightworld-connect/runtime-retention-gate.mjs
mode=${1:-audit}
tag=${2:-v0.1.0-rc.7}
[[ "$#" -le 2 && "$mode" =~ ^(audit|stage)$ ]] || { echo "Usage: $0 audit|stage [v0.1.0-rc.7]"; exit 2; }
# Only the exact candidate that passed the isolated recovery rehearsal.
[[ "$tag" == v0.1.0-rc.7 ]] || { echo "HOLD: candidate not on reviewed recovery allowlist"; exit 10; }
sha=479375941b1aadfee36e8ee44f255fc8be2d911c
recovery=45633791980
name="lightworld-connect-development-demo-only-${sha:0:12}.tar.gz"
[[ "$(id -u)" == 0 && -d "$root" && "$(realpath "$root")" == "$root" ]] || { echo "HOLD: canonical root/operator mismatch"; exit 10; }
[[ -f "$gate" && ! -L "$gate" && "$(stat -c '%u:%a' "$gate")" == 0:644 ]] || { echo "HOLD: trusted retention gate missing"; exit 10; }
exec 9>"$lock"
flock -n 9 || { echo "HOLD: shared deployment lock held"; exit 10; }
df -h /
node "$gate" prestage
release=$(gh release view "$tag" -R "$repo" --json isDraft,isPrerelease,assets)
jq -e --arg name "$name" '.isDraft == false and .isPrerelease == true and ([.assets[]|select(.name==$name)]|length)==1' <<< "$release" >/dev/null
bytes=$(jq -er --arg name "$name" '.assets[]|select(.name==$name)|.size' <<< "$release")
[[ "$bytes" =~ ^[0-9]+$ && "$bytes" -gt 0 && "$bytes" -le 104857600 ]] || { echo "HOLD: unexpected artifact size"; exit 10; }
/usr/local/sbin/lightworld-vps-capacity-check artifact "$(( (bytes+1048575)/1048576 ))"
ref=$(gh api "repos/$repo/git/ref/tags/$tag" --jq .object)
for depth in {1..5}; do
    kind=$(jq -r .type <<< "$ref")
    object_sha=$(jq -r .sha <<< "$ref")
    [[ "$kind" == commit ]] && break
    [[ "$kind" == tag && "$object_sha" =~ ^[0-9a-f]{40}$ ]] || exit 10
    ref=$(gh api "repos/$repo/git/tags/$object_sha" --jq .object)
done
[[ "$kind" == commit && "$object_sha" == "$sha" ]] || { echo "HOLD: release tag mismatch"; exit 10; }
gh run view "$recovery" -R "$repo" --json status,conclusion,jobs | jq -e --arg sha "$sha" '.status=="completed" and .conclusion=="success" and any(.jobs[]; (.name|contains($sha)) and .conclusion=="success")' >/dev/null
echo "PASS: release provenance, recovery, capacity and retention"
# Source-local status command is read-only. Fail closed if offsite recovery
# cannot be demonstrated. Never fabricate an acknowledgement.
if ! node "$root/ops/pilot-offsite.mjs" status; then
    echo "HOLD: independent encrypted offsite recovery is not verified"
    exit 10
fi
# Check the current service before making any filesystem changes.
systemctl is-active --quiet lightworld-connect-demo.service
for route in / /api/health /account; do
    curl -fsS --max-time 10 -o /dev/null "https://lightworldconnect.lightworldtech.com$route"
done
echo "PASS: current demo and backup prerequisites"
if [[ "$mode" == audit ]]; then echo "Audit only: no runtime changes"; exit 0; fi
# Staging remains intentionally disabled until this operator workflow has
# been reviewed and the RADIUS certification/cutover contract is complete.
echo "HOLD: staging and cutover not authorized by this preflight-only version"
exit 10
