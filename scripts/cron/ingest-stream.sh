#!/usr/bin/env bash
# ingest-stream.sh — incremental streams (battles/transactions/events/donations)
# lalu refresh extract ranking untuk Top Damage Today.
set -uo pipefail
source "$(dirname "$0")/lib.sh"

TOKEN_FILE="${ERA_INGEST_TOKEN_FILE:-/opt/era/.ingest-token}"

token=$(cat "$TOKEN_FILE" 2>/dev/null) || true
if [[ -z "${token:-}" ]]; then
  log "ingest(stream): token tidak terbaca ($TOKEN_FILE)"
  exit 1
fi

run_tier() { # $1=tier  -> sets code
  local tier="$1"
  code=$(curl -sS -o "/tmp/era-ingest-${tier}.out" -w '%{http_code}' --max-time 600 \
    -X POST -H "X-Ingest-Token: $token" -H "Content-Type: application/json" \
    --data "{\"tier\":\"${tier}\"}" \
    "$BASE/api/ingest/run" 2>/dev/null) || code=000
}

run_tier "stream"
if [[ "${code}" != 2* ]]; then
  log "ingest(stream): gagal http=$code $(head -c 300 /tmp/era-ingest-stream.out 2>/dev/null)"
  exit 1
fi
log "ingest(stream): ok http=$code"

# Battle ranking extracts feed Top Damage Today. Only battles whose last
# capture is older than ~10 minutes are re-fetched, so this is cheap on the
# 2-minute stream cadence and effectively refreshes every ~10 minutes.
run_tier "damage"
if [[ "${code}" == 2* ]]; then
  log "ingest(damage): ok http=$code"
else
  log "ingest(damage): gagal http=$code $(head -c 300 /tmp/era-ingest-damage.out 2>/dev/null)"
fi
