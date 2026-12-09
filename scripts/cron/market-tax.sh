#!/usr/bin/env bash
# market-tax.sh — ingest pajak pasar untuk 10 negara populasi aktif terbesar (tiap 5 menit).
set -uo pipefail
source "$(dirname "$0")/lib.sh"

mapfile -t IDS < <(pg_get 'countries?select=country_id,active_population&order=active_population.desc.nullslast&limit=10' | json_ids)
if ((${#IDS[@]} == 0)); then
  log "market-tax: tidak ada country_id dari PostgREST, skip"
  exit 1
fi

ok=0; fail=0
for id in "${IDS[@]}"; do
  if http_get "$BASE/api/tracker/market-tax?countryId=${id}&pages=5" 120 >/dev/null; then
    ok=$((ok + 1))
  else
    fail=$((fail + 1))
    log "market-tax: gagal countryId=${id}"
  fi
  sleep 0.8
done

log "market-tax: ok=${ok} fail=${fail} total=${#IDS[@]}"
((fail == 0)) || exit 1
