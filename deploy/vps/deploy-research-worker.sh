#!/usr/bin/env bash
# Updates the research worker at /opt/nucleas-research from a `git archive` tar of the repository read on stdin.
# Installed on the VPS as /usr/local/bin/nucleas-research-deploy. GitHub Actions reaches it through an SSH key whose
# authorized_keys entry forces this command, so that key can do nothing else. The commit id comes from the SSH command.
# Usage by hand: git archive --format=tar <commit> | ssh nucleas-vps nucleas-research-deploy <full commit id>
set -euo pipefail
APP=/opt/nucleas-research
PREV=/opt/nucleas-research.prev
CONTAINER=nucleas-research-worker
IMAGE=nucleas-research-worker
WAIT_IDLE_SECONDS=${WAIT_IDLE_SECONDS:-2700}
COMMIT=${SSH_ORIGINAL_COMMAND:-${1:-}}
COMMIT=${COMMIT##* }
[[ $COMMIT =~ ^[0-9a-f]{40}$ ]] || { echo "Give the full commit id."; exit 2; }
exec 9>/run/lock/nucleas-research-deploy.lock
flock -n 9 || { echo "Another research worker deploy is running."; exit 75; }
if [[ $(cat "$APP/.deployed-commit" 2>/dev/null) == "$COMMIT" ]]; then cat >/dev/null; echo "Already on $COMMIT."; exit 0; fi

STAGE=$(mktemp -d /opt/nucleas-research.stage.XXXXXX)
trap 'rm -rf "$STAGE"' EXIT
tar -x -C "$STAGE"
[[ -f $STAGE/deploy/vps/research-worker.compose.yml ]] || { echo "The archive is not a Nucleas checkout."; exit 2; }
echo "$COMMIT" > "$STAGE/.deployed-commit"

# Build while the old worker keeps running. Keep the old image so a failed start can go back to it.
docker image inspect "$IMAGE:latest" >/dev/null 2>&1 && docker tag "$IMAGE:latest" "$IMAGE:previous"
docker compose -f "$STAGE/deploy/vps/research-worker.compose.yml" build

# Restart only between runs. A run that is still going after the wait keeps its worker; deploy again later.
active() { docker exec -i "$CONTAINER" node - status < "$APP/services/research-worker/dispatch-control.cjs" 2>/dev/null | grep -o '"active":[0-9]*' | cut -d: -f2; }
waited=0
while :; do
  count=$(active || true)
  [[ ${count:-0} == 0 ]] && break
  if (( waited >= WAIT_IDLE_SECONDS )); then echo "Still $count active run(s) after ${waited}s; the new image is built but not started. Deploy again later."; exit 75; fi
  echo "Waiting for $count active run(s) to finish..."; sleep 30; waited=$((waited + 30))
done

rm -rf "$PREV"
mv "$APP" "$PREV"
mv "$STAGE" "$APP"
trap - EXIT
cd "$APP"
docker compose -f deploy/vps/research-worker.compose.yml up -d --no-build

for _ in $(seq 1 20); do
  status=$(docker inspect -f '{{.State.Health.Status}}' "$CONTAINER" 2>/dev/null || echo missing)
  if [[ $status == healthy ]]; then echo "Research worker is healthy on $COMMIT."; exit 0; fi
  sleep 10
done

echo "The new worker did not become healthy ($status). Rolling back."
docker logs --tail 40 "$CONTAINER" 2>&1 | grep -v -i -E 'token|secret|password|key' || true
rm -rf "$APP.failed"; mv "$APP" "$APP.failed"; mv "$PREV" "$APP"
docker tag "$IMAGE:previous" "$IMAGE:latest"
cd "$APP" && docker compose -f deploy/vps/research-worker.compose.yml up -d --no-build
exit 1
