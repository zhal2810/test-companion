#!/usr/bin/env bash
# daily-snapshot.sh — snapshot harian public.country_snapshots dari tabel countries.
# Pengganti workflow GitHub Actions "daily-country-snapshot" (jadwal 17:00 UTC).
# Hanya butuh curl + python3 + PostgREST lokal (sama seperti cron era-* lain):
#   - baca `countries`
#   - hapus snapshot hari ini (idempoten bila dijalankan ulang)
#   - insert snapshot baru
#   - prune baris lebih tua dari SNAPSHOT_RETENTION_DAYS (default 7)
set -uo pipefail
source "$(dirname "$0")/lib.sh"

RETENTION_DAYS="${SNAPSHOT_RETENTION_DAYS:-7}"
[[ "$RETENTION_DAYS" =~ ^[0-9]+$ ]] || RETENTION_DAYS=7

key=$(cat "$KEY_FILE" 2>/dev/null) || true
if [[ -z "${key:-}" ]]; then
  log "snapshot: service key tidak terbaca ($KEY_FILE)"
  exit 1
fi

SEL='select=country_id,country_wealth,current_population,active_population,average_development,specialized_item,production_bonus&limit=250'
rows=$(pg_get "countries?$SEL") || { log "snapshot: gagal baca countries dari PostgREST"; exit 1; }

payload=$(printf '%s' "$rows" | python3 -c '
import sys, json, datetime

rows = json.load(sys.stdin)
now = datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z")

def num(v):
    if v is None or v == "":
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None

def integer(v):
    n = num(v)
    return None if n is None else int(n)

def txt(v):
    if v is None:
        return None
    s = str(v).strip()
    return s or None

out = []
for r in rows:
    cid = r.get("country_id")
    if not cid:
        continue
    out.append({
        "country_id": cid,
        "captured_at": now,
        "wealth": num(r.get("country_wealth")),
        "current_population": integer(r.get("current_population")),
        "active_population": integer(r.get("active_population")),
        "average_development": num(r.get("average_development")),
        "specialized_item": txt(r.get("specialized_item")),
        "production_bonus": num(r.get("production_bonus")),
    })

if not out:
    sys.stderr.write("no-valid-rows\n")
    sys.exit(3)

sys.stdout.write(json.dumps(out))
')
rc=$?
if (( rc != 0 )); then
  log "snapshot: tidak ada baris valid (rc=$rc), batal"
  exit 1
fi

count=$(printf '%s' "$payload" | python3 -c 'import sys, json; print(len(json.load(sys.stdin)))')
today=$(date -u +%FT00:00:00.000Z)

curl -fsS --max-time 30 -X DELETE \
  -H "apikey: $key" -H "Authorization: Bearer $key" -H "Prefer: return=minimal" \
  "$PG/country_snapshots?captured_at=gte.$today" >/dev/null \
  || { log "snapshot: gagal hapus snapshot hari ini"; exit 1; }

http_code=$(printf '%s' "$payload" | curl -sS -o /dev/null -w '%{http_code}' --max-time 90 -X POST \
  -H "apikey: $key" -H "Authorization: Bearer $key" \
  -H "Content-Type: application/json" -H "Prefer: return=minimal" \
  --data-binary @- "$PG/country_snapshots")
if [[ "$http_code" != 2* ]]; then
  log "snapshot: insert gagal http=$http_code"
  exit 1
fi

cutoff=$(python3 -c "import datetime; d=datetime.datetime.now(datetime.timezone.utc)-datetime.timedelta(days=$RETENTION_DAYS); print(d.isoformat().replace('+00:00','Z'))")
curl -fsS --max-time 30 -X DELETE \
  -H "apikey: $key" -H "Authorization: Bearer $key" -H "Prefer: return=minimal" \
  "$PG/country_snapshots?captured_at=lt.$cutoff" >/dev/null \
  || log "snapshot: peringatan prune gagal (data lama tetap ada)"

log "snapshot: ok inserted=$count retention=${RETENTION_DAYS}d"
exit 0
