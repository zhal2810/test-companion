#!/usr/bin/env bash
# discord-signal.sh — kirim sinyal BUY/SELL otomatis ke Discord (tiap 30 menit).
set -uo pipefail
source "$(dirname "$0")/lib.sh"

SECRET="${CRON_SECRET:-}"
WEBHOOK="${DISCORD_SIGNAL_WEBHOOK_URL:-}"

# Fallback saat dijalankan manual (systemd memakai EnvironmentFile).
if [[ -z "$SECRET" || -z "$WEBHOOK" ]]; then
  if [[ -f /opt/era/.env ]]; then
    [[ -n "$SECRET" ]] || SECRET=$(grep -E '^CRON_SECRET=' /opt/era/.env | head -1 | cut -d= -f2-)
    [[ -n "$WEBHOOK" ]] || WEBHOOK=$(grep -E '^DISCORD_SIGNAL_WEBHOOK_URL=' /opt/era/.env | head -1 | cut -d= -f2-)
  fi
fi

if [[ -z "$SECRET" ]]; then
  log "discord-signal: CRON_SECRET belum diset, skip"
  exit 0
fi
if [[ -z "$WEBHOOK" ]]; then
  log "discord-signal: DISCORD_SIGNAL_WEBHOOK_URL belum diset, skip"
  exit 0
fi

out=$(curl -fsS --max-time 120 -X POST \
  -H "Content-Type: application/json" \
  -H "x-cron-secret: $SECRET" \
  -d '{}' \
  "$BASE/api/discord-signal" 2>&1) || {
  log "discord-signal: gagal: ${out:0:300}"
  exit 1
}

log "discord-signal: ${out:0:500}"
