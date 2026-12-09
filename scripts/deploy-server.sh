#!/usr/bin/env bash
# deploy-server.sh — build server.ts dari repo lalu pasang ke /opt/era/dist.
#
# Pakai:
#   bash /opt/era/scripts/deploy-server.sh
#
# Hanya bundel server yang di-build (client/dist tidak disentuh). Restart
# era-web butuh sudo, jadi script akan meminta password.
set -euo pipefail

SRC="${ERA_SRC:-/home/zxz/era-repo}"
DEST="${ERA_DEST:-/opt/era/dist}"

[[ -f "$SRC/server.ts" ]] || { echo "ERROR: $SRC/server.ts tidak ada" >&2; exit 1; }
[[ -d "$DEST" ]] || { echo "ERROR: $DEST tidak ada" >&2; exit 1; }

cd "$SRC"
if [[ ! -e node_modules ]]; then
  ln -s /opt/era/node_modules node_modules
fi

echo "== build server.ts =="
builddir="$(mktemp -d)"
trap 'rm -rf "$builddir"' EXIT
outfile="$builddir/server.cjs"

./node_modules/.bin/esbuild server.ts \
  --bundle --platform=node --format=cjs --packages=external --sourcemap \
  --outfile="$outfile"

node --check "$outfile"

backup="$DEST/server.cjs.bak.$(date +%Y%m%d-%H%M%S)"
cp -a "$DEST/server.cjs" "$backup"
echo "backup: $backup"

cp "$outfile" "$DEST/server.cjs"
[[ -f "$outfile.map" ]] && cp "$outfile.map" "$DEST/server.cjs.map"

echo "== restart era-web =="
sudo systemctl restart era-web

for i in $(seq 1 20); do
  if curl -fsS --max-time 2 http://127.0.0.1:3000/api/health >/dev/null 2>&1; then
    echo "health: OK"
    curl -fsS --max-time 5 http://127.0.0.1:3000/api/health; echo
    exit 0
  fi
  sleep 0.5
done

echo "ERROR: era-web tidak sehat setelah restart. Cek: journalctl -u era-web -n 50" >&2
exit 1
