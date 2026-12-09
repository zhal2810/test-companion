#!/usr/bin/env bash
# fix-nginx-body-limit.sh — naikkan batas body nginx internal (:3002) agar upsert
# PostgREST yang besar (mis. item_turnover_users) tidak kena 413.
#
# Pakai:
#   sudo bash scripts/fix-nginx-body-limit.sh
#
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  exec sudo bash "$0" "$@"
fi

CONF=/etc/nginx/sites-available/era-internal
LIMIT="${1:-64m}"

[[ -f "$CONF" ]] || { echo "ERROR: tidak ada $CONF" >&2; exit 1; }
case "$LIMIT" in
  *[0-9][mMgGkK]) ;;
  *) echo "ERROR: format limit tidak valid: $LIMIT (contoh: 64m)" >&2; exit 1 ;;
esac
case "$LIMIT" in
  *[gG]) echo "PERINGATAN: limit $LIMIT sangat besar untuk VPS 2 GB" ;;
esac

cp -a "$CONF" "${CONF}.bak.$(date +%Y%m%d-%H%M%S)"

if grep -qE '^[[:space:]]*client_max_body_size[[:space:]]' "$CONF"; then
  sed -i -E "s#^[[:space:]]*client_max_body_size[[:space:]]+[^;]+;#    client_max_body_size ${LIMIT};#" "$CONF"
  echo "client_max_body_size diperbarui -> ${LIMIT}"
else
  sed -i -E "/^[[:space:]]*server_name[[:space:]]+_;?/a\\    client_max_body_size ${LIMIT};" "$CONF"
  echo "client_max_body_size ditambahkan -> ${LIMIT}"
fi

echo
echo "== nginx -t =="
nginx -t

echo
echo "== reload nginx =="
systemctl reload nginx
systemctl is-active nginx

echo
echo "== hasil konfigurasi =="
grep -nE 'client_max_body_size|proxy_pass|server_name' "$CONF"
echo
echo "SELESAI."
