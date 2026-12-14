#!/usr/bin/env bash
# orderbook-ingest.sh - snapshot orderbook food+ammo ke Postgres.
set -uo pipefail
source "$(dirname "$0")/lib.sh"

PYTHON_BIN="${ERA_PYTHON:-python3}"
SCRIPT="/opt/era/scripts/orderbook_ingest.py"

if [[ ! -f "$SCRIPT" ]]; then
  log "orderbook: script tidak ada: $SCRIPT"
  exit 1
fi

if ! "$PYTHON_BIN" "$SCRIPT"; then
  log "orderbook: gagal"
  exit 1
fi
