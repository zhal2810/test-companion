# Local vs VPS

WarEra Companion runs in two genuinely different setups. Most "it works locally but not on
the VPS" bugs come from confusing them. This page is the map.

## Mental model

```text
/home/zxz/era-repo            /opt/era                        /etc/systemd/system
─────────────────            ─────────                       ──────────────────
git checkout                 runtime (NOT git)               installed units
source of truth   ──build──► dist/server.cjs      ──run──►   era-web.service
scripts/          ──copy──►  scripts/cron/*       ──run──►   era-*.service
deploy/systemd/   ──copy──►  deploy/systemd/*      ──install► era-*.timer
dist/ (local)     ──copy──►  dist/ (served)                    (nginx outside)
```

Rule of thumb:

- **Edit in `/home/zxz/era-repo`.**
- **Copy/build into `/opt/era` for production to see it.**
- `/opt/era` is not version-controlled; direct edits there are invisible to git and easy to
  lose. If you must hotfix there, copy the change back to the repo afterwards.

## Side-by-side

| Aspect | Local | VPS production |
| --- | --- | --- |
| Working dir | `/home/zxz/era-repo` | `/opt/era` |
| Git | yes (`git status`, branches) | no |
| Backend command | `npm run dev` → `tsx server.ts` | `node dist/server.cjs` via `era-web.service` |
| Backend code | `server.ts` + `functions/api/**` (TS, hot reload) | `dist/server.cjs` (bundled CJS, no reload) |
| Frontend | Vite middleware on `:3000`, or standalone `:5173` | static `dist/index.html` + `dist/assets` |
| `NODE_ENV` | usually unset → dev | `production` (from `/opt/era/.env`) |
| Database | `test_data/` CSV or in-memory by default | PostgreSQL `era` through PostgREST `:3002` |
| DB URL env | optional; if set, usually a local DB | `http://127.0.0.1:3002` (CORE and BIGDATA) |
| WarEra egress | depends on `ALLOW_API_EGRESS` | enabled for ingest (`ALLOW_API_EGRESS=true`) |
| Cron | none | 14 `era-*` timer definitions (13 installed; verify with `doctor.sh`) |
| Discord | only if you expose a public URL/tunnel | `era-web` handles HTTP interactions on `:3000` |
| nginx | not used | public `:443` + internal `:3002` |
| Secrets | local `.env` (gitignored), optional | `/opt/era/.env`, `.postgrest-service-key`, `.ingest-token` |
| Deploy | edit + save | build → copy to `/opt/era/dist` → restart |
| Rollback | `git checkout` | timestamped `.bak.*` files/dirs + `git` in repo |

### Files that exist only in `/opt/era`

- `.env`, `.env.bak.*`, `.postgrest-service-key`, `.ingest-token`
- `dist/` with `server.cjs` and the deployed frontend
- `cache/`, `dump/`, `node_modules/`
- Older copies of `scripts/*` and `deploy/systemd/*` (may lag behind the repo)
- `scripts/dump-supabase.sh` (repo has the newer `scripts/dump-db.sh`)

### Files that exist only in the repo

- `src/`, `functions/`, `server.ts`, `vite.config.ts`, `tsconfig.json`
- `docs/`, `AGENTS.md`, `TODO.md`, `.env.example`
- `sql/`, `d1/` (reference/legacy schema, not executed by the runtime)
- Most development/import scripts in `scripts/*.ts`, `scripts/*.py`

`bash scripts/doctor.sh` prints the current diff for the files that matter operationally.

## Ports and services

| Port | Local | VPS |
| --- | --- | --- |
| 3000 | `npm run dev` | `era-web` |
| 5173 | `npm run dev:client` | — |
| 3001 | — | PostgREST (loopback) |
| 3002 | — | nginx → PostgREST `/rest/v1` |
| 5432 | optional local Postgres | PostgreSQL 17, DB `era` |
| 443/80 | — | nginx public |

See [ARCHITECTURE.md](ARCHITECTURE.md) for the full request flow.

## Recipes: where do I edit?

### "I want to change an API endpoint"

Endpoints often exist twice:

1. Inline route in `server.ts` (what production actually runs).
2. Pages-style handler in `functions/api/...`.

Edit both, or move shared logic to `functions/api/_shared/` and import it from both.
Then:

```bash
cd /home/zxz/era-repo
npm run lint
npm run dev                       # test locally
bash scripts/deploy-server.sh     # build + restart VPS
```

If only the handler under `functions/api/` changed and it is not imported by `server.ts`
(most tracker routes are not), production will **not** change. Check for an inline
counterpart first.

