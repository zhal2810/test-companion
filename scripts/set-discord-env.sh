#!/usr/bin/env bash
# set-discord-env.sh — isi kredensial Discord ke /opt/era/.env tanpa menampilkan
# nilainya di layar/terminal history.
#
# Pakai:
#   bash /opt/era/scripts/set-discord-env.sh
#
# Setelah selesai, jalankan:
#   sudo systemctl restart era-web
#
# Token tidak pernah ditulis ke chat/log. File .env tetap 0600 milik user.
set -euo pipefail

ENV_FILE="${ERA_ENV_FILE:-/opt/era/.env}"
[[ -f "$ENV_FILE" ]] || { echo "ERROR: $ENV_FILE tidak ada" >&2; exit 1; }

backup="${ENV_FILE}.bak.$(date +%Y%m%d-%H%M%S)"
cp -a "$ENV_FILE" "$backup"

prompt_secret() { # $1=label  $2=nama variabel
  local label="$1" var="$2" value=""
  read -r -s -p "${label}: " value
  echo
  printf -v "$var" '%s' "$value"
}

echo "Masukkan kredensial Discord (input tersembunyi, Enter untuk mempertahankan nilai lama)."
echo

prompt_secret "DISCORD_PUBLIC_KEY (Developer Portal → General Information → Public Key)" DISCORD_PUBLIC_KEY
prompt_secret "DISCORD_APPLICATION_ID (General Information → Application ID)" DISCORD_APPLICATION_ID
prompt_secret "DISCORD_GUILD_ID (opsional; kosong = command global)" DISCORD_GUILD_ID
prompt_secret "DISCORD_TOKEN (Bot → Token; hanya untuk mendaftarkan slash command)" DISCORD_TOKEN
prompt_secret "DISCORD_SIGNAL_WEBHOOK_URL (webhook channel sinyal, opsional)" DISCORD_SIGNAL_WEBHOOK_URL

current() { grep -E "^$1=" "$ENV_FILE" | head -1 | cut -d= -f2- || true; }

# Nilai kosong = pertahankan yang lama.
DISCORD_PUBLIC_KEY="${DISCORD_PUBLIC_KEY:-$(current DISCORD_PUBLIC_KEY)}"
DISCORD_APPLICATION_ID="${DISCORD_APPLICATION_ID:-$(current DISCORD_APPLICATION_ID)}"
DISCORD_GUILD_ID="${DISCORD_GUILD_ID:-$(current DISCORD_GUILD_ID)}"
DISCORD_TOKEN="${DISCORD_TOKEN:-$(current DISCORD_TOKEN)}"
DISCORD_SIGNAL_WEBHOOK_URL="${DISCORD_SIGNAL_WEBHOOK_URL:-$(current DISCORD_SIGNAL_WEBHOOK_URL)}"

if [[ -z "$DISCORD_PUBLIC_KEY" || -z "$DISCORD_APPLICATION_ID" ]]; then
  echo "ERROR: DISCORD_PUBLIC_KEY dan DISCORD_APPLICATION_ID wajib diisi." >&2
  exit 1
fi

CRON_SECRET="$(current CRON_SECRET)"
if [[ -z "$CRON_SECRET" ]]; then
  CRON_SECRET="$(openssl rand -hex 24)"
  echo "CRON_SECRET baru dibuat otomatis."
fi

# Tulis ulang tanpa baris kunci yang kita kelola, lalu tambahkan nilai baru.
tmp="$(mktemp)"
grep -vE '^(DISCORD_PUBLIC_KEY|DISCORD_APPLICATION_ID|DISCORD_GUILD_ID|DISCORD_TOKEN|DISCORD_SIGNAL_WEBHOOK_URL|CRON_SECRET|COMPANION_BASE)=' "$ENV_FILE" > "$tmp" || true
{
  printf 'DISCORD_PUBLIC_KEY=%s\n' "$DISCORD_PUBLIC_KEY"
  printf 'DISCORD_APPLICATION_ID=%s\n' "$DISCORD_APPLICATION_ID"
  printf 'DISCORD_GUILD_ID=%s\n' "$DISCORD_GUILD_ID"
  printf 'DISCORD_TOKEN=%s\n' "$DISCORD_TOKEN"
  printf 'DISCORD_SIGNAL_WEBHOOK_URL=%s\n' "$DISCORD_SIGNAL_WEBHOOK_URL"
  printf 'CRON_SECRET=%s\n' "$CRON_SECRET"
  printf 'COMPANION_BASE=http://127.0.0.1:3000\n'
} >> "$tmp"

cat "$tmp" > "$ENV_FILE"
rm -f "$tmp"
chmod 600 "$ENV_FILE"

mask() { local v="$1"; if [[ ${#v} -le 8 ]]; then echo "****"; else echo "${v:0:4}…${v: -4}"; fi; }

echo
echo "== Ringkasan (disamarkan) =="
printf '  %-28s %s\n' DISCORD_PUBLIC_KEY "$(mask "$DISCORD_PUBLIC_KEY")"
printf '  %-28s %s\n' DISCORD_APPLICATION_ID "$(mask "$DISCORD_APPLICATION_ID")"
printf '  %-28s %s\n' DISCORD_GUILD_ID "${DISCORD_GUILD_ID:-（global）}"
printf '  %-28s %s\n' DISCORD_TOKEN "$(mask "$DISCORD_TOKEN")"
printf '  %-28s %s\n' DISCORD_SIGNAL_WEBHOOK_URL "$(mask "$DISCORD_SIGNAL_WEBHOOK_URL")"
printf '  %-28s %s\n' CRON_SECRET "$(mask "$CRON_SECRET")"
printf '  %-28s %s\n' COMPANION_BASE "http://127.0.0.1:3000"
echo
echo "Backup .env: $backup"
echo
echo "Langkah berikutnya:"
echo "  sudo systemctl restart era-web"
echo "  cd /opt/era && npm run discord:register   # daftarkan slash command"
