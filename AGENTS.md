# AGENTS.md (repo guide for OpenCode/agents)

## Purpose
High-signal, verified guidance for working in this repo. Prefer executable sources (`package.json`, configs, code) over docs.

## Stack (verified)
- Runtime: Node 26 + npm 11 (`.nvmrc`, `package.json` `engines`); CI `actions/setup-node` pinned to 26.
- Frontend: React 19 + Vite 8 + TypeScript 7 + Tailwind (Vite config in `vite.config.ts`, alias `@` -> `src`).
- Local dev API/proxy: Express 5 app in `server.ts` (run via `tsx`). CORS allowlist via `ALLOWED_ORIGINS` (see `server.ts`). Express 5 uses path-to-regexp v8: wildcard routes must be named (`/{*splat}`), `app.get('*')` throws.
- Cloudflare Pages/Functions: `functions/api/*` (`wrangler.toml`, `pages_build_output_dir = "dist"`, D1 binding `DB` = `warera-d1`). Use Wrangler/Pages deploy flow as configured there (secrets/vars set in dashboard or `wrangler pages secret put`, not committed).
- Supabase: Postgres + Edge Functions in `supabase/functions/*` (Deno). Ingest cron logic: `supabase/functions/ingest/index.ts`. SQL/migrations and helper SQL files under `supabase/`.
- WarEra game API: tRPC calls to `https://api2.warera.io` via `functions/api/_shared/api2.ts` (`callApi2`, `batchApi2`, `callApi2OrCommunity`, `getOwnerToken`). Do not route new official calls through unofficial community proxies unless the existing code path requires it.

## Commands (from `package.json`)
- Install: `npm install`
- Dev frontend only: `npm run dev:client` (Vite)
- Dev local API/server: `npm run dev` (runs `tsx server.ts`)
- Typecheck/lint gate: `npm run lint` (`tsc --noEmit`; `tsconfig.json` excludes `supabase/`, `dist/`, `node_modules/`)
- Build: `npm run build` (Vite build + esbuild bundles `server.ts` -> `dist/server.cjs`)
- Build client only: `npm run build:client`
- Start prod bundle: `npm start` (`node dist/server.cjs`)
- Preview client build: `npm run preview`
- Clean: `npm run clean` uses `rm -rf dist server.js` (fails on Windows PowerShell); remove `dist` manually on Windows if needed.
- Other: `npm run discord:register`, `npm run generate:card-bg`

After code edits, run the closest verification (typically `npm run lint`; run `npm run build` if you changed build/server bundling or imports that affect it).

## Run locally (typical)
- Many features need both processes: terminal A `npm run dev`, terminal B `npm run dev:client` (see `README.md`). Set env vars as needed (`.env` supported by tooling in use; `server.ts` loads dotenv).

## Key paths
- `src/` frontend; `@/*` alias to `src/*`.
- `server.ts` local Express server/proxy (large; contains tracker/dev helpers and Supabase dual-project env handling in code).
- `functions/api/_shared/` shared server helpers (`api2.ts`, `week.ts`, `supabase.ts`, etc.).
- `functions/api/tracker/*` tracker-related Pages Function handlers (see directory for modules).
- `supabase/functions/ingest/index.ts` scheduled ingest/cron logic (Deno). `supabase/*.sql`, `supabase/migrations/`.
- CI: `.github/workflows/daily-snapshot.yml` (check secrets/steps before changing automation).

## Conventions & gotchas (verified)
- Week bucketing: use Monday 00:00 UTC. Prefer `mondayOf`/week helpers from `functions/api/_shared/week.ts` (and equivalent logic in `server.ts`/ingest where present). DB time filters should use UTC ISO strings.
- Secrets: never expose sensitive tokens/keys to the browser. Keep `OWNER_API_TOKEN`, Supabase service keys, etc. only in server/Pages Functions/Supabase Edge/CI secrets.
- Supabase access patterns: `functions/api/_shared/supabase.ts` implements REST helpers and routes some tables to core vs bigdata via `TABLE_PROJECT_MAP` / `getTableCreds`; `server.ts` also contains dual-project logic for local dev. Do not assume a single Supabase project without checking the table routing.
- `server.ts` may seed/serve from local `test_data/`/in-memory behavior depending on `NODE_ENV`/`USE_TEST_DATA` (see code); do not rely on this in production assumptions.
- `wrangler.toml`: D1 binding only (`DB`). Supabase URLs/keys are documented as set via Pages env/secrets or Wrangler secrets (not stored as real values in the committed file).
- TypeScript: `strict: true`, `noEmit`, bundler resolution; avoid adding build steps that conflict with current `tsc --noEmit` gate unless you update scripts/config intentionally.

## When unsure
- Trust `package.json`, `tsconfig.json`, `vite.config.ts`, `wrangler.toml`, and handler code over prose docs.
- For tracker/API behavior, read the specific handler in `functions/api/tracker/*` and shared helpers in `functions/api/_shared/*`.
