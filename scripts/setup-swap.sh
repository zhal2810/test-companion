#!/usr/bin/env bash
# setup-swap.sh — atur ulang /swapfile di VPS era.
#
# Aturan provider (lihat komentar /etc/fstab): total swap maksimal = ukuran RAM.
# Script ini otomatis membatasi target ke ukuran RAM (RAM 2 GB -> maks 2G),
# dan merapikan entri /etc/fstab yang duplikat.
#
# Pakai:
#   sudo bash scripts/setup-swap.sh          # target = ukuran RAM (maks sesuai aturan)
#   sudo bash scripts/setup-swap.sh 1G       # tetap 1 GB
#   sudo bash scripts/setup-swap.sh 2048M    # 2 GB
#
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  exec sudo bash "$0" "$@"
fi

fail() { echo "ERROR: $*" >&2; exit 1; }

FSTAB_RE='^[[:space:]]*/swapfile[[:space:]]'

ensure_fstab() {
  local count
  count=$(grep -cE "$FSTAB_RE" /etc/fstab 2>/dev/null || true)
  [[ -n "$count" ]] || count=0

  if (( count == 0 )); then
    cp -a /etc/fstab "/etc/fstab.bak.$(date +%Y%m%d-%H%M%S)"
    printf '/swapfile none swap sw 0 0\n' >> /etc/fstab
    echo "fstab: entri /swapfile ditambahkan (backup dibuat)"
  elif (( count > 1 )); then
    cp -a /etc/fstab "/etc/fstab.bak.$(date +%Y%m%d-%H%M%S)"
    awk -v re='^[[:space:]]*/swapfile[[:space:]]' '
      $0 ~ re { if (seen++) next }
      { print }
    ' /etc/fstab > /etc/.fstab.new
    cat /etc/.fstab.new > /etc/fstab
    rm -f /etc/.fstab.new
    echo "fstab: ${count} entri /swapfile -> dirapikan jadi 1 (backup dibuat)"
  else
    echo "fstab: entri /swapfile sudah benar (1 entri)"
  fi
}

RAM_MB=$(awk '/^MemTotal:/{printf "%d", $2/1024}' /proc/meminfo)
RAM_GB=$(( (RAM_MB + 1023) / 1024 ))
[[ "$RAM_GB" -ge 1 ]] || RAM_GB=1

SPEC="${1:-${RAM_GB}G}"
case "$SPEC" in
  *[Gg]) TARGET_MB=$(( ${SPEC%[Gg]} * 1024 )) ;;
  *[Mm]) TARGET_MB=${SPEC%[Mm]} ;;
  *[0-9]) TARGET_MB=$(( SPEC * 1024 )) ;;
  *) fail "format ukuran tidak dikenal: $SPEC (contoh: 1G, 2048M)" ;;
esac

MAX_MB=$(( RAM_GB * 1024 ))
if (( TARGET_MB > MAX_MB )); then
  echo "Target ${TARGET_MB}MB melebihi batas provider ${MAX_MB}MB (RAM ${RAM_MB}MB). Dibatasi ke ${MAX_MB}MB."
  TARGET_MB=$MAX_MB
fi
[[ "$TARGET_MB" -ge 512 ]] || fail "target swap terlalu kecil (<512MB)"

CUR_MB=0
if swapon --show=NAME,SIZE --bytes --noheadings 2>/dev/null | awk '$1=="/swapfile"{found=1} END{exit !found}'; then
  CUR_MB=$(swapon --show=NAME,SIZE --bytes --noheadings 2>/dev/null | awk '$1=="/swapfile"{printf "%d", $2/1048576}')
fi

echo "RAM=${RAM_MB}MB | swap sekarang=${CUR_MB}MB | target=${TARGET_MB}MB"

if [[ "$CUR_MB" == "$TARGET_MB" ]]; then
  echo "Swap sudah sesuai target, tidak perlu membuat ulang."
  ensure_fstab
  echo
  swapon --show
  free -h
  echo
  echo "SELESAI."
  exit 0
fi

USED_MB=$(free -m | awk '/^Swap:/{print $3}')
echo "Swap terpakai: ${USED_MB}MB (akan dikembalikan ke RAM saat swapoff)"

echo
echo "== [1/4] swapoff /swapfile =="
swapoff /swapfile 2>/dev/null || true

echo
echo "== [2/4] buat /swapfile ${TARGET_MB}MB =="
rm -f /swapfile
if ! fallocate -l "${TARGET_MB}M" /swapfile 2>/dev/null; then
  echo "fallocate gagal, pakai dd..."
  dd if=/dev/zero of=/swapfile bs=1M count="${TARGET_MB}" status=progress
fi
chown root:root /swapfile
chmod 600 /swapfile
mkswap /swapfile

echo
echo "== [3/4] swapon =="
swapon /swapfile

echo
echo "== [4/4] pastikan entri /etc/fstab =="
ensure_fstab

echo
echo "== Hasil =="
swapon --show
free -h
echo
echo "SELESAI."
