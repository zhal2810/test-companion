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
load_db_env


RETENTION_DAYS="${SNAPSHOT_RETENTION_DAYS:-7}"
[[ "$RETENTION_DAYS" =~ ^[0-9]+$ ]] || RETENTION_DAYS=7


SEL='select=country_id,country_wealth,current_population,active_population,average_development,specialized_item,production_bonus&limit=250'
rows_pg=$(pg_query_sh -c "SELECT ${SEL%%?*}") || { log "snapshot: gagal baca countries"; exit 1; }

payload=$(printf '%s' "$rows_pg" | python3 -c '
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

# Prune older snapshots: DELETE country_snapshots WHERE captured_at >= today
pg_query_sh -c "SET role=era_service; DELETE FROM country_snapshots WHERE captured_at >= '$today'" || { log "snapshot: gagal hapus snapshot hari ini"; exit 1; }

# Insert: bulk insert JSON rows into country_snapshots
printf '%s' "$payload" | python3 -c '
import sys, json, psycopg
import os
try:
    conn = psycopg.connect(os.environ["DATABASE_URL"], autocommit=True, row_factory=psycopg.rows.dict_row)
    cur = conn.cursor()
    rows = json.load(sys.stdin)
    if len(rows):
        for r in rows:
            cur.execute("""
                    INSERT INTO public.country_snapshots
                        (country_id, captured_at, wealth, current_population, active_population,
                         average_development, specialized_item, production_bonus)
                    VALUES (%(country_id)s, %(captured_at)s, %(wealth)s, %(current_population)s,
                            %(active_population)s, %(average_development)s, %(specialized_item)s,
                            %(production_bonus)s)
                    ON CONFLICT (country_id, captured_at) DO NOTHING
                    RETURNING *
                    """, r)
        cur.close()
        conn.close()
        sys.stdout.write("INSERTED:%d\n" % len(rows))
    else:
        sys.stdout.write("EMPTY\n")
except Exception as e:
    sys.stderr.write("ERROR:%s\n" % str(e))
    sys.exit(1)
' | read -r type val || true
if [[ "$type" != "INSERTED" ]]; then
  log "snapshot: insert gagal (type=$type)"
  exit 1
fi

# Prune old snapshots
cutoff=$(python3 -c "import datetime; d=datetime.datetime.now(datetime.timezone.utc)-datetime.timedelta(days=$RETENTION_DAYS); print(d.isoformat().replace('+00:00','Z'))")
pg_query_sh -c "SET role=era_service; DELETE FROM country_snapshots WHERE captured_at < '$cutoff'" || log "snapshot: peringatan prune gagal"

log "snapshot: ok inserted=$count retention=${RETENTION_DAYS}d"
exit 0
