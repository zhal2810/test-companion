#!/usr/bin/env bash
set -euo pipefail

cd /opt/era

if [ -f /etc/postgrest/era.conf ]; then
  echo "ERROR: /etc/postgrest/era.conf sudah ada. Script ini tidak menimpa config." >&2
  echo "Hapus/rename config lama dulu kalau memang ingin generate ulang." >&2
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: node tidak ditemukan." >&2
  exit 1
fi

if ! command -v curl >/dev/null 2>&1; then
  sudo apt-get update
  sudo apt-get install -y curl
fi

if ! command -v xz >/dev/null 2>&1; then
  sudo apt-get install -y xz-utils
fi

if ! command -v postgrest >/dev/null 2>&1; then
  tmp="$(mktemp -d)"
  curl -fL https://github.com/PostgREST/postgrest/releases/download/v16.7/postgrest-v16.7-linux-static-x86-64.tar.xz \
    -o "$tmp/postgrest.tar.xz"
  tar -xJf "$tmp/postgrest.tar.xz" -C "$tmp"
  sudo install -m 0755 "$tmp/postgrest" /usr/local/bin/postgrest
  rm -rf "$tmp"
fi

postgrest --version

DB_PASS="$(openssl rand -hex 32)"
JWT_SECRET="$(openssl rand -hex 32)"
SERVICE_JWT="$(node -e '
const crypto = require("crypto");
const secret = process.argv[1];
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
const header = b64({ alg: "HS256", typ: "JWT" });
const payload = b64({ role: "era_service", iss: "era", iat: now, exp: now + 315360000 });
const sig = crypto.createHmac("sha256", secret).update(header + "." + payload).digest("base64url");
console.log(header + "." + payload + "." + sig);
' "$JWT_SECRET")"

printf '%s' "$SERVICE_JWT" > /opt/era/.postgrest-service-key
chmod 600 /opt/era/.postgrest-service-key

sudo -u postgres psql -d era -v ON_ERROR_STOP=1 \
  -c "ALTER ROLE era_authenticator WITH PASSWORD '$DB_PASS';"

PGPASSWORD="$DB_PASS" psql -h 127.0.0.1 -U era_authenticator -d era \
  -v ON_ERROR_STOP=1 -c "select current_user;"

sudo mkdir -p /etc/postgrest
sudo tee /etc/postgrest/era.conf >/dev/null <<EOF
db-uri = "postgres://era_authenticator:${DB_PASS}@127.0.0.1:5432/era"
db-schemas = "public"
db-anon-role = "era_anon"
jwt-secret = "${JWT_SECRET}"
server-host = "127.0.0.1"
server-port = 3001
db-pool = 10
EOF

if ! id postgrest >/dev/null 2>&1; then
  sudo useradd --system --no-create-home --shell /usr/sbin/nologin postgrest
fi
sudo chown root:postgrest /etc/postgrest/era.conf
sudo chmod 640 /etc/postgrest/era.conf

sudo tee /etc/systemd/system/postgrest-era.service >/dev/null <<'EOF'
[Unit]
Description=PostgREST era
After=network.target postgresql.service
Requires=postgresql.service

[Service]
Type=simple
User=postgrest
Group=postgrest
ExecStart=/usr/local/bin/postgrest /etc/postgrest/era.conf
Restart=always
RestartSec=2
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadOnlyPaths=/etc/postgrest

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now postgrest-era
sleep 1
sudo systemctl --no-pager --full status postgrest-era || true

sudo tee /etc/nginx/sites-available/era-internal >/dev/null <<'EOF'
server {
    listen 127.0.0.1:3002;
    server_name _;

    location /rest/v1/ {
        proxy_pass http://127.0.0.1:3001/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Authorization $http_authorization;
        proxy_set_header Connection "";
        proxy_buffering off;
    }
}
EOF

sudo ln -sf /etc/nginx/sites-available/era-internal /etc/nginx/sites-enabled/era-internal
sudo nginx -t
sudo systemctl reload nginx

echo
echo "Test PostgREST langsung:"
curl -fsS -H "Authorization: Bearer $(cat /opt/era/.postgrest-service-key)" \
  "http://127.0.0.1:3001/countries?select=id&limit=1"
echo
echo "Test PostgREST via Nginx internal:"
curl -fsS -H "Authorization: Bearer $(cat /opt/era/.postgrest-service-key)" \
  "http://127.0.0.1:3002/rest/v1/countries?select=id&limit=1"
echo
