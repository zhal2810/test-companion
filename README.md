# WarEra Companion

Full-stack web app for WarEra: production planning, market intelligence, company analysis,
order book, country stats, and a combat/profit optimizer.

- **Frontend:** React 19 + Vite 8 + TypeScript 7 + Tailwind (`src/`)
- **Backend:** Express 5 in `server.ts` (serves `/api/*` and the built frontend)
- **Production data:** self-hosted PostgreSQL 17 + PostgREST on the VPS (no Supabase/D1)

> **Local development and the VPS are not the same environment.** Database, ports, and the
> deploy flow differ. Read [docs/LOCAL-VS-VPS.md](docs/LOCAL-VS-VPS.md) before touching
> production, and run `bash scripts/doctor.sh` when in doubt.

## Documentation

| File | What it covers |
| --- | --- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Request flow, ports, DB routing, API duplication, cron pipeline |
| [docs/DEPLOY-VPS.md](docs/DEPLOY-VPS.md) | Build/deploy steps, timers, nginx, Postgres/PostgREST, rollback |
| [docs/LOCAL-VS-VPS.md](docs/LOCAL-VS-VPS.md) | Side-by-side local vs VPS, "edit this file where?" recipes |
| [AGENTS.md](AGENTS.md) | Short verified guide for coding agents |
| [DEPLOY-CHANGES.md](DEPLOY-CHANGES.md) | History of the Supabase → local Postgres migration |

## Quick start (local)

Requirements: Node.js 26+ and npm 11+ (see `engines` in `package.json`).

```bash
npm install
npm run dev          # backend + Vite middleware on http://localhost:3000
```

`npm run dev` runs `tsx server.ts` and mounts Vite as middleware, so one terminal is enough.
Use `npm run dev:client` only if you want the standalone Vite dev server on port 5173
(for example when the backend runs elsewhere).

No `.env` is required for basic local work. Without DB credentials the server falls back to
`test_data/` CSVs and in-memory data (`NODE_ENV !== 'production'`). Copy `.env.example` to
`.env` only when you need real data, and **never point a local `.env` at the production
PostgREST**.

### Useful commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Express server + Vite middleware (`tsx server.ts`) |
| `npm run dev:client` | Standalone Vite dev server (port 5173) |
| `npm run lint` | TypeScript typecheck (`tsc --noEmit`) |
| `npm run build` | Build frontend (`dist/`) + bundle `server.ts` → `dist/server.cjs` |
| `npm run build:client` | Frontend only |
| `npm start` | Run the production bundle (`node dist/server.cjs`) |
| `npm run discord:register` | Register Discord slash commands |
| `npm run generate:card-bg` | Generate the Discord profile-card background |
| `bash scripts/doctor.sh` | Read-only health + repo/runtime drift check |

## Architecture at a glance

```text
Browser
  │ HTTPS 443
  ▼
nginx site "era" (warera-companion.web.id)
  │ proxy_pass
  ▼
era-web :3000            node /opt/era/dist/server.cjs
  ├── serves /opt/era/dist/{index.html,assets}   (process.cwd()/dist)
  └── /api/*  ──────────►  functions/api/_shared/db.ts
                              │ PostgREST over HTTP
                              ▼
                       nginx "era-internal" :3002  (client_max_body_size 64m)
                              │ /rest/v1/ → 127.0.0.1:3001
                              ▼
                       postgrest-era.service :3001
                              │
                              ▼
                       PostgreSQL 17, database "era"
```

Local dev is different: `tsx server.ts` on port 3000 with Vite middleware, and data comes
from `test_data/` or an in-memory store unless you configure a database.

## Repository layout

```text
.
├── server.ts                 Express 5 app: API routes, Discord mount, static/Vite serving
├── src/                      React frontend
│   ├── api/                  HTTP clients (apiClient.ts, trackerApi.ts, …)
│   ├── components/           UI panels, charts, tools, ui primitives
│   ├── core/                 errors, logger, result, validators
│   ├── data/                 game config, combat model, optimizers
│   ├── hooks/                React hooks
│   ├── i18n/                 translations + context
│   ├── services/             warera client, DB clients, optimizer services
│   └── utils/                formatting, FIFO, signals, test-data loader
├── functions/api/            Cloudflare-Pages-style handlers (also mounted in Express)
│   ├── _shared/              DB client, API2 client, week helpers, Discord helpers
│   ├── tracker/              market/tracker endpoints (~43 handlers)
│   ├── warera/               upstream WarEra proxy handlers
│   ├── market/, players/     public market/player handlers
│   ├── discord/ + discord-*  Discord cards, interactions, signal
│   └── express-mount.ts      mountDiscord() used by server.ts
├── scripts/                  Dev/ops utilities (many are VPS-only workflows)
│   ├── cron/                 Shell runners executed by systemd timers
│   │   └── lib.sh            shared BASE/PG/key helpers
│   ├── doctor.sh             health + repo/runtime drift report (read-only)
│   ├── deploy-server.sh      Build server.ts → /opt/era/dist + restart era-web
│   ├── install-timers.sh     Install deploy/systemd units into /etc/systemd/system
│   └── …                     dump/restore, Discord setup, imports, backfills
├── deploy/systemd/           Source of truth for era-*.service/.timer units
├── migration/                Production bootstrap SQL + scripts (Postgres `era`)
├── sql/                      Schema/migration SQL (renamed from supabase/)
├── d1/                       Legacy Cloudflare D1 SQL (not used in production)
├── dist/                     Build output (gitignored): frontend + server.cjs
├── AGENTS.md                 Agent-oriented cheat sheet
└── docs/                     Architecture, deploy, and local-vs-VPS docs
```