### "I want to change a cron job"

```bash
cd /home/zxz/era-repo
# edit scripts/cron/<name>.sh (helpers in scripts/cron/lib.sh)
bash -n scripts/cron/<name>.sh          # syntax check

cp -a scripts/cron/. /opt/era/scripts/cron/
chmod 0755 /opt/era/scripts/cron/*.sh

# test the actual job on the VPS
sudo systemctl start era-<name>.service
journalctl -u era-<name> -n 50 --no-pager
```

Timers already installed do not need reinstalling when only the shell script changes.

### "I want to change a schedule or systemd unit"

```bash
cd /home/zxz/era-repo
# edit deploy/systemd/era-<name>.timer|service
cp -a deploy/systemd/. /opt/era/deploy/systemd/
sudo bash /opt/era/scripts/install-timers.sh
systemctl list-timers 'era-*' --all --no-pager
```

`install-timers.sh` only reads `/opt/era/deploy/systemd`, never the repo. Its `SERVICES`
array must also list the unit name, otherwise nothing is installed.

### "I want to change the database schema"

- Reference/migration SQL: `sql/*.sql` and `sql/migrations/`.
- Production bootstrap/repair SQL: `migration/*.sql`.
- Apply directly to the local Postgres (database `era`) with `psql`, then verify the table
  through PostgREST.
- If the change must survive a future rebuild, add it to the appropriate `migration/` or
  `sql/migrations/` file as well.
- Table-to-project routing lives in `functions/api/_shared/db.ts` (`TABLE_PROJECT_MAP`).

### "I only changed the frontend"

```bash
cd /home/zxz/era-repo
npm run build:client
stamp=$(date +%Y%m%d-%H%M%S)
mkdir -p "/opt/era/dist.bak.frontend.$stamp"
cp -a /opt/era/dist/index.html /opt/era/dist/assets \
      /opt/era/dist/_redirects* "/opt/era/dist.bak.frontend.$stamp/"
cp -a dist/index.html dist/assets dist/favicon.svg dist/_redirects* /opt/era/dist/
```

No service restart is required. Hard-refresh the browser.

### "I want to change env vars/secrets"

- Edit `/opt/era/.env` (VPS) or `.env` (local, gitignored).
- `era-web` picks up changes after `sudo systemctl restart era-web`.
- Cron units that use `EnvironmentFile` read it when the service starts, so the next timer
  run gets the new values.
- Never commit secrets; `.env.example` documents names only.

### "I want to change Discord commands/behaviour"

- Handler: `functions/api/discord-interaction.ts`, `functions/api/_shared/adminMonitor.ts`,
  `functions/api/discord-signal.ts`.
- Mounting: `mountDiscord()` in `functions/api/express-mount.ts`, called from `server.ts`.
- Deploy the server bundle, then register commands:

```bash
npm run discord:register          # requires DISCORD_* env
```

Registering from the repo is fine because it calls the Discord API directly; the handler
itself still has to be deployed in `server.cjs`.

### "I want to reproduce production locally"

```bash
cd /home/zxz/era-repo
npm run build
NODE_ENV=production USE_TEST_DATA=true node dist/server.cjs
```

This serves `dist/` from the current directory and disables CSV test data unless
`USE_TEST_DATA=true`. To use a real database, point `SUPABASE_*_URL`/`_KEY` at a **local**
PostgREST or a disposable database — never at the production instance unless you intend to
write production data.

## Common pitfalls

| Symptom | Likely cause |
| --- | --- |
| Local change works, VPS does not | Only `server.ts` or only `functions/api/**` was edited |
| VPS change works, local does not | `/opt/era` copy was edited but not the repo |
| Cron keeps running old code | `scripts/cron/*` was updated in the repo but not copied to `/opt/era` |
| New timer never runs | Not listed in `install-timers.sh`, or unit not copied to `/opt/era/deploy/systemd` |
| `dist` serves old UI | Only `server.cjs` was deployed; frontend assets were not copied |
| API returns mock/CSV data in production | `NODE_ENV` is not `production`, or `USE_TEST_DATA=true` |
| Local API returns in-memory data | No DB env configured and `NODE_ENV !== 'production'` |
| 413 on a large upsert | nginx `client_max_body_size` was not applied to `era-internal` |
| Discord slash command missing | `npm run discord:register` not run (and the handler not deployed) |
| `systemctl restart` asks for password | Restart needs `sudo`; deploy scripts expect it |

When lost: `bash scripts/doctor.sh` then read [DEPLOY-VPS.md](DEPLOY-VPS.md).
