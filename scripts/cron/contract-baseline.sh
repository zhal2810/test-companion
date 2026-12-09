#!/usr/bin/env bash
# contract-baseline.sh — dipanggil timer tiap 15 detik.
set -uo pipefail
source "$(dirname "$0")/lib.sh"

if ! http_get "$BASE/api/tracker/contract-baseline-ingest" 14 >/dev/null; then
  log "contract-baseline: gagal"
  exit 1
fi
