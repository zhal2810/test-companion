#!/usr/bin/env bash
# apply-discord-deploy.sh — menerapkan semua langkah root untuk Phase 3 Discord.
#
# Pakai (WAJIB root):
#   sudo bash /opt/era/scripts/apply-discord-deploy.sh
#
# Yang dikerjakan:
#   1. Buat tabel state Discord (discord_signal_state, profile_snapshots).
#   2. Pasang/refresh unit systemd timer (termasuk era-discord-signal).
#   3. Restart era-web supaya kode server baru (route Discord) aktif.
#   4. Cek health API + akses tabel lewat PostgREST.
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "ERROR: jalankan dengan sudo." >&2
  exit 1
fi

echo "== 1/4 migrasi tabel state Discord =="
sudo -u postgres psql -v ON_ERROR_STOP=1 -d era \
  -f /opt/era/migration/discord_state.sql

echo
echo "== 2/4 pasang timer systemd =="
bash /opt/era/scripts/install-timers.sh

echo
echo "== 3/4 restart era-web =="
systemctl restart era-web
for i in $(seq 1 30); do
  if curl -fsS --max-time 2 http://127.0.0.1:3000/api/health >/dev/null 2>&1; then
    break
  fi
  sleep 0.5
done
if ! curl -fsS --max-time 3 http://127.0.0.1:3000/api/health >/dev/null 2>&1; then
  echo "ERROR: era-web tidak sehat. Cek: journalctl -u era-web -n 60" >&2
  exit 1
fi
echo "health: $(curl -fsS --max-time 3 http://127.0.0.1:3000/api/health)"

echo
echo "== 4/4 cek tabel lewat PostgREST =="
KEY="$(cat /opt/era/.postgrest-service-key)"
for t in discord_signal_state profile_snapshots; do
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 \
    -H "Authorization: Bearer $KEY" \
    "http://127.0.0.1:3002/$t?select=*&limit=1")
  echo "  $t: HTTP $code"
  [[ "$code" == "200" ]] || { echo "ERROR: tabel $t belum terbaca PostgREST." >&2; exit 1; }
done

echo
echo "Selesai. Route Discord aktif di era-web:"
echo "  POST /api/discord-interaction   (signature Discord)"
echo "  POST /api/discord-signal        (butuh header x-cron-secret)"
echo
echo "Langkah manual terakhir:"
echo "  1. Discord Developer Portal → General Information → Interactions Endpoint URL:"
echo "     https://www.warera-companion.web.id/api/discord-interaction"
echo "  2. Klik Save (Discord akan mengirim PING; harus lolos)."
