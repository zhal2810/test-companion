# Deploying to the VPS

Production runs as user `zxz` on a single VPS. Two directories matter:

| Path | Role | Git? |
| --- | --- | --- |
| `/home/zxz/era-repo` | Source checkout (edit here) | yes |
| `/opt/era` | Runtime dir: `dist/`, `scripts/`, `deploy/`, `migration/`, `node_modules/`, `.env` | **no** |

The runtime dir is not a git checkout. Anything the running system executes must physically
exist in `/opt/era`, even if the same file is tracked in the repo. `scripts/doctor.sh`
compares the two copies.

## What runs where

| Component | Unit | Command / path |
| --- | --- | --- |
| Web + API | `era-web.service` | `node /opt/era/dist/server.cjs`, cwd `/opt/era` |
| PostgREST | `postgrest-era.service` | `/usr/local/bin/postgrest /etc/postgrest/era.conf` |
| Database | `postgresql.service` | PostgreSQL 17, database `era` |
| Public TLS | nginx site `era` | `:443` → `127.0.0.1:3000` |
| Internal REST | nginx site `era-internal` | `127.0.0.1:3002` → `127.0.0.1:3001`, 64 MB body |
| Cron/ingest | `era-*.timer` | `/usr/bin/bash /opt/era/scripts/cron/*.sh` |

`era-web.service` loads `/opt/era/.env` via `EnvironmentFile`. Secrets are not in the repo.

## Prerequisites (one-time, already done on the current VPS)

- Node.js 26 + npm 11 (`.nvmrc`, `engines`).
- PostgreSQL 17 with database `era`, roles from `migration/era_roles.sql`.
- PostgREST binary at `/usr/local/bin/postgrest` and `/etc/postgrest/era.conf`.
- nginx sites `era` and `era-internal`.
- Swap file (see `scripts/setup-swap.sh`; provider limit = RAM size).

Bootstrap/recovery scripts:

| Script | Purpose |
| --- | --- |
| `migration/vps-bootstrap.sh` | Create/upgrade the `era` schema, extras, and indexes |
| `migration/vps-postgrest-setup.sh` | Install PostgREST, create the authenticator, write JWT key + config |
| `scripts/dump-supabase.sh` / `scripts/dump-db.sh` | Data-only dump from the old hosted DB |
| `scripts/restore-cutover.sh` | Backup, truncate, restore dumps, post-restore, verify counts |
| `scripts/fix-nginx-body-limit.sh` | Set `client_max_body_size 64m` on `era-internal` |
| `scripts/setup-swap.sh` | Configure `/swapfile` |
| `scripts/seed_countries.mjs` | Seed `countries` from the WarEra API |

Do not re-run bootstrap scripts blindly: they assume `/opt/era` is the cwd and some refuse to
overwrite existing config.

## Deploy the server

The normal path is `scripts/deploy-server.sh`. It bundles `server.ts` with esbuild, copies the
bundle to `/opt/era/dist`, restarts `era-web`, and waits for `/api/health`.

```bash
cd /home/zxz/era-repo
npm run lint                 # tsc --noEmit
bash scripts/deploy-server.sh
```

What the script does:

1. Checks `/home/zxz/era-repo/server.ts` and `/opt/era/dist` exist.
2. Symlinks `node_modules` to `/opt/era/node_modules` if the repo has none.
3. Builds in a temp dir:
   `esbuild server.ts --bundle --platform=node --format=cjs --packages=external --sourcemap`.
4. `node --check` on the bundle.
5. Backs up the old bundle to `/opt/era/dist/server.cjs.bak.<timestamp>`.
6. Copies `server.cjs` and `server.cjs.map` into `/opt/era/dist`.
7. `sudo systemctl restart era-web`, then polls `http://127.0.0.1:3000/api/health` for ~10s.

Override paths when needed:

```bash
ERA_SRC=/path/to/checkout ERA_DEST=/opt/era/dist bash scripts/deploy-server.sh
```

Manual verification:

```bash
systemctl status era-web
journalctl -u era-web -n 50
curl -fsS http://127.0.0.1:3000/api/health
```

## Deploy the frontend

The frontend is not part of `deploy-server.sh`. Build it and copy the static output into
`/opt/era/dist`, keeping the previous files for rollback.

