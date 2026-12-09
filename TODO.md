# TODO — Ingest & Upstream (sisa setelah deploy pertama)

Referensi katalog: https://warera.realmarijn.nl/api-explorer (149 endpoint).
Status saat todo ini dibuat: ingest tier static/stream/paged/ondemand/prune
sudah diimplementasikan (40 endpoint rutin + 12 on-demand), users-by-country
disimpan ID-only ke `country_players`, companies ID-only ke `factories`.

## Deploy pertama (VPS) — checklist

Urutan di VPS (`zxz@217.217.46.218`, repo `~/era-repo`, runtime `/opt/era`):

1. `cd ~/era-repo && git pull`
2. Copy file baru ke runtime (repo copy saja tidak mengubah produksi):
   `scripts/cron/ingest-*.sh`, `deploy/systemd/era-ingest-*`, `migration/era_upstream.sql`.
3. Terapkan migration:
   `sudo -u postgres psql -v ON_ERROR_STOP=1 -d era -f /opt/era/migration/era_upstream.sql`
   lalu reload schema PostgREST: `sudo -u postgres psql -d era -c "NOTIFY pgrst, 'reload schema';"`
4. Token ingest (nilai yang sama di dua tempat):
   - `INGEST_TOKEN=<token>` di `/opt/era/.env`
   - file `/opt/era/.ingest-token` (owner `zxz`, `chmod 600`)
5. `ALLOW_API_EGRESS=true` di `/opt/era/.env` (baru diset di VPS; lokal tetap `false`).
6. `sudo bash scripts/install-timers.sh` (dari `/opt/era`) — pasang
   `era-ingest-static/paged/stream/ondemand/prune` + `era-daily-snapshot`.
7. `bash scripts/deploy-server.sh` — build + restart `era-web`, cek `/api/health`.
8. Uji satu tier manual: `sudo systemctl start era-ingest-static.service`,
   lalu `journalctl -u era-ingest-static -n 50 --no-pager` dan cek
   `upstream_cache` terisi lewat PostgREST.

## Sisa pekerjaan (todo)

### A. Endpoint yang sudah dipakai web, belum dijadwalkan ingest (28)

Endpoint ini masuk `upstream_cache` hanya saat diminta web. Putuskan per
endpoint: masuk tier static/paged/stream/watchlist, atau biarkan on-demand.

`alliance.getById`, `alliance.getStrategicResourceBonuses`,
`battle.getLiveBattleData`, `battleOrder.getByBattle`,
`battleRanking.getRanking`, `battleRanking.getPrivateMercenaryDamage`,
`country.getCountryById`, `country.getStrategicResourceBonuses`,
`countryDiplomacy.getByCountry` (perlu loop per negara),
`employee.getCompanyEstimate`, `employee.getCompanyRoster`,
`employee.getMyWorkforceSummary`, `gameStat.getEquipmentAvgByCode`,
`government.getByCountryId` (perlu loop per negara),
`inventory.fetchCurrentEquipment`, `league.getUserLeague`,
`manager.getByCompanyId`, `managerOffer.getWageStats`, `mu.getById`,
`muLeague.getMuLeague`, `party.getById`, `rankingSnapshot.getHistory`,
`search.searchAnything`, `tradingOrder.getPublicOrdersByOwner`,
`tradingOrder.getTopOrders`, `upgrade.getUpgradeByTypeAndEntity`,
`user.getUserLite`, `worker.getWorkers`.

### B. Endpoint yang belum ada sama sekali di kode (69) — pilih yang publik

Belum ada pemanggil maupun penjadwal. Kandidat publik yang layak
dipertimbangkan dulu: `mu.getManyPaginated`, `giveaway.getManyPaginated`,
`election.getElections`, `region.getById`, `alliance.getByIds`,
`user.getUserSkills`, `battle.getActiveBattlesByCountry`,
`mercenaryContractAuction.getActiveAuctions`,
`tradingOrder.getTopOrdersPerItemCode`, keluarga `work.*` (6) dan
`employee.*` per company.

