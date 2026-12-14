#!/usr/bin/env bash
# battle-sync.sh - sync battle aktif ke cache DB (share antar cron).
set -uo pipefail
source "$(dirname "$0")/lib.sh"

PYTHON_BIN="${ERA_PYTHON:-python3}"
SCRIPT="/opt/era/scripts/battle_sync.py"

if [[ ! -f "$SCRIPT" ]]; then
  log "battle-sync: script tidak ada: $SCRIPT"
  exit 1
fi

if ! "$PYTHON_BIN" "$SCRIPT"; then
  log "battle-sync: gagal"
  exit 1
fi
