# Perubahan Deploy VPS — 2026-12-07 (Phase 2)

Dokumen ini mencatat perubahan yang dilakukan langsung di VPS production
(`/opt/era`). File di `scripts/`, `deploy/`, dan `migration/` aman di-commit.
**Jangan commit** `.env`, `.postgrest-service-key`, `dump/`, `node_modules/`.

## Ringkasan

Migrasi selesai dari Supabase (mati) ke PostgreSQL + PostgREST lokal:

- `.env` diarahkan ke PostgREST lokal: `SUPABASE_URL=http://127.0.0.1:3002`
  (plus `SUPABASE_CORE_*` / `SUPABASE_BIGDATA_*` ke URL yang sama), key = JWT
  dari `.postgrest-service-key`.
- Data CORE + BIGDATA di-dump dari Supabase lalu di-restore ke database lokal
  `era`: 35 tabel, 921.583 baris, 0 mismatch.
- Cron Supabase diganti 5 systemd timer lokal (lihat `deploy/systemd/`).

## Perubahan di luar repo (konfigurasi server)

1. `/etc/nginx/sites-available/era-internal`: `client_max_body_size 64m;`
   (sebelumnya default 1 MB, menyebabkan HTTP 413 saat upsert
   `item_turnover_users`). Terapkan ulang dengan
   `sudo bash scripts/fix-nginx-body-limit.sh`.
2. `/etc/systemd/system/era-*.{service,timer}`: dipasang dari `deploy/systemd/`
   lewat `sudo bash scripts/install-timers.sh`.
3. Swap: `/swapfile` 2 GB (batas provider = ukuran RAM). Atur ulang dengan
   `sudo bash scripts/setup-swap.sh`.
4. Database `era`: schema dari `migration/era_schema.sql` + `era_roles.sql`,
   data dari dump, lalu `migration/era_post_restore.sql`.

## Timer lokal

| Unit | Jadwal | Endpoint / tabel |
|---|---|---|
| `era-contract-baseline` | 15 detik | `/api/tracker/contract-baseline-ingest` → `contract_baseline*` |
| `era-bursa` | 5 menit | `/api/tracker/bursa-ingest?itemCode=...` → `bursa_candles`, `bursa_frontier` |
| `era-turnover` | 5 menit | `/api/tracker/item-turnover?itemCode=...` → `item_turnover*` |
| `era-market-tax` | 5 menit | `/api/tracker/market-tax?countryId=...` (10 negara terbesar) → `market_tx`, `seller_country`, `weekly_tax` |
| `era-countries` | harian 03:00 UTC | `/api/tracker/country-refresh?countryId=...` → `countries` |
| `era-discord-signal` | 30 menit | `/api/discord-signal` → kirim sinyal BUY/SELL ke webhook Discord |

## Script operasional

- `scripts/dump-supabase.sh` — dump data-only dari Supabase (butuh `.dump.env`
  berisi `CORE_DB_URL` & `BIGDATA_DB_URL`, hapus setelah selesai).
- `scripts/restore-cutover.sh` — backup DB lokal, truncate, restore dua dump,
  post-restore, verifikasi jumlah baris. Jalankan dengan `sudo`.
- `scripts/seed_countries.mjs` — seed `countries` dari API WarEra (fallback).
- `scripts/install-timers.sh` — pasang/lepas systemd timer.
- `scripts/setup-swap.sh` — atur `/swapfile` (maks = RAM).
- `scripts/fix-nginx-body-limit.sh` — perbaiki batas body nginx internal.

## Phase 3 — Discord bot di VPS

- Handler Cloudflare Pages (`discord-interaction`, `discord-signal`) dijalankan di
  Express lewat `functions/api/express-mount.ts`. Route dipasang **sebelum**
  `express.json()` supaya raw body tersedia untuk verifikasi signature Discord.
- D1 diganti PostgreSQL lokal: tabel `discord_signal_state` dan `profile_snapshots`
  (`migration/discord_state.sql`), diakses lewat PostgREST.
- Render kartu memakai `@resvg/resvg-wasm`; file `.wasm` dibaca dari `node_modules`
  saat berjalan di Node.
- `COMPANION_BASE` → `http://127.0.0.1:3000` (tidak lewat internet).
- Timer `era-discord-signal` tiap 30 menit mengirim sinyal BUY/SELL ke webhook.
- Command admin `/log`, `/error`, `/status`: ephemeral, khusus Administrator,
  dan **tidak ditampilkan** di `/help`.
- Production **tidak memuat CSV `test_data/`**. Seed CSV hanya aktif saat dev
  atau bila `USE_TEST_DATA=true`; selain itu semua data dibaca dari
  PostgreSQL/PostgREST lokal.
- Script bantu: `scripts/set-discord-env.sh` (isi secret tanpa echo),
  `scripts/apply-discord-deploy.sh` (root: migrasi + timer + restart),
  `scripts/deploy-server.sh` (build + pasang `dist/server.cjs`).

## Phase 4 — daily snapshot pindah ke VPS (2026-12-09)

- Workflow GitHub Actions `daily-snapshot.yml` (target Supabase) **digantikan**
  systemd timer lokal `era-daily-snapshot` (17:00 UTC).
- Runner: `scripts/cron/daily-snapshot.sh` — baca `countries` via PostgREST,
  hapus+insert `country_snapshots` untuk hari ini, prune > `SNAPSHOT_RETENTION_DAYS`
  (default 7). Butuh curl + python3 (sama seperti cron era-* lain).
- Unit: `deploy/systemd/era-daily-snapshot.{service,timer}` dan terdaftar di
  `scripts/install-timers.sh`.

## Belum termasuk (opsional)

Backup harian DB; retensi data lama selain `country_snapshots`.