Sisanya (69 total, per namespace):
alliance 1 · article 2 · articleInteraction 4 · assetSale 1 · battle 2 ·
battleLootSummary 1 · company 2 · contribution 2 · country 1 · donation 1 ·
election 1 · employee 5 · employeeEvent 3 · giveaway 1 · government 1 ·
itemTrading 1 · managerOffer 1 · mercenaryContractAuction 2 · mu 2 ·
muMember 1 · muSponsorship 4 · party 1 · poll 1 · ranking 2 ·
rankingSnapshot 2 · region 1 · round 1 · search 2 · stateArmyExpense 2 ·
subGiftDrop 1 · tournament 2 · tournamentTeam 1 · tradingOrder 1 ·
upgradeConstruction 2 · user 2 · work 6 · workOffer 2 · worker 1.
Daftar lengkap per endpoint ada di commit/riwayat sesi (perbandingan
explorer 149 vs kode, 2026-12-09).

Catatan: sebagian bersifat personal pemilik token
(`employee.getMyEmployees`, `employeeEvent.getMine`, `getPendingCount`)
— tidak wajib untuk coverage publik.

### C. Fetch langsung yang belum lewat `upstream()`

Alihkan ke `upstream()`/cache agar tidak ada egress liar di luar cache:

- `server.ts`: `api/gevechten/battles` (2 tempat), blok `W2/trpc`,
  `country.getCountryById` di country-refresh, market series
  `api/markt/items/.../series.json`.
- `functions/api/tracker/country-regions.ts`, `country-refresh.ts`,
  `item-detail.ts`, `functions/api/_shared/playerDamage.ts`.
- `src/utils/batchUsers.ts` (browser masih fetch api2/api4 langsung).
- `scripts/_shared/warera.ts` (masih ada base api4).

### D. Pisahkan flag egress worker vs web

Saat ini satu flag `ALLOW_API_EGRESS` mengontrol proses `era-web` yang
sama dengan handler ingest (`/api/ingest/run`). Kalau mau strict
“web read-only DB”: buat flag/fetch khusus worker agar `era-web` bisa
`ALLOW_API_EGRESS=false` sementara ingest tetap boleh fetch. Perlu
desain ulang kecil (mis. env terpisah dibaca `fetchProc`, atau proses
worker terpisah dari `era-web`).

### F. Endpoint tidak aktif (menurut explorer, dicek Nov 2026)

**Removed — menjawab 404 "No procedure found", jangan dijadwalkan/dipakai:**

- `sanction.getPaginated` (diganti sistem karma) — sudah dikeluarkan dari ingest.
- `workOffer.getById`, `workOffer.getWorkOffersPaginated`,
  `workOffer.getWageStats`, `workOffer.getWorkOfferByCompanyId` —
  `getById`/`getWorkOffersPaginated` sudah dikeluarkan dari ingest.
- `work.getStatsByWorker`, `work.getStatsByWorkerAndCompany`
- `worker.getTotalWorkersCount`, `worker.getWorkers` — wrapper web
  `getWorkersByUserId` tidak punya pemanggil dan sudah dihapus dari
  `src/api/apiClient.ts` (sejak v0.27 pakai `employee.getCompanyRoster`).

**Deprecated — masih menjawab, tapi client game sudah tidak memanggilnya:**

- `upgrade.getMapUpgrades`, `upgradeConstruction.getMapConstructions`
  (dihapus dari tier static ingest; tidak ada kode pemakai lain).
- `ranking.getRanking` (penggantinya `ranking.getRankingPage`, sudah terjadwal).

### E. Lainnya

- `batchApi2` masih sequential per-call lewat `callApi2`; belum pakai
  tRPC batch asli ke api2 saat egress.
- Event/transaksi stream: cursor saat ini bisa mengulang halaman pertama
  (duplikat di `*_history`) kalau API tidak memberi `nextCursor` —
  pertimbangkan dedupe/unique index bila volume history mengganggu.
- `ingest_runs.finished_at` belum diisi (hanya `started_at` default).
