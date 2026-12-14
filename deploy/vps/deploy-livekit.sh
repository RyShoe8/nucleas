#!/usr/bin/env bash
# Installs or updates the self-hosted LiveKit server for live-room calls.
# Usage (as root on the VPS, from this folder): LIVEKIT_KEY=... LIVEKIT_SECRET=... ./deploy-livekit.sh
# Then add the Caddy block from Caddyfile.example and set LIVEKIT_URL/API_KEY/API_SECRET in Vercel.
set -euo pipefail
cd "$(dirname "$0")"
install -d -m 700 /etc/nucleas
if [[ ! -f /etc/nucleas/livekit.env ]]; then
  : "${LIVEKIT_KEY:?set LIVEKIT_KEY}"; : "${LIVEKIT_SECRET:?set LIVEKIT_SECRET}"
  umask 077; printf 'LIVEKIT_KEYS=%s: %s\n' "$LIVEKIT_KEY" "$LIVEKIT_SECRET" > /etc/nucleas/livekit.env
fi
if command -v ufw >/dev/null && ufw status | grep -q active; then
  ufw allow 7881/tcp comment 'livekit tcp fallback'
  ufw allow 50000:60000/udp comment 'livekit media'
fi
docker compose -f livekit.compose.yml pull
docker compose -f livekit.compose.yml up -d
sleep 3
curl -fsS http://127.0.0.1:7880 >/dev/null && echo 'LiveKit is up on 127.0.0.1:7880'