## Local vs VPS (summary)

| | Local | VPS production |
| --- | --- | --- |
| Source of truth | this git checkout | `/opt/era` (runtime, **not** a git repo) |
| Backend | `npm run dev` → `tsx server.ts` | `node dist/server.cjs` via `era-web.service` |
| Frontend | Vite middleware / `:5173` | static files in `/opt/era/dist`, nginx → `:3000` |
| Database | `test_data/` CSV or in-memory by default | PostgreSQL `era` via PostgREST `:3002` |
| Cron | none | 14 `era-*` timer definitions in `deploy/systemd` (13 currently installed — check `doctor.sh`) |
| nginx | not needed | public `:443` + internal `:3002` |
| Deploy | edit and reload | build → copy to `/opt/era/dist` → restart service |

Details and recipes: [docs/LOCAL-VS-VPS.md](docs/LOCAL-VS-VPS.md).

## "I want to change X" — where to edit

| Change | Edit | Also check |
| --- | --- | --- |
| API route behavior | `server.ts` **and** `functions/api/...` (many routes exist twice) | Put shared logic in `functions/api/_shared/` |
| Scheduled ingestion | `scripts/cron/*.sh` | Copy to `/opt/era/scripts/cron/`, then `install-timers.sh` |
| Timer schedule | `deploy/systemd/era-*.timer` | Copy to `/opt/era/deploy/systemd/`, then `install-timers.sh` |
| DB schema | `migration/*.sql` for prod, `sql/` for reference | Apply manually to Postgres `era` |
| Discord behavior | `functions/api/_shared/adminMonitor.ts`, `functions/api/discord*` | Reaches prod only via `mountDiscord()` in `server.ts` |
| Frontend only | `src/` | Rebuild client and copy to `/opt/era/dist` |

## Deploy quick reference

```bash
# Server only (fast path: esbuild + restart)
cd /home/zxz/era-repo
npm run lint
bash scripts/deploy-server.sh

# Frontend (manual copy; back up first)
npm run build:client
stamp=$(date +%Y%m%d-%H%M%S)
mkdir -p "/opt/era/dist.bak.frontend.$stamp"
cp -a /opt/era/dist/index.html /opt/era/dist/assets /opt/era/dist/_redirects* "/opt/era/dist.bak.frontend.$stamp/"
cp -a dist/index.html dist/assets dist/favicon.svg dist/_redirects* /opt/era/dist/

# Cron runners + systemd units (two copies exist: repo and runtime)
cp -a scripts/cron/. /opt/era/scripts/cron/
cp -a deploy/systemd/. /opt/era/deploy/systemd/
chmod 0755 /opt/era/scripts/cron/*.sh
sudo bash /opt/era/scripts/install-timers.sh
```

Verify: `bash scripts/doctor.sh`, `curl -fsS http://127.0.0.1:3000/api/health`,
`systemctl list-timers 'era-*'`, `journalctl -u era-web -n 50`.
Full steps and rollback: [docs/DEPLOY-VPS.md](docs/DEPLOY-VPS.md).

## Environment variables

Secrets live in `/opt/era/.env` on the VPS (gitignored) and in a local `.env` for dev.
Only names are listed here — see `.env.example` for the template.

| Group | Variables |
| --- | --- |
| WarEra API | `OWNER_API_TOKEN` |
| PostgREST / DB | `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `SUPABASE_CORE_*`, `SUPABASE_BIGDATA_*` |
| Server | `NODE_ENV`, `PORT`, `ALLOWED_ORIGINS`, `ALLOW_API_EGRESS` |
| Discord | `DISCORD_TOKEN`, `DISCORD_PUBLIC_KEY`, `DISCORD_APPLICATION_ID`, `DISCORD_GUILD_ID`, `DISCORD_SIGNAL_WEBHOOK_URL`, `COMPANION_BASE` |
| Cron/ingest | `CRON_SECRET`, `INGEST_TOKEN` |
| Frontend (optional) | `VITE_API_BASE`, `VITE_WARERA_TOKEN` (bundled into the browser — treat as public) |

Production `SUPABASE_*_URL` values point at `http://127.0.0.1:3002` and the service key is the
JWT from `/opt/era/.postgrest-service-key`. CORE and BIGDATA currently share the same database.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| API returns empty/fallback data | `echo $NODE_ENV`; production always prefers PostgREST |
| `era-web` not healthy | `systemctl status era-web`, `journalctl -u era-web -n 50` |
| Timer failed | `systemctl status era-<name>`, `journalctl -u era-<name> -n 50`, then `systemctl reset-failed era-<name>.service` |
| 413 on large upserts | nginx body limit: `sudo bash scripts/fix-nginx-body-limit.sh` |
| PostgREST down | `systemctl status postgrest-era`, `journalctl -u postgrest-era -n 50` |
| Changes "not applied" | You edited the repo but not `/opt/era` (or vice versa) — run `bash scripts/doctor.sh` |
| Frontend shows old assets | `/opt/era/dist` was not updated; compare `dist/assets/index-*.js` in both locations |

## License

ISC (per `package.json`). No standalone `LICENSE` file is present in this repository.
