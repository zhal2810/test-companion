#!/usr/bin/env bash
# ingest-paged.sh — crawl paginated collections (alliances/parties/mus/companies/users...)
set -uo pipefail
source "$(dirname "$0")/lib.sh"

TOKEN_FILE="${ERA_INGEST_TOKEN_FILE:-/opt/era/.ingest-token}"
tier="paged"

token=$(cat "$TOKEN_FILE" 2>/dev/null) || true
if [[ -z "${token:-}" ]]; then
  log "ingest(${tier}): token tidak terbaca ($TOKEN_FILE)"
  exit 1
fi

code=$(curl -sS -o /tmp/era-ingest-${tier}.out -w '%{http_code}' --max-time 3600 \
  -X POST -H "X-Ingest-Token: $token" -H "Content-Type: application/json" \
  --data "{\"tier\":\"${tier}\"}" \
  "$BASE/api/ingest/run" 2>/dev/null) || code=000

if [[ "${code}" == 2* ]]; then
  log "ingest(${tier}): ok http=$code"
  exit 0
fi

log "ingest(${tier}): gagal http=$code $(head -c 300 /tmp/era-ingest-${tier}.out 2>/dev/null)"
exit 1
