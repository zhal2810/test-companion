#!/usr/bin/env bash
# market-tax.sh — ingest pajak pasar untuk 10 negara populasi aktif terbesar (tiap 5 menit).
set -uo pipefail
source "$(dirname "$0")/lib.sh"
load_db_env

sql='SELECT country_id FROM countries ORDER BY active_population DESC NULLS LAST LIMIT 10'
ids_list=$(pg_query_sh -c "SET role=era_service; $sql" 2>/dev/null) || { log "market-tax: gagal baca IDs"; exit 1; }
mapfile -t IDS < <(printf '%s' "$ids_list" | sed -n '/^[[:space:]]*$/!p')
if ((${#IDS[@]} == 0)); then
  log "market-tax: tidak ada country_id, skip"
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
