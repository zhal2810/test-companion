#!/usr/bin/env bash
# ammo-usage-daily.sh - scan battle aktif dan tulis pemakaian ammo harian (UTC).
set -uo pipefail
source "$(dirname "$0")/lib.sh"

PYTHON_BIN="${ERA_PYTHON:-python3}"
SCRIPT="/opt/era/scripts/ammo_usage_daily.py"

if [[ ! -f "$SCRIPT" ]]; then
  log "ammo-usage: script tidak ada: $SCRIPT"
  exit 1
fi

if ! "$PYTHON_BIN" "$SCRIPT" --max-pages 20; then
  log "ammo-usage: gagal"
  exit 1
fi
