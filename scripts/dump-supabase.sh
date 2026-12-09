#!/usr/bin/env bash
# dump-supabase.sh — ambil data-only dump dari Supabase CORE + BIGDATA.
#
# Pakai di VPS (sebagai user zxz, TIDAK perlu sudo):
#   cd /opt/era
#   bash scripts/dump-supabase.sh
#
# Alternatif tanpa prompt (mis. paste bermasalah): buat dulu file
#   /opt/era/.dump.env  (chmod 600) berisi:
#     CORE_DB_URL='postgresql://postgres.<ref>:<pass>@<host>:5432/postgres'
#     BIGDATA_DB_URL='postgresql://postgres.<ref>:<pass>@<host>:5432/postgres'
#   lalu jalankan: bash scripts/dump-supabase.sh
#
# Gunakan "Session pooler" Supabase, port 5432, user postgres.<project-ref>.
#
set -euo pipefail

cd /opt/era
mkdir -p dump

CHECK_ONLY=0
for arg in "$@"; do
  case "$arg" in
    --check) CHECK_ONLY=1 ;;
    -h|--help) sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "argumen tidak dikenal: $arg" >&2; exit 2 ;;
  esac
done

fail() { echo "ERROR: $*" >&2; exit 1; }

# Tampilkan error psql + petunjuk kalau jatuh ke unix socket (tanda URL kosong/salah).
pgfail() {
  local name="$1" out="$2"
  echo "--- output psql ($name) ---" >&2
  printf '%s\n' "$out" >&2
  echo "---------------------------" >&2
  if printf '%s' "$out" | grep -q 'on socket'; then
    echo "PETUNJUK: psql mencoba koneksi lewat unix socket LOKAL, artinya URL tidak terbaca" >&2
    echo "          (variabel kosong) sehingga psql jatuh ke default user Linux '$(id -un)'." >&2
    echo "          Isi ulang lewat /opt/era/.dump.env (lihat header script) atau ketik URL-nya." >&2
  fi
  fail "koneksi $name gagal (host/port/user/password? harus Session pooler :5432)"
}

clean() {
  # buang CR, spasi/newline di awal-akhir, dan tanda kutip pembungkus
  local v="$1"
  v="${v//$'\r'/}"
  v="$(printf '%s' "$v" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"
  v="${v#\'}"; v="${v%\'}"
  v="${v#\"}"; v="${v%\"}"
  printf '%s' "$v"
}

redact() {
  python3 - "$1" <<'PY'
import sys, urllib.parse as u
s = sys.argv[1]
p = u.urlparse(s)
host = p.hostname or '?'
port = p.port or 5432
user = p.username or '?'
db = (p.path or '/').lstrip('/') or '?'
print(f"{p.scheme}://{user}@{host}:{port}/{db}")
PY
}

check_url() {
  local name="$1" val="$2"
  [[ -n "$val" ]] || fail "$name kosong. Paste tidak terbaca — coba lagi, atau pakai /opt/era/.dump.env."
  case "$val" in
    postgres://*|postgresql://*) ;;
    *) fail "$name bukan URI postgresql://... . Nilai terbaca: ${val:0:20}... (len=${#val})" ;;
  esac
  [[ "$val" == *@* ]] || fail "$name tidak mengandung '@' (host/user tidak ada)"
}

# 1) Ambil kredensial: dari .dump.env bila ada, kalau tidak dari prompt.
ENVFILE="${DUMP_ENV_FILE:-/opt/era/.dump.env}"
if [[ -f "$ENVFILE" ]]; then
  echo "== Membaca kredensial dari $ENVFILE =="
  # shellcheck disable=SC1090
  source "$ENVFILE"
fi

if [[ -z "${CORE_DB_URL:-}" || -z "${BIGDATA_DB_URL:-}" ]]; then
  echo "Masukkan connection string (Session pooler, port 5432)."
  echo "Format: postgresql://postgres.<ref>:<password>@<host>:5432/postgres"
  echo "Paste pakai paste bawaan terminal (Ctrl+Shift+V / klik kanan), bukan paste OpenCode."
  echo
fi
if [[ -z "${CORE_DB_URL:-}" ]]; then
  read -rsp "CORE_DB_URL: " CORE_DB_URL || true; echo
fi
if [[ -z "${BIGDATA_DB_URL:-}" ]]; then
  read -rsp "BIGDATA_DB_URL: " BIGDATA_DB_URL || true; echo
fi

CORE_DB_URL="$(clean "${CORE_DB_URL:-}")"
BIGDATA_DB_URL="$(clean "${BIGDATA_DB_URL:-}")"

check_url CORE_DB_URL    "$CORE_DB_URL"
check_url BIGDATA_DB_URL "$BIGDATA_DB_URL"

echo
echo "Target:"
echo "  CORE    : $(redact "$CORE_DB_URL")"
echo "  BIGDATA : $(redact "$BIGDATA_DB_URL")"
echo

export PGCONNECT_TIMEOUT=20

echo "== Tes koneksi =="
out=$(psql "$CORE_DB_URL" -v ON_ERROR_STOP=1 -Atc "select current_database()||' / '||current_user;" 2>&1) \
  || pgfail CORE "$out"
echo "  CORE    OK -> $out"
out=$(psql "$BIGDATA_DB_URL" -v ON_ERROR_STOP=1 -Atc "select current_database()||' / '||current_user;" 2>&1) \
  || pgfail BIGDATA "$out"
echo "  BIGDATA OK -> $out"

if [[ "$CHECK_ONLY" -eq 1 ]]; then
  echo
  echo "(--check: koneksi OK, dump tidak dijalankan)"
  exit 0
fi

echo
echo "== Dump CORE =="
pg_dump "$CORE_DB_URL" \
  --data-only --schema=public --no-owner --no-privileges \
  --format=plain --file=dump/core_data.sql
ls -lh dump/core_data.sql

echo
echo "== Dump BIGDATA =="
pg_dump "$BIGDATA_DB_URL" \
  --data-only --schema=public --no-owner --no-privileges \
  --format=plain --file=dump/bigdata_data.sql
ls -lh dump/bigdata_data.sql

echo
echo "SELESAI. Lanjut restore dengan:"
echo "  sudo bash scripts/restore-cutover.sh"
