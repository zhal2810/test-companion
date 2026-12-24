#!/usr/bin/env bash
# countries.sh — refresh semua negara dari WarEra (harian 03:00 UTC).
# Dua tahap: ambil semua, lalu ulangi yang gagal setelah cooldown agar
# gangguan sesaat / rate-limit tidak menggagalkan seluruh unit.
set -uo pipefail
source "$(dirname "$0")/lib.sh"
load_db_env

sql='SELECT country_id FROM countries ORDER BY name ASC LIMIT 250'
goods=$(pg_query_sh -c "SET role=era_service; $sql" 2>/dev/null) || { log "countries: gagal baca IDs"; exit 1; }
mapfile -t IDS < <(printf '%s' "$goods" | sed -n '/^[[:space:]]*$/!p')
if ((${#IDS[@]} == 0)); then
  log "countries: tidak ada country_id, skip"
  exit 1
fi

refresh() { # $1=countryId
  http_get "$BASE/api/tracker/country-refresh?countryId=${1}" 30 >/dev/null
}

ok=0
failed=()
for id in "${IDS[@]}"; do
  if refresh "$id"; then
    ok=$((ok + 1))
  else
    failed+=("$id")
  fi
  sleep 0.7
done
fail=${#failed[@]}

# Tahap 2: ulangi yang gagal setelah cooldown (rate-limit / blip biasanya pulih).
if ((${#failed[@]} > 0)); then
  log "countries: ${#failed[@]} gagal, retry setelah cooldown 30s"
  sleep 30
  still=()
  for id in "${failed[@]}"; do
    if refresh "$id"; then
      ok=$((ok + 1))
    else
      still+=("$id")
      log "countries: gagal countryId=${id}"
    fi
    sleep 1
  done
  fail=${#still[@]}
fi

log "countries: ok=${ok} fail=${fail} total=${#IDS[@]}"

# Hanya gagal total yang dianggap error; sebagian gagal cukup dicatat + dicoba ulang.
((ok > 0)) || exit 1
exit 0
