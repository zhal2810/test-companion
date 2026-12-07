#!/usr/bin/env bash
# lib.sh — helper bersama untuk runner cron era.
# Dipakai oleh: contract-baseline.sh, bursa.sh, turnover.sh, market-tax.sh, countries.sh
set -u

BASE="${ERA_BASE:-http://127.0.0.1:3000}"
PG="${ERA_PG:-http://127.0.0.1:3002/rest/v1}"
KEY_FILE="${ERA_KEY_FILE:-/opt/era/.postgrest-service-key}"

log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*"; }

http_get() { # $1=url  $2=timeout detik
  curl -fsS --max-time "${2:-60}" "$1" 2>/dev/null
}

pg_get() { # $1=query string, mis. 'countries?select=country_id&limit=10'
  local key
  key=$(cat "$KEY_FILE") || return 1
  curl -fsS --max-time 20 \
    -H "apikey: $key" -H "Authorization: Bearer $key" \
    "$PG/$1" 2>/dev/null
}

json_items() { # baca JSON {data:{items:[...]}} atau {data:{prices:{...}}}
  python3 -c '
import sys, json
d = json.load(sys.stdin)
data = d.get("data") or {}
items = data.get("items") or list((data.get("prices") or {}).keys())
print("\n".join(items))
'
}

json_ids() { # baca array objek PostgREST -> country_id per baris
  python3 -c '
import sys, json
rows = json.load(sys.stdin)
print("\n".join(str(r["country_id"]) for r in rows if r.get("country_id")))
'
}

get_item_codes() {
  local out
  out=$(http_get "$BASE/api/tracker/bursa-ingest" 30) || out=""
  if [[ -n "$out" ]]; then
    printf '%s' "$out" | json_items
    return 0
  fi
  out=$(http_get "$BASE/api/tracker/prices" 30) || out=""
  if [[ -n "$out" ]]; then
    printf '%s' "$out" | json_items
    return 0
  fi
  return 1
}
