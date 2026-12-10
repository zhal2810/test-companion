#!/usr/bin/env bash
# turnover.sh — ingest turnover item (tiap 5 menit).
set -uo pipefail
source "$(dirname "$0")/lib.sh"

mapfile -t ITEMS < <(get_item_codes)
if ((${#ITEMS[@]} == 0)); then
  log "turnover: daftar item kosong, skip"
  exit 1
fi

ok=0; fail=0
for it in "${ITEMS[@]}"; do
  if http_get "$BASE/api/tracker/item-turnover?itemCode=${it}&hours=24&pages=12" 120 >/dev/null; then
    ok=$((ok + 1))
  else
    fail=$((fail + 1))
    log "turnover: gagal item=${it}"
  fi
  sleep 0.8
done

log "turnover: ok=${ok} fail=${fail} total=${#ITEMS[@]}"
((fail == 0)) || exit 1