```bash
cd /home/zxz/era-repo
npm run build:client

stamp=$(date +%Y%m%d-%H%M%S)
mkdir -p "/opt/era/dist.bak.frontend.$stamp"
cp -a /opt/era/dist/index.html /opt/era/dist/assets \
      /opt/era/dist/_redirects* "/opt/era/dist.bak.frontend.$stamp/"

cp -a dist/index.html dist/assets dist/favicon.svg dist/_redirects* /opt/era/dist/
```

Notes:

- `server.ts` serves `process.cwd()/dist`; because the service runs with cwd `/opt/era`, the
  target is `/opt/era/dist`.
- `index.html` references hashed `assets/index-*.js|css`. Copy the whole `assets/` directory;
  partial copies cause 404s. Old hashed files can stay or be pruned later.
- No restart is needed for static files, but hard-refresh the browser to drop cached HTML.
- `npm run build` builds both frontend and `dist/server.cjs`; deploy both if you used it.

## Sync cron runners and systemd units

The repo and `/opt/era` hold **two copies** of `scripts/cron/*` and `deploy/systemd/*`.
Editing only the repo does not change production. Sync both, then reinstall units:

```bash
cd /home/zxz/era-repo
cp -a scripts/cron/. /opt/era/scripts/cron/
cp -a deploy/systemd/. /opt/era/deploy/systemd/
chmod 0755 /opt/era/scripts/cron/*.sh

sudo bash /opt/era/scripts/install-timers.sh          # install + enable + start
sudo bash /opt/era/scripts/install-timers.sh --run-now
sudo bash /opt/era/scripts/install-timers.sh --uninstall
```

`install-timers.sh` reads units from `/opt/era/deploy/systemd` (hardcoded), copies them to
`/etc/systemd/system`, runs `daemon-reload`, and enables the timers. It does **not** read the
repo.

Check:

```bash
systemctl list-timers 'era-*' --all --no-pager
systemctl status era-bursa.timer
journalctl -u era-bursa -n 50
systemctl reset-failed era-bursa.service   # after fixing a failed service
```

### Timers

| Unit | Schedule | Runner | Target |
| --- | --- | --- | --- |
| `era-contract-baseline` | every 15 s | `contract-baseline.sh` | `/api/tracker/contract-baseline-ingest` → `contract_baseline*` |
| `era-bursa` | every 5 min | `bursa.sh` | `/api/tracker/bursa-ingest` → `bursa_candles`, `bursa_frontier` |
| `era-turnover` | every 5 min | `turnover.sh` | `/api/tracker/item-turnover` → `item_turnover*` |
| `era-market-tax` | every 5 min | `market-tax.sh` | `/api/tracker/market-tax` → `market_tx`, `seller_country`, `weekly_tax` |
| `era-countries` | daily 03:00 UTC | `countries.sh` | `/api/tracker/country-refresh` → `countries` |
| `era-daily-snapshot` | daily 17:00 UTC | `daily-snapshot.sh` | PostgREST → `country_snapshots` |
| `era-discord-signal` | every 30 min | `discord-signal.sh` | `/api/discord-signal` (needs `CRON_SECRET`) |
| `era-ingest-static` | every 15 min | `ingest-static.sh` | `/api/ingest/run` (static snapshots, termasuk OFF-catalog) |
| `era-ingest-monitor` | every 15 min | `ingest_monitor.py` | alert `ingest_runs` error / `dim_*` stale → journal + Discord |
| `era-ingest-ondemand` | every 30 s | `ingest-ondemand.sh` | `/api/ingest/run` (watchlist) |
| `era-ingest-prune` | daily 04:00 UTC | `ingest-prune.sh` | `/api/ingest/run` (retention, default 90 days) |
| `era-ammo-usage-daily` | every 30 s | `ammo-usage-daily.sh` | `scripts/ammo_usage_daily.py` (active battles) |
| `era-orderbook-ingest` | every 5 min | `orderbook-ingest.sh` | `scripts/orderbook_ingest.py` → orderbook snapshots |

The first run also uses `OnBootSec` offsets (90 s – 10 min) to avoid a boot-time stampede.

