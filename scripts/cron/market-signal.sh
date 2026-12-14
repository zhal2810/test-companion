#!/usr/bin/env bash
# market-signal.sh - hitung signal market food+ammo.
set -uo pipefail
source "$(dirname "$0")/lib.sh"

PYTHON_BIN="${ERA_PYTHON:-python3}"
SCRIPT="/opt/era/scripts/market_signal_food_ammo.py"

if [[ ! -f "$SCRIPT" ]]; then
  log "market-signal: script tidak ada: $SCRIPT"
  exit 1
fi

if ! "$PYTHON_BIN" "$SCRIPT"; then
  log "market-signal: gagal"
  exit 1
fi
