#!/usr/bin/env bash
# restore-cutover.sh — restore data-only dump CORE + BIGDATA ke PostgreSQL lokal "era".
#
# Pakai di VPS:
#   cd /opt/era
#   sudo bash scripts/restore-cutover.sh          # akan minta konfirmasi
#   sudo bash scripts/restore-cutover.sh --yes    # tanpa konfirmasi
#
# Prasyarat:
#   - /opt/era/dump/core_data.sql      (pg_dump --data-only CORE)
#   - /opt/era/dump/bigdata_data.sql   (pg_dump --data-only BIGDATA)
#
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  exec sudo --preserve-env bash "$0" "$@"
fi

cd /opt/era

# Load env for psql actions
load_db_env

CORE=dump/core_data.sql
BIG=dump/bigdata_data.sql
POST_RESTORE=migration/era_post_restore.sql
YES=0
[[ "${1:-}" == "--yes" || "${1:-}" == "-y" ]] && YES=1

PSQL=(runuser -u postgres -- psql -v ON_ERROR_STOP=1 -d era)

fail() { echo "ERROR: $*" >&2; exit 1; }

[[ -s "$CORE" ]] || fail "tidak ada/empty: $CORE"
[[ -s "$BIG"  ]] || fail "tidak ada/empty: $BIG"
[[ -f "$POST_RESTORE" ]] || fail "tidak ada: $POST_RESTORE"

echo "== Dump yang akan di-restore =="
ls -lh "$CORE" "$BIG"
echo
echo "core  : $(head -n 3 "$CORE" | tr '\n' ' ')"
echo "bigdata: $(head -n 3 "$BIG" | tr '\n' ' ')"
echo

if [[ "$YES" -ne 1 ]]; then
  echo "PERINGATAN: semua tabel public di database 'era' akan DI-TRUNCATE dulu,"
  echo "lalu diisi dari dua dump di atas. Data lokal sekarang (seed 181 negara dll.) hilang."
  read -r -p "Lanjut? ketik 'yes': " ans
  [[ "$ans" == "yes" ]] || { echo "Dibatalkan."; exit 1; }
fi

# 1) Backup DB lokal saat ini (jaga-jaga).
STAMP=$(date +%Y%m%d-%H%M%S)
BACKUP="dump/era_pre_restore_${STAMP}.sql"
echo
echo "== [1/6] Backup DB lokal -> $BACKUP =="
# pg_dump berjalan sebagai postgres, tetapi file ditulis oleh shell root (redirection),
# supaya tidak kena "Permission denied" karena /opt/era/dump milik user zxz.
if ! runuser -u postgres -- pg_dump -d era --format=plain --no-owner --no-privileges -f - > "$BACKUP"; then
  rm -f "$BACKUP"
  fail "backup DB lokal gagal (lihat error di atas); restore dibatalkan."
fi
[[ -s "$BACKUP" ]] || fail "backup kosong: $BACKUP"
ls -lh "$BACKUP"

# 2) Truncate semua tabel public.
echo
echo "== [2/6] TRUNCATE semua tabel public =="
TABLES=$(runuser -u postgres -- psql -tA -d era -c \
  "select string_agg(format('%I.%I', schemaname, tablename), ', ') from pg_tables where schemaname='public';")
[[ -n "$TABLES" ]] || fail "tidak ada tabel public"
"${PSQL[@]}" \
  -c "SET lock_timeout = '60s';" \
  -c "TRUNCATE TABLE ${TABLES} RESTART IDENTITY CASCADE;"

# 3) Restore CORE lalu BIGDATA (FK trigger dimatikan selama load; data sudah konsisten).
echo
echo "== [3/6] Restore CORE + BIGDATA (session_replication_role=replica) =="
echo "    $CORE"
echo "    $BIG"
"${PSQL[@]}" \
  -c "SET session_replication_role = replica;" \
  -f "$CORE" \
  -f "$BIG" \
  -c "SET session_replication_role = origin;"

# 4) Post-restore (backfill week_start/is_foreign, set NOT NULL).
echo
echo "== [4/6] era_post_restore.sql =="
"${PSQL[@]}" -f "$POST_RESTORE"

# 5) Analyze + reload PostgREST schema cache.
echo
echo "== [5/6] ANALYZE + reload schema cache PostgREST =="
"${PSQL[@]}" -c "ANALYZE;" -c "NOTIFY pgrst, 'reload schema';"

# 6) Verifikasi jumlah baris hasil restore vs isi dump.
echo
echo "== [6/6] Verifikasi jumlah baris vs dump =="
EXPECTED="dump/.expected_rows.$$.txt"
awk '
  /^COPY public\./ { t=$2; sub(/^public\./, "", t); n=0; next }
  /^\\\.$/          { if (t != "") { print n, t; t="" } next }
  t != ""           { n++ }
' "$CORE" "$BIG" > "$EXPECTED"

mismatch=0; checked=0
while read -r exp tbl; do
  got=$("${PSQL[@]}" -tAc "select count(*) from public.\"${tbl}\";")
  checked=$((checked + 1))
  if [[ "$got" != "$exp" ]]; then
    echo "  MISMATCH  ${tbl}: dump=${exp}  db=${got}"
    mismatch=$((mismatch + 1))
  fi
done < "$EXPECTED"
rm -f "$EXPECTED"

if [[ "$mismatch" -eq 0 ]]; then
  echo "  OK: ${checked} tabel, semua jumlah baris sama dengan dump."
else
  echo "  PERINGATAN: ${mismatch}/${checked} tabel tidak cocok (lihat MISMATCH di atas)."
fi

echo
echo "== Ringkasan jumlah baris (perkiraan setelah ANALYZE) =="
"${PSQL[@]}" -P pager=off -c \
  "select relname as tabel, n_live_tup as baris
     from pg_stat_user_tables
    where schemaname='public'
    order by n_live_tup desc, relname;"

echo
echo "== Cek via PostgREST lokal =="
KEY=$(cat /opt/era/.postgrest-service-key 2>/dev/null || true)
if [[ -n "$KEY" ]]; then
  for t in countries factories regions wage_tx market_tx trading_tx; do
    code=$(curl -s -o /dev/null -w '%{http_code}' \
      -H "apikey: $KEY" -H "Authorization: Bearer $KEY" \
      "http://127.0.0.1:3002/rest/v1/${t}?select=*&limit=1" || true)
    echo "  ${t}: HTTP ${code}"
  done
else
  echo "  (skip: .postgrest-service-key tidak ada)"
fi

echo
echo "SELESAI. Backup pra-restore: $BACKUP"
