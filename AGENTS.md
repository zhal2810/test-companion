# AGENTS.md (repo guide for OpenCode/agents)
- panduan untuk agents semua doc dari api2 ada di sini https://github.com/WarEraProjects
## Purpose
High-signal, verified guidance. Trust executable sources (`package.json`, configs, `server.ts`, `scripts/`, systemd units) over prose/README.

## Docs
- `README.md` — overview, layout, quick start, deploy quick reference.
- `docs/ARCHITECTURE.md` — request flow, ports, DB routing, duplicate API implementations.
- `docs/DEPLOY-VPS.md` — server/frontend deploy, timers, nginx, Postgres/PostgREST, rollback.
- `docs/LOCAL-VS-VPS.md` — side-by-side environments and "edit this file where?" recipes.
- `bash scripts/doctor.sh` — read-only health + repo↔runtime drift check (exit 1 on drift).

## Stack (verified)
- Node 26 + npm 11 (`.nvmrc`, `engines`); CI `actions/setup-node` pins 26.
- Frontend: React 19 + Vite 8 + TS 7 + Tailwind (`vite.config.ts`, alias `@` -> `src`). TS is `strict`, `noEmit`, bundler resolution.
- Backend: Express 5 app in `server.ts` (run via `tsx`). Express 5 uses path-to-regexp v8: wildcard routes must be named (`/{*splat}`), `app.get('*')` throws.
- Game API: tRPC to `https://api2.warera.io` via `functions/api/_shared/api2.ts` (`callApi2`, `batchApi2`, `getOwnerToken`). Don't route new official calls through unofficial community proxies.

## Production vs dev (important)
Production runs on a **VPS as user `zxz`**, not on Cloudflare/Supabase:
- Runtime dir `/opt/era` holds `dist/`, `scripts/`, `deploy/systemd/`, `migration/`, `node_modules/`, `.env`. The git repo is a separate checkout (default `/home/zxz/era-repo`).
- DB is self-hosted **Postgres + PostgREST at `127.0.0.1:3002`** (prod `SUPABASE_URL` points there; migrated off hosted Supabase). D1 / Cloudflare Pages (`wrangler.toml`, `pages_build_output_dir`, binding `DB`) are legacy.
- Discord bot is **HTTP interactions handled inside `era-web`**, mounted by `mountDiscord(app)` (`functions/api/express-mount.ts`) in `server.ts`. No gateway. `COMPANION_BASE` defaults to `http://127.0.0.1:3000`.

## Deploy (VPS)
- App: from repo run `bash scripts/deploy-server.sh` -> esbuild bundles `server.ts` to `/opt/era/dist/server.cjs`, then `sudo systemctl restart era-web`. Honors `ERA_SRC`/`ERA_DEST`.
- Frontend: **not** part of `deploy-server.sh`. `npm run build:client`, back up `/opt/era/dist/{index.html,assets}`, then copy `dist/index.html dist/assets dist/favicon.svg dist/_redirects*` to `/opt/era/dist`. See `docs/DEPLOY-VPS.md`.
- Cron: systemd timers in `deploy/systemd/era-*.{service,timer}` -> installed to `/etc/systemd/system` by `scripts/install-timers.sh` (reads units/scripts from `/opt/era/...`, runs as `zxz`). Timers: contract-baseline, bursa, turnover, market-tax, countries, daily-snapshot, discord-signal, ingest-{static,paged,stream,ondemand,prune}, ammo-usage-daily, orderbook-ingest (unit exists; it may not be installed — verify with `doctor.sh`).
- **Editing repo copies of `scripts/cron/*` or `deploy/systemd/*` does NOT change production** — also update `/opt/era/{scripts/cron,deploy/systemd}` (keep runners `chmod 0755`) or `install-timers.sh` won't pick the change up.
- After fixing a failed unit: `systemctl reset-failed era-<name>.service`; inspect with `journalctl -u era-<name> -n 50`.
- No interactive sudo on VPS: restart `era-web` by killing PID `node /opt/era/dist/server.cjs`; unit has `Restart=always`, `RestartSec=5`.
- VPS `npm run build` often fails (vite/rolldown error and/or missing `functions/` in `/opt/era`). Build server locally with `./node_modules/.bin/esbuild server.ts --bundle --platform=node --format=cjs --packages=external --sourcemap --outfile=dist/server.cjs`, scp to `/opt/era/dist/server.cjs`, then kill/restart as above.

