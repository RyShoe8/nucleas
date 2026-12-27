#!/usr/bin/env bash
# Run on the Nucleas VPS. Leave the shared LiveKit server and Meetings online.
set -euo pipefail
cd "$(dirname "$0")"
test -s /etc/nucleas/media.env || { echo 'Configure /etc/nucleas/media.env first'; exit 1; }
curl -fsS --max-time 4 http://127.0.0.1:7880/ >/dev/null
docker compose -f media.compose.yml up -d --build --wait --wait-timeout 100
curl -fsS --max-time 4 http://127.0.0.1:8794/ >/dev/null
