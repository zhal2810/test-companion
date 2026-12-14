# Architecture

How a request moves through WarEra Companion, which service owns what, and why some code
exists in two places. Keep this file in sync with `server.ts`, `deploy/systemd/`, and
`functions/api/_shared/db.ts` when the runtime changes.

## Production topology

```text
Internet
  │ 80  → redirect to https://www.warera-companion.web.id
  │ 443 TLS (nginx site "era")
  ▼
127.0.0.1:3000   era-web.service  = node /opt/era/dist/server.cjs   (user zxz)
  ├── GET /            → /opt/era/dist/index.html + hashed assets
  ├── GET /api/*       → inline Express routes in server.ts
  │                      or Express-mounted Pages handlers (Discord)
  └── DB access        → HTTP PostgREST using SUPABASE_* env
                              │
                              ▼
127.0.0.1:3002   nginx site "era-internal"  (client_max_body_size 64m)
  └── /rest/v1/  → proxy_pass 127.0.0.1:3001/
                              │
                              ▼
127.0.0.1:3001   postgrest-era.service  (/usr/local/bin/postgrest /etc/postgrest/era.conf)
                              │
                              ▼
                  PostgreSQL 17, database "era"
```

| Port | Bound to | Process | Notes |
| --- | --- | --- | --- |
| 443 / 80 | public | nginx | TLS vhost for `warera-companion.web.id` |
| 3000 | `0.0.0.0` | `era-web` (Node) | Express + API + frontend static |
| 3001 | `127.0.0.1` | `postgrest-era` | PostgREST itself |
| 3002 | `127.0.0.1` | nginx | `/rest/v1/` → PostgREST, larger body limit |
| 5432 | local | PostgreSQL 17 | database `era` |
| 5173 | local only | Vite | standalone dev client, not part of prod |

Why the extra nginx hop at 3002: PostgREST is exposed behind nginx so large upserts are not
rejected by the default 1 MB client body limit. Scripts and the app both use
`http://127.0.0.1:3002/rest/v1` as `SUPABASE_*_URL`.

## Request lifecycle

1. nginx terminates TLS and proxies the whole origin to `era-web:3000`.
2. `server.ts` builds the Express app:
   - `mountDiscord(app)` is registered **before** the global `express.json()` because Discord
     signatures need the raw body (`functions/api/express-mount.ts`).
   - `/api/health` and the tracker/warera routes are inline Express handlers.
   - In production (`NODE_ENV=production`) the app serves `path.join(process.cwd(), 'dist')`
     and falls back to `index.html` with `app.get('/{*splat}')` (Express 5 syntax).
   - In development it mounts Vite as middleware instead of serving `dist/`.
3. API handlers read data through `functions/api/_shared/db.ts` (fetch-based PostgREST
   client) or through the WarEra upstream layer (`_shared/upstream.ts`, `_shared/api2.ts`).
4. `process.cwd()` matters: `era-web.service` uses `WorkingDirectory=/opt/era`, so production
   static files are `/opt/era/dist`. Running `node dist/server.cjs` from another directory
   will serve the wrong `dist`.

## Data modes

| Mode | Trigger | Behaviour |
| --- | --- | --- |
| Local dev | `NODE_ENV !== 'production'` | Prefers seeded `test_data/` CSVs, otherwise in-memory store |
| Local prod-like | `NODE_ENV=production` + DB env | Uses PostgREST like production |
| VPS production | `NODE_ENV=production`, `SUPABASE_*` set | Always PostgREST; `test_data` only if `USE_TEST_DATA=true` |

WarEra API egress is gated by `ALLOW_API_EGRESS=true`. When disabled, reads go through the
DB cache only; ingest jobs and the VPS enable it.

## DB routing (core vs bigdata)

`functions/api/_shared/db.ts` maps a table to a project:

- `core` → `SUPABASE_CORE_URL` / `SUPABASE_CORE_SERVICE_KEY`
- `bigdata` → `SUPABASE_BIGDATA_URL` / `SUPABASE_BIGDATA_SERVICE_KEY`
- `legacy` → `SUPABASE_URL` / `SUPABASE_SERVICE_KEY`, falling back to core

`TABLE_PROJECT_MAP` + `getTableCreds(env, table)` choose the project per table. In production
both projects currently point at the same local database (`era`), so routing still works but
there is only one physical DB. When adding a table, decide whether the map needs an entry.

## Two API implementations (biggest gotcha)

Many endpoints exist twice:

| Location | Style | Reached from |
| --- | --- | --- |
| `server.ts` (inline `app.get/post`) | Express 5 | `era-web` in production |
| `functions/api/**/onRequest*` | Cloudflare Pages Functions | Pages-style handlers; Discord is explicitly mounted into Express |

Consequences:

- Change a route's behaviour in **both** places, or move the logic into
  `functions/api/_shared/*` and call it from both.
- `functions/api/tracker/*` and inline routes cover the same `/api/tracker/*` paths
  (bursa, turnover, market-tax, candles, …). A fix applied only to one copy will appear to
  work locally and silently do nothing on the VPS (or vice versa).
- Discord handlers (`discord-interaction.ts`, `discord-signal.ts`, `_shared/adminMonitor.ts`)
  reach production only because `mountDiscord()` imports and mounts them in `server.ts`.
  The Cloudflare Pages routes for those files are not used in production.

## Cron / ingestion pipeline

All periodic work is systemd timers on the VPS. A timer runs a shell runner in
`/opt/era/scripts/cron/`, which calls either the local API or PostgREST directly.

```text
era-*.timer → era-*.service → /usr/bin/bash /opt/era/scripts/cron/<name>.sh
                                     ├── http://127.0.0.1:3000/api/...   (ingest endpoints)
                                     └── http://127.0.0.1:3002/rest/v1   (direct DB reads)
```

`scripts/cron/lib.sh` defines the defaults: `ERA_BASE=http://127.0.0.1:3000`,
`ERA_PG=http://127.0.0.1:3002/rest/v1`, key file `/opt/era/.postgrest-service-key`.
Ingest runners additionally read `/opt/era/.ingest-token` and send `x-ingest-token`.

Schedules, endpoints, and the sync checklist are in [DEPLOY-VPS.md](DEPLOY-VPS.md).

## Frontend

- Router/pages live in `src/App.tsx` and `src/components/`.
- API calls use relative `/api/...` paths (`src/api/apiClient.ts`, `src/api/trackerApi.ts`),
  so the same bundle works locally and in production.
- Production files are built by Vite into `dist/` and copied to `/opt/era/dist`.
  `index.html` references hashed asset names; deploying only part of `assets/` causes 404s.
- Vite HMR can be disabled with `DISABLE_HMR=true` (used in some agent environments).

## Conventions worth knowing

- Week buckets are Monday 00:00 UTC; use the helpers in `functions/api/_shared/week.ts`
  and send UTC ISO strings to the DB.
- `sql/` is schema/reference SQL (renamed from `supabase/`); `migration/` holds production
  bootstrap/repair SQL; `d1/` is legacy Cloudflare D1 and is not used by the VPS.
- Secrets never reach the browser. `OWNER_API_TOKEN`, `SUPABASE_*_SERVICE_KEY`,
  `DISCORD_TOKEN`, `CRON_SECRET`, and `INGEST_TOKEN` exist only in `/opt/era/.env` or the
  local gitignored `.env`.
