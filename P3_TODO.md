# P3 Ingest Plan / TODO

Status per 2026-12-15.

## Selesai
- [x] Runner catalog-driven: 43 enabled, batch 50, TTL, cursor, rate-limit, prune 90d
- [x] Parser typed -> 19 tabel, upsert per object shape
- [x] Migration `ingest_typed_tables.sql` (13 tabel dim_*) — BELUM apply (butuh sudo)
- [x] Timers era-ingest-runner (10m) + era-ingest-parser (30m) aktif
- [x] G3 employee/manager company-scoped: probe own+other sukses, enabled
- [x] donation.getManyPaginated butuh countryId -> ID_PLAN dari country.getAllCountries
- [x] round.getById -> dim_battle_hit (lastHits attacker/defender)
- [x] Runner order catalog tier.desc (high dulu)
- [x] battle.getLiveBattleData: probe sukses, butuh battleId (dari round.getById.field `battle`)
- [x] `battle.getLiveBattleData` di-enable + ID_PLAN chain `round.getById.path:battle` -> `battleId`
- [x] parser mapping `battle.getLiveBattleData` -> `dim_live_battle` (tabel baru, butuh apply migration)
- [ ] Employee monitoring: `employee.getById` (employeeId dari getCompanyEmployees), `manager.getByCompanyId` (null valid) — ditunda sesuai request

## Blocked / butuh user (sudo)
- [ ] Apply `migration/ingest_typed_tables.sql` (tabel dim_* masih 404 di schema cache)
- [ ] Install service+timer ke /etc/systemd/system (runner --limit 50, parser)
- [ ] NOTIFY pgrst reload schema setelah apply

## Plan / on hold
- [x] Employee monitoring: `employee.getById` (employeeId dari getCompanyEmployees) + `employee.getCompanyEmployees`/`getCompanyRoster` -> `active_roster`; `getCompanyEstimate`/`getManagerPointValue` -> `dim_company_estimate`; `manager.getByCompanyId` null -> `{}`
- [x] `employee.getCompanyEstimate`: fallback `ifEnabled` untuk production/toolboxes saat top-level 0 (company disabled)
- [ ] `employee.getCompanyRoster` duplikat `getCompanyEmployees` (sama company) — bisa di-disable kalau perlu hemat call
- [ ] company.getCompanies sweep semua halaman (sekarang 1 halaman/run)
- [ ] rankingSnapshot per semua country
- [ ] UI tab Regions/Companies/Alliances/Tournaments + /api/ingest/health
- [ ] Deprecate ingest.ts static/paged/stream (hindari double-fetch)
- [ ] On-demand G2: region.getById, round.getById (sudah ON), tradingOrder.getPublicOrdersByOwner
- [ ] Monitoring: tabel ingest_runs + alert error>0 / dim_* stale > TTL

## Catatan
- battle.getById / battle.getCurrentBattles 404 -> disabled di catalog
- round.getLastHits superseded oleh round.getById -> disabled
- donation_tx masih 60: cek params countryId terkirim
