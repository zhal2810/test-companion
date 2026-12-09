#!/usr/bin/env bash
# bursa.sh — ingest candle bursa untuk semua item (tiap 5 menit).
set -uo pipefail
source "$(dirname "$0")/lib.sh"

mapfile -t ITEMS < <(get_item_codes)
if ((${#ITEMS[@]} == 0)); then
  log "bursa: daftar item kosong, skip"
  exit 1
fi

ok=0; fail=0
for it in "${ITEMS[@]}"; do
  if http_get "$BASE/api/tracker/bursa-ingest?itemCode=${it}&pages=3" 90 >/dev/null; then
    ok=$((ok + 1))
  else
    fail=$((fail + 1))
    log "bursa: gagal item=${it}"
  fi
  sleep 0.8
done

log "bursa: ok=${ok} fail=${fail} total=${#ITEMS[@]}"
((fail == 0)) || exit 1