`era-ingest-paged` and `era-ingest-stream` were disabled on 2026-12-16: the catalog-driven
`era-ingest-runner`/`era-ingest-parser` and the dedicated user/party/MU sync timers cover them,
and the legacy paged crawl was the source of `factories` rows with empty `name`/`owner_id`.
`era-ingest-runner`/`era-ingest-parser` are installed manually from `/etc/systemd/system`, not by
`install-timers.sh`. To apply the monitor + disable the two legacy timers, run
`sudo bash /opt/era/scripts/apply-ingest-timer-changes.sh`.

## nginx

Public site `/etc/nginx/sites-available/era`:

- port 80 redirects to `https://www.warera-companion.web.id`;
- apex `warera-companion.web.id` redirects to `www`;
- `www` vhost proxies everything to `127.0.0.1:3000` with 120 s read/send timeouts.

Internal site `/etc/nginx/sites-available/era-internal`:

- listens on `127.0.0.1:3002`;
- `client_max_body_size 64m`;
- `location /rest/v1/` proxies to `127.0.0.1:3001/` and forwards `Authorization` and
  client headers.

Apply/reload:

```bash
sudo bash scripts/fix-nginx-body-limit.sh
sudo nginx -t && sudo systemctl reload nginx
```

Without the 64 MB limit, large `item_turnover_users` upserts fail with HTTP 413 (nginx logs,
not application logs).

## Database and PostgREST

- `/etc/postgrest/era.conf` is owned by `root:postgrest` and is not world-readable.
- `postgrest-era.service` runs as user `postgrest`, `ProtectSystem=strict`.
- The app's service key is `/opt/era/.postgrest-service-key` (mode 600). It is a JWT for role
  `era_service`; the same value is used as `SUPABASE_*_SERVICE_KEY` in `/opt/era/.env`.
- Cron runners read the key from `/opt/era/.postgrest-service-key` by default
  (`ERA_KEY_FILE` overrides it).

Health checks:

```bash
systemctl status postgrest-era postgresql
journalctl -u postgrest-era -n 50

KEY=$(cat /opt/era/.postgrest-service-key)
curl -fsS http://127.0.0.1:3002/rest/v1/countries?select=country_id\&limit=1 \
  -H "apikey: $KEY" -H "Authorization: Bearer $KEY"
```

## Rollback

| What | How |
| --- | --- |
| Server bundle | `cp -a /opt/era/dist/server.cjs.bak.<stamp> /opt/era/dist/server.cjs && sudo systemctl restart era-web` |
| Frontend | copy `index.html`/`assets` back from `/opt/era/dist.bak.frontend.<stamp>/` |
| Timer/unit | restore the previous file in `/opt/era/deploy/systemd`, rerun `install-timers.sh` |
| Source | `git -C /home/zxz/era-repo log --oneline`, then rebuild/redeploy |
| Failed unit state | `sudo systemctl reset-failed era-<name>.service` |

## Post-deploy checklist

```bash
bash scripts/doctor.sh                 # repo vs runtime drift + health
curl -fsS http://127.0.0.1:3000/api/health
systemctl is-active era-web postgrest-era postgresql nginx
systemctl list-timers 'era-*' --all --no-pager
journalctl -u era-web -n 30 --no-pager
```

## Known drift (verified 2026-12-14)

These were true when this document was written. Re-run `scripts/doctor.sh` before trusting
the list:

- `/opt/era/scripts/install-timers.sh` does not list `era-orderbook-ingest`, so that timer is
  **not installed**, even though its unit and runner exist in `/opt/era`.
- `/opt/era/scripts/register-discord-command.mjs` is older than the repo copy and lacks the
  `/usage` command. Re-run `npm run discord:register` from the synced copy after updating it.
- `/opt/era/deploy/systemd/era-ammo-usage-daily.service` starts with a UTF-8 BOM; the repo
  copy does not.
- `/opt/era/dist` frontend assets were built on 2026-12-11 while the repo `dist/` was rebuilt
  on 2026-12-14, i.e. the newer frontend had not been deployed.
- The repo `dist/server.cjs` and `/opt/era/dist/server.cjs` are different builds; compare
  timestamps before assuming the VPS runs the current source.
