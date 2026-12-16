# P3 Ingest Plan / TODO

Status per 2026-12-16, update 19:46 UTC.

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
- [x] Per-user progress: 316 user unik @19:30, latest 19:30:42.

## Berjalan
- [ ] Full first pass per-user active: 316/1.971 @19:30; 50/run -> ETA ~01:00–01:10 UTC; setelah itu rolling refresh 6h. Monitor runner/parser, action kalau error/stale.

## Blocked / butuh user (sudo)
- [ ] Verifikasi/apply `migration/ingest_typed_tables.sql` — parser sudah tulis `dim_live_battle`/`dim_ranking`; jangan re-apply blind, lanjut NOTIFY pgrst reload.
- [ ] Install service/timer ke `/etc/systemd/system` — sudah selesai (runner `--max-ids 20`); tidak perlu ulang.

## Plan / on hold (opsional)
- [ ] Resolve 1.533 user `is_active=null` via `user.getUserById`; sample dulu, kalau mayoritas true queue job terpisah. Keputusan A: sekarang skip.
- [ ] Cleanup ~119.459 factories `name=''` (total 120.656 - named 1.197); batch, eksklusi yang punya `dim_company_estimate`/referensi; UI filter named jadi aman.
- [ ] Matikan `era-ingest-stream.timer` (2m, duplikat event/donation/transaction); pertahankan `static` 15m (satu-satunya sumber OFF-catalog map/shop/skinStudio/seasonal/muLeague/article); cek duplikat `paged` 1j.
- [ ] Monitoring: tabel `ingest_runs` + alert `error>0`/`dim_*` stale > TTL.
- [ ] Dedup `employee.getCompanyRoster` vs `getCompanyEmployees` (hemat call).
- [ ] UI perbaikan (catatan lama: "butuh beberapa perbaikan di UI").
- [ ] Global `company.getCompanies` sweep opsional hanya kalau butuh owner non-active; tidak dipakai.
- [ ] `rankingSnapshot` per country; UI tab Regions/Alliances/Tournaments; on-demand G2 (`region.getById`, `tradingOrder.getPublicOrdersByOwner`).

## Catatan
- max-ids 20: player median 13-15 company, aktif ~6; downstream company cukup 20/run.
- Disabled: `battle.getById`/`battle.getCurrentBattles` 404, `round.getLastHits` superseded, `tournamentTeam.getById` 400.
- `donation_tx` masih 60: cek params countryId.
- Timer: stream 2m duplikat, paged 1j, static 15m (sumber map/shop OFF-catalog).
- `dim_user` 3.504: active 1.971, null 1.533, false 0.
- Health `company.cursor` 4708 masih scope `_all` lama (kosmetik; `latestFetch` yang dipakai).