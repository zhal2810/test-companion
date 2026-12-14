#!/usr/bin/env bash
# install-timers.sh — pasang timer systemd pengganti cron Database.
#
# Pakai:
#   sudo bash scripts/install-timers.sh              # pasang + enable timer
#   sudo bash scripts/install-timers.sh --run-now    # pasang + jalankan sekali sekarang
#   sudo bash scripts/install-timers.sh --uninstall  # lepas semua timer
#
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  exec sudo bash "$0" "$@"
fi

SRC=/opt/era/deploy/systemd
ACTION=install
RUN_NOW=0
for arg in "$@"; do
  case "$arg" in
    --run-now)   RUN_NOW=1 ;;
    --uninstall) ACTION=uninstall ;;
    -h|--help)   sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "argumen tidak dikenal: $arg" >&2; exit 2 ;;
  esac
done

SERVICES=(
  era-contract-baseline
  era-bursa
  era-turnover
  era-market-tax
  era-countries
  era-daily-snapshot
  era-discord-signal
  era-ingest-static
  era-ingest-paged
  era-ingest-stream
  era-ingest-ondemand
  era-ingest-prune
  era-ammo-usage-daily
  era-orderbook-ingest
  era-battle-damage
  era-battle-sync
  era-market-signal
)

if [[ "$ACTION" == uninstall ]]; then
  for s in "${SERVICES[@]}"; do
    systemctl disable --now "${s}.timer" 2>/dev/null || true
    systemctl stop "${s}.service" 2>/dev/null || true
    rm -f "/etc/systemd/system/${s}.service" "/etc/systemd/system/${s}.timer"
  done
  systemctl daemon-reload
  echo "Semua timer era-* dilepas."
  exit 0
fi

[[ -d "$SRC" ]] || { echo "ERROR: folder unit tidak ada: $SRC" >&2; exit 1; }

for s in "${SERVICES[@]}"; do
  for f in "$SRC/$s.service" "$SRC/$s.timer"; do
    [[ -f "$f" ]] || { echo "ERROR: unit hilang: $f" >&2; exit 1; }
  done
done

# Pastikan runner executable (dijalankan sebagai user zxz).
chmod 0755 /opt/era/scripts/cron/*.sh

echo "== Pasang unit ke /etc/systemd/system =="
for s in "${SERVICES[@]}"; do
  install -m 0644 "$SRC/$s.service" "/etc/systemd/system/$s.service"
  install -m 0644 "$SRC/$s.timer"   "/etc/systemd/system/$s.timer"
  echo "  $s.service / $s.timer"
done

echo
echo "== systemctl daemon-reload =="
systemctl daemon-reload

echo
echo "== enable + start timer =="
for s in "${SERVICES[@]}"; do
  systemctl enable --now "${s}.timer"
  echo "  ${s}.timer: $(systemctl is-active "${s}.timer")"
done

if (( RUN_NOW )); then
  echo
  echo "== jalankan sekali sekarang (background) =="
  for s in "${SERVICES[@]}"; do
    systemctl start --no-block "${s}.service"
    echo "  ${s}.service dimulai"
  done
fi

echo
echo "== Timer terpasang =="
systemctl list-timers --all 'era-*' --no-pager

cat <<'EOF'

Selesai. Perintah berguna:
  systemctl list-timers 'era-*'              # jadwal berikutnya
  journalctl -u era-bursa -n 50 --no-pager   # log runner
  journalctl -u era-market-tax -n 50         # log market-tax
  sudo bash scripts/install-timers.sh --uninstall
EOF
