# P3 Ingest Plan / TODO

Status per 2026-12-16, update 01:11 UTC.

## Selesai
- [x] Runner catalog-driven: 57 total/43 enabled, batch 50, TTL, cursor, rate-limit, prune 90d; timer 10m `--max-ids 20`.
- [x] Parser typed -> 21-22 tabel, upsert per shape; skip ID-only `company.getCompanies`; `trading_tx` null money/quantity -> 0.
- [x] Timers runner/parser aktif; parser 30m.
- [x] Per-user company aktif: 1 user/request (batch 50 API cuma 1 item), 50 user/run, fresh 6h, dedup `dim_user.is_active=true`; parser tidak nulis ID-only ke `factories`; test 20 user -> 92 ID unik, downstream 5/5.
- [x] Catalog VPS/seed `company.getCompanies` TTL 21600, notes per-user active.
- [x] `/api/companies` + `/api/ingest/health` live di 3000; health v2 `latestFetch`/`latestUser`, `latestError` filter 2j; UI `/tools/perusahaan`.
- [x] Deploy: build lokal esbuild -> scp `dist/server.cjs` -> kill PID (Restart=always); `npm run build` VPS gagal (vite/rolldown + tak ada `functions/`), sudo interaktif tidak ada; doc di AGENTS.md.
- [x] Earlier fixes: G3 employee/manager company-scoped, donation countryId, `round.getById` -> `dim_battle_hit`, `battle.getLiveBattleData` mapping/ID chain, runner `--max-ids 20`, cleanup cursor stale `all`.
- [x] `tournamentTeam.getById` disable (VPS + seed): 400 `tournamentTeamId` undefined.
- [x] Runner 19:40: 43 procs/202 calls/0 errors. Parser 19:45: 43 procs/21 tabel, factories 120,656 (named 1,197), estimate 1,248, roster 23,790; tanpa `_ignore_factories`/warning.
- [x] Runner 01:10: 43 procs/202 calls/0 errors; parser 00:45 clean (0 warn/error sejak 00:00). Per-user 1.998/2.675 active @01:10; factories 121.058 (named 1.797), estimate 1.848, roster 24.986.
- [x] Per-user progress: 1.998 user unik @01:10, latest 01:10:40.

## Berjalan
- [ ] Full first pass per-user active: 1.998/2.675 @01:10; sisa ~677, 50/run -> ETA ~03:30 UTC; setelah itu rolling refresh 6h. Monitor runner/parser, action kalau error/stale.

## Blocked / butuh user (sudo)
- [ ] Verifikasi/apply `migration/ingest_typed_tables.sql` — `dim_live_battle` (48) dan `dim_ranking` (428) sudah ada terisi; full apply/re-apply masih blocked sudo, jangan blind; lanjut NOTIFY pgrst reload kalau benar-benar perlu.
- [ ] Install service/timer ke `/etc/systemd/system` — sudah selesai (runner `--max-ids 20`); tidak perlu ulang.

## Plan / on hold (opsional)
- [ ] Resolve 1.690 user `is_active=null` (+18 false) via `user.getUserById`; sample dulu, kalau mayoritas true queue job terpisah. Keputusan A: sekarang skip.
- [ ] Cleanup ~119.261 factories `name=''` (total 121.058 - named 1.797); batch, eksklusi yang punya `dim_company_estimate`/referensi; UI filter named jadi aman.
- [ ] Deploy frontend: VPS `/opt/era/dist` masih 12/14, local build 12/16 12:43; server baru live tapi UI/assets lama. Backup + copy `index.html`, `assets`, `favicon.svg`, `_redirects*`.
- [x] Deprecate stream & paged: timer dimatikan 2026-12-16 (stream 2m duplikat event/donation/transaction; paged 1j); pertahankan `static` 15m (satu-satunya sumber OFF-catalog map/shop/skinStudio/seasonal/muLeague/article).
- [x] Monitoring: `scripts/ingest_monitor.py` + `era-ingest-monitor.timer` — alert `error>0` / `dim_*` stale > TTL ke journal; Discord butuh `DISCORD_ALERT_WEBHOOK_URL`.
- [ ] Dedup `employee.getCompanyRoster` vs `getCompanyEmployees` (hemat call).
- [ ] UI perbaikan (catatan lama: "butuh beberapa perbaikan di UI").
- [ ] Global `company.getCompanies` sweep opsional hanya kalau butuh owner non-active; tidak dipakai.
- [ ] `rankingSnapshot` per country; UI tab Regions/Alliances/Tournaments; on-demand G2 (`region.getById`, `tradingOrder.getPublicOrdersByOwner`).

## Catatan
- max-ids 20: player median 13-15 company, aktif ~6; downstream company cukup 20/run.
- Disabled: `battle.getById`/`battle.getCurrentBattles` 404, `round.getLastHits` superseded, `tournamentTeam.getById` 400.
- `donation_tx` masih 60: cek params countryId.
- Timer: stream 2m duplikat, paged 1j, static 15m (sumber map/shop OFF-catalog).
- `dim_user` 4.383: active 2.675, null 1.690, false 18.
- Health `company.cursor` 4708 masih scope `_all` lama (kosmetik; `latestFetch` yang dipakai).