#!/usr/bin/env bash
# countries.sh — refresh semua negara dari WarEra (harian 03:00 UTC).
set -uo pipefail
source "$(dirname "$0")/lib.sh"

mapfile -t IDS < <(pg_get 'countries?select=country_id&order=name.asc&limit=250' | json_ids)
if ((${#IDS[@]} == 0)); then
  log "countries: tidak ada country_id dari PostgREST, skip"
  exit 1
fi

ok=0; fail=0
for id in "${IDS[@]}"; do
  if http_get "$BASE/api/tracker/country-refresh?countryId=${id}" 30 >/dev/null; then
    ok=$((ok + 1))
  else
    fail=$((fail + 1))
    log "countries: gagal countryId=${id}"
  fi
  sleep 0.7
done

log "countries: ok=${ok} fail=${fail} total=${#IDS[@]}"
((fail == 0)) || exit 1