## Two API implementations (biggest gotcha)
- Many handlers exist twice: Cloudflare-Pages style in `functions/api/**` and inline Express routes in `server.ts` (~48 `/api/tracker|warera/*` routes, e.g. `country-refresh`, `countries`, `bursa-ingest` are duplicated). Change route behavior in BOTH, or put shared logic in `functions/api/_shared/*` (imported by both).
- Discord code (`functions/api/discord-interaction.ts`, `functions/api/_shared/adminMonitor.ts`) reaches production only via `mountDiscord` in `server.ts`.

## Commands (from `package.json`)
- Install: `npm install`. Dev client: `npm run dev:client`. Dev full server: `npm run dev` (`tsx server.ts`; mounts Vite middleware, so one terminal serves both).
- Verify: `npm run lint` (`tsc --noEmit`; excludes `sql/`, `dist/`, `node_modules/`). Run after edits; add `npm run build` if you changed build/server imports.
- Health/drift: `bash scripts/doctor.sh` (read-only; checks services, health, timers, repo↔`/opt/era` diffs, stale bundle/frontend).
- Build: `npm run build` (Vite + esbuild `server.ts` -> `dist/server.cjs`); `npm start` runs that bundle.
- `npm run clean` uses `rm -rf` -> fails in PowerShell; delete `dist` manually on Windows.
- Discord: `npm run discord:register` (`scripts/register-discord-command.mjs`).

## Conventions & gotchas
- Admin slash commands `/log`, `/error`, `/status` live in `functions/api/_shared/adminMonitor.ts`, gated by `isAdminInteraction` (`default_member_permissions: '8'`). `/status` replies publicly; `/log`/`/error` are ephemeral (`flags: 64`). Keep `/status` admin-only to invoke.
- Week buckets = Monday 00:00 UTC; use `mondayOf`/helpers in `functions/api/_shared/week.ts`; DB time filters use UTC ISO strings.
- Secrets must never reach the browser. `OWNER_API_TOKEN`, DB service keys (`SUPABASE_*` env names, legacy naming), Discord secrets live only in `/opt/era/.env` (prod), local `.env` (gitignored; `server.ts` loads it via dotenv), or CI secrets. Never commit them.
- Table routing: `functions/api/_shared/db.ts` uses `TABLE_PROJECT_MAP`/`getTableCreds`; `server.ts` has core-vs-bigdata dual-project env logic. Check routing before assuming a single DB.
- `server.ts` serves local `test_data/`/in-memory when `NODE_ENV !== 'production'` or `USE_TEST_DATA=true`; in production it always prefers the local PostgREST. Local dev often needs both `npm run dev` + `npm run dev:client`.
- `.github/workflows/daily-snapshot.yml` is the OLD GitHub Actions snapshot (targets Supabase). Production snapshot now runs via the `era-daily-snapshot` systemd timer (`scripts/cron/daily-snapshot.sh`, PostgREST local, 17:00 UTC).
- `sql/` = schema/migration SQL (renamed from `supabase/`); `migration/` = ad-hoc prod SQL. Don't confuse with D1 `d1/`.

## When unsure
Trust `package.json`, `tsconfig.json`, `vite.config.ts`, `server.ts`, `scripts/`, and `deploy/systemd/` over README. For tracker/API behavior read the handler in `functions/api/tracker/*` AND its `server.ts` counterpart.
