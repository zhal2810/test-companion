# Architecture

How a request moves through WarEra Companion. Keep this file in sync with `server.ts` and `scripts/`.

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
  └── DB access        → Native PostgreSQL (psycopg3/node-postgres)
                               │
                               ▼
                   PostgreSQL 15+, database "era"
```

| Port | Bound to | Process | Notes |
| --- | --- | --- | --- |
| 443 / 80 | public | nginx | TLS vhost for `warera-companion.web.id` |
| 3000 | `0.0.0.0` | `era-web` (Node) | Express + API + frontend static |
| 5432 | local | PostgreSQL 15+ | database `era` |

## Request lifecycle

1. nginx terminates TLS and proxies the whole origin to `era-web:3000`.
2. `server.ts` builds the Express app:
   - `/api/health` and the tracker/warera routes are inline Express handlers.
   - Database interaction is performed via native PostgreSQL drivers, not an HTTP proxy.
3. VPS production environments run as `node /opt/era/dist/server.cjs`.

## Cron / ingestion pipeline

All periodic work is systemd timers on the VPS. Runners in `/opt/era/scripts/cron/` interact directly with the database using standard shell tools (`psql`) or Python/psycopg3 scripts.

```text
era-*.timer → era-*.service → /usr/bin/bash /opt/era/scripts/cron/<name>.sh
                                      ├── http://127.0.0.1:3000/api/... (ingest)
                                      └── psql -d era (direct DB interaction)
```

## Frontend
- API calls use relative `/api/...` paths, resolving to the local Express backend.
- Production assets are in `/opt/era/dist`.
