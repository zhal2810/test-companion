#!/usr/bin/env bash
# apply-ingest-timer-changes.sh — pasang monitor ingest + matikan timer lama.
#
#   sudo bash /opt/era/scripts/apply-ingest-timer-changes.sh
#
# Membutuhkan sudo. Aman diulang (idempoten).
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  exec sudo bash "$0" "$@"
fi

SRC=/opt/era/deploy/systemd
for f in era-ingest-monitor.service era-ingest-monitor.timer; do
  [[ -f "$SRC/$f" ]] || { echo "ERROR: unit hilang: $SRC/$f" >&2; exit 1; }
done

echo "== Matikan timer stream & paged (digantikan runner + sync khusus) =="
systemctl disable --now era-ingest-stream.timer era-ingest-paged.timer 2>/dev/null || true
systemctl stop era-ingest-stream.service era-ingest-paged.service 2>/dev/null || true

echo "== Pasang era-ingest-monitor =="
install -m 0644 "$SRC/era-ingest-monitor.service" /etc/systemd/system/
install -m 0644 "$SRC/era-ingest-monitor.timer" /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now era-ingest-monitor.timer

echo "== Status =="
systemctl is-active era-ingest-monitor.timer
systemctl list-timers 'era-ingest-*' --all --no-pager
