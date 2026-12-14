#!/usr/bin/env bash
# battle-damage-ingest.sh - snapshot damage per round battle aktif.
set -uo pipefail
source "$(dirname "$0")/lib.sh"

PYTHON_BIN="${ERA_PYTHON:-python3}"
SCRIPT="/opt/era/scripts/battle_damage_ingest.py"

if [[ ! -f "$SCRIPT" ]]; then
  log "battle-damage: script tidak ada: $SCRIPT"
  exit 1
fi

if ! "$PYTHON_BIN" "$SCRIPT"; then
  log "battle-damage: gagal"
  exit 1
fi
