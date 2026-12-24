#!/usr/bin/env bash
# lib.sh — helper bersama untuk runner cron era.
# Dipakai oleh: contract-baseline.sh, bursa.sh, turnover.sh, market-tax.sh, countries.sh, daily-snapshot.sh
set -u

###
# Lifecycle helpers
###

load_db_env() {
  local env_file
  for env_file in "/opt/era/.env" /home/zxz/.bashrc /opt/era/.env.local; do
    [[ -f "$env_file" ]] && set -a && source "$env_file" && set +a && break
  done
  : "${DATABASE_URL:?Koneksi DB diperlukan}"
}

http_get() { # $1=url  $2=timeout detik
  curl -fsS --max-time "${2:-60}" "$1" 2>/dev/null
}

###
# Native SQL query helper (libpq)
###
pg_query_sh() {
  local sql="$1"
  local db_url="${DATABASE_URL}"
  if [[ -z "$sql" ]]; then
    log "pg_query_sh: no SQL provided"
    return 1
  fi
  if [[ -z "$db_url" ]]; then
    log "pg_query_sh: no DATABASE_URL"
    return 1
  fi
  psql -v ON_ERROR_STOP=1 "$db_url" -c "$sql"
}
