# P3 Ingest Plan / TODO

Status per 2026-12-16.

## Selesai
- [x] Runner catalog-driven: 44 enabled, batch 50, TTL, cursor, rate-limit, prune 90d
- [x] Parser typed -> 22 tabel, upsert per object shape
- [x] Migration `ingest_typed_tables.sql` — parser menulis `dim_live_battle`/`dim_ranking` sukses, skema sudah ada (verifikasi ulang sebelum re-apply)
- [x] Timers era-ingest-runner (10m, `--max-ids 20`) + era-ingest-parser aktif
- [x] G3 employee/manager company-scoped: probe own+other sukses, enabled
- [x] donation.getManyPaginated butuh countryId -> ID_PLAN dari country.getAllCountries
- [x] round.getById -> dim_battle_hit (lastHits attacker/defender)
- [x] Runner order catalog tier.desc (high dulu)
- [x] battle.getLiveBattleData: probe sukses, butuh battleId (dari round.getById.field `battle`)
- [x] `battle.getLiveBattleData` di-enable + ID_PLAN chain `round.getById.path:battle` -> `battleId`
- [x] Parser mapping `battle.getLiveBattleData` -> `dim_live_battle`
- [x] Runner default `--max-ids 20`; unit systemd ikut 20; `get_cursor` order `updated_at.desc`
- [x] Hapus cursor stale `company.getCompanies` scope `all`
- [x] `/api/companies` (list factories + dim_company_estimate) dan `/api/ingest/health` (token-protected, read-only) — deploy build baru ke 3000: factories 120,616 / named 1,137 / roster 23,670 / estimate 1,188; catalog 57/44; cursor 4708 (scope `_all`, sudah usang karena per-user)
- [x] Health v2: `company.latestFetch` 19:30:42 + `latestUser:true`, `latestError` null (filter 2j); catalog 43 enable
- [x] Runner 19:40: 43 procs (tourney mati), 202 calls, 0 errors
- [x] Parser 19:45: factories 120,656 (+40), named 1,197 (+60), estimate 1,248 (+60), roster 23,790 (+120); 43 procs/21 tabel, tanpa `_ignore_factories`/warning
- [x] UI Companies `/tools/perusahaan` (factories + estimate, search/sort)
- [x] `company.getCompanies` per-user aktif: runner special-case 1 user/request (API batch 50 hanya return 1 item), 50 user/run, fresh 6h, dedup user di `dim_user.is_active=true`; parser tidak menulis ID-only ke `factories`
- [x] Test per-user: 20 user sequential -> 92 ID unik (2-7/user); 50-user dalam 1 batch gagal (API return 1); downstream `company.getById` dari ID per-user sukses (5/5)
- [x] Catalog VPS `company.getCompanies` TTL 600 -> 21600, notes per-user active; seed SQL sinkron
- [x] Parser skip ID-only verified: 18:45 run tables=21 (no `_ignore_factories`), factories 244
- [x] Fix `trading_tx` null money/quantity -> 0; parser 18:48 run tanpa upsert warning
- [x] Cron 18:50 new runner: 44 procs, 220 calls, 0 errors (50 user/run); parser manual 18:48 clean
- [x] Runner 19:30: 220 calls, 0 errors; per-user company.getCompanies 316 user unik, latest 19:30:42 (first pass ~1,971 active, ~7 jam)
- [x] Rebuild server lokal (`esbuild server.ts` -> `dist/server.cjs`) + scp ke VPS; restart era-web via `kill` (Restart=always), karena `npm run build` VPS gagal (vite/rolldown + tak ada `functions/`) dan sudo interaktif tidak tersedia
- [x] `/api/companies` & `/api/ingest/health` live di 3000 dengan build baru (PID 676009); health counts di atas, latestError masih old tournamentTeam sampai runner berikutnya
- [x] Disable `tournamentTeam.getById` (VPS catalog + seed SQL): 400 `tournamentTeamId` undefined, bukan dipakai jalan

## Blocked / butuh user (sudo)
- [ ] Apply `migration/ingest_typed_tables.sql` — mungkin sudah terapply (parser tulis `dim_live_battle`/`dim_ranking`); verifikasi dulu, jangan re-apply blind
- [ ] NOTIFY pgrst reload schema setelah apply
- [ ] Install service/timer ke `/etc/systemd/system` — sudah selesai di VPS (`era-ingest-runner.service` pakai `--max-ids 20`)

## Plan / on hold
- [ ] Global `company.getCompanies` sweep tidak dipakai lagi; per-user aktif menggantikan (opsional hanya kalau butuh company owner non-active)
- [ ] `rankingSnapshot` per semua country
- [ ] UI tab Regions/Alliances/Tournaments (Companies sudah di `/tools/perusahaan`)
- [ ] Deprecate `ingest.ts` static/paged/stream; matikan `era-ingest-stream.timer` dulu (duplikat event/donation/transaction); `static` terakhir (map/shop OFF catalog)
- [ ] On-demand G2: `region.getById`, `round.getById` (sudah ON), `tradingOrder.getPublicOrdersByOwner`
- [ ] Monitoring: tabel `ingest_runs` + alert `error>0` / `dim_*` stale > TTL
- [ ] Dedup `employee.getCompanyRoster` vs `getCompanyEmployees` (bisa disable kalau hemat call)

## Catatan
- max-ids 20: player median 13-15 company, aktif ~6; downstream company cukup 20/run
- battle.getById / battle.getCurrentBattles 404 -> disabled di catalog
- round.getLastHits superseded oleh round.getById -> disabled
- donation_tx masih 60: cek params countryId terkirim
- stream timer 2m duplikat procs yang sudah di catalog; paged 1j; static 15m (sumber map/shop)
- [x] `tournamentTeam.getById` disable (400 tournamentTeamId undefined); catalog VPS + seed sinkron
- butuh beberapa perbaikan di UI