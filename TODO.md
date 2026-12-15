# TODO

## Status (cek 2026-12-15)

Selesai (kode/migration ada di repo):
- `migration/battle_sync_cache.sql`, `battle_damage_tracking.sql`, `battle_live_round.sql`, `market_orderbook_signals.sql`, `battle_active_view.sql`.
- `scripts/battle_sync.py`: batch `getBattles` + `getLiveBattleData`, upsert cache/live round, region sync periodik (`trpc_post_raw`), retry 429/5xx, fallback nomor ronde dari `roundIds`, cleanup battle selesai dari cache.
- `scripts/battle_damage_ingest.py`: batch `getById` + overlay `battle_live_round` + agregat `ammo_hits`, retry 429/5xx, dedupe PK.
- `server.ts`: `/api/tracker/active-battles` pakai view `v_battle_active` (fallback legacy) + offset/total/hasMore/roundDamage; `/api/tracker/market-signal`.
- `functions/api/discord-interaction.ts`: `/battle` pagination Next/Prev, format baru (header defender vs attacker, ronde per nomor, tanpa flag di baris ronde/hit), `/signal`.
- `scripts/register-discord-command.mjs`: `/signal`, `/battle`.
- Raw ingest slice: `migration/ingest_raw_layer.sql`, `upstream.ts` dual-write `ingest_raw_latest` + append `ingest_raw_events` saat hash berubah.
- User list slice: `migration/dim_user_mu_party.sql`, `scripts/user_country_sync.py` (1 country/run, cursor).

Belum diverifikasi / belum selesai:
- P0 production verified (regions ada, round number ok, total battle aktif ok). Sisa cek manual Discord `/battle`.
- Data `dim_user` masih proses dikumpulkan (crawl per country). Belum ada enrichment detail aktif / MU / party.
- Tampilan web list users/MU/party belum dibuat.

## P0 — Deploy + verifikasi (besok pertama)

Tujuan: bug `/battle` kelihatan selesai di produksi.

```bash
cd ~/era-repo && git pull
cp ~/era-repo/scripts/battle_sync.py /opt/era/scripts/
cp ~/era-repo/scripts/battle_damage_ingest.py /opt/era/scripts/
bash scripts/deploy-server.sh
sudo systemctl start era-battle-sync.service
journalctl -u era-battle-sync -n 30 --no-pager
```

Cek:

```bash
sudo -u postgres psql -d era -c "select count(*) as regions from public.regions;"
sudo -u postgres psql -d era -c "select battle_id,round_number,attacker_damages,defender_damages from battle_live_round order by fetched_at desc limit 5;"
curl -sS "http://127.0.0.1:3000/api/tracker/active-battles?limit=2&offset=0"
```

Accept:
- `regions > 0` atau log `synced regions count=N`.
- `round_number` sesuai ronde aktif (bukan `0`).
- JSON battle punya `region` nama, `roundDamage[]`, `total/hasMore`.
- Discord `/battle` tampil Region nama, `Ronde 1/2/3` (ronde 0/0 dilewati), Hit total, tombol Next/Prev.

Kalau region masih 0: kirim log `warn: region.getAll ...` / bentuk response; sesuaikan parser `battle_sync.py`.

## P1 — Rapikan domain battle (setelah P0 hijau)

Masalah: sumber ronde tersebar (`active_battles_cache`, `battle_live_round`, `battle_round_damage`, `battles_meta`/`era_battle_damage.sql`).

Rencana:
- Satu tabel kanonik `battle_round`:
  - `battle_id text, round_number int, round_id text, is_active bool, attacker_damage numeric, defender_damage numeric, attacker_points numeric, defender_points numeric, observed_at timestamptz, ingested_at timestamptz, PRIMARY KEY (battle_id, round_number)`
- `battle_live_round` jadi view kompatibilitas atau diganti bertahap.
- `active_battles_cache.battle_data jsonb` tetap raw ingest; jangan jadi sumber hitung nomor ronde di server.
- Pindah join/shape ke view `v_battle_active` (battle + region + country + round aktif + round history). `server.ts` endpoint jadi query tipis.
- `dim.region` upsert setiap sync (bukan hanya kalau kosong). Sumber utama evaluasi: `map.getRegionState` (punya region+country+nama) vs `region.getAll`; pilih satu yang stabil.
- Tambah `CHECK (side IN ('attacker','defender'))` di tabel damage/side.

## P1 — Raw ingest layer generik (fondasi 149 endpoint)

Jangan 1 endpoint = 1 tabel. Pakai schema `ingest`:

```sql
ingest.endpoint_catalog(procedure text primary key, domain text, mode text, ttl_sec int, tier text, enabled bool default true)
ingest.raw_latest(procedure text, params_hash text, params jsonb, response jsonb, response_hash text, http_status int, observed_at timestamptz, fetched_at timestamptz not null default now(), primary key (procedure, params_hash))
ingest.raw_events(id bigserial primary key, procedure text, params_hash text, response jsonb, response_hash text, fetched_at timestamptz not null default now())
```

Aturan:
- Lebur `upstream_cache` ke `raw_latest`; pakai ulang `upstream_cursor`, `ingest_watchlist`, `ingest_runs`.
- `params_hash` = sha256 JSON key-sorted. `response_hash` sama → skip append event.
- Mode: `static` (gameConfig/gameStat/map), `latest` (getById), `paginated` (cursor), `timeseries` (live battle/price/orderbook).
- Batch tRPC maks 50 prosedur/POST; hormati `ratelimit-remaining`/`ratelimit-reset`; retry 429/5xx.
- Index: `(procedure,fetched_at desc)`, GIN `response jsonb_path_ops`; generated column untuk id panas (`country_id`,`battle_id`,`item_code`,`user_id`).
- Retention `raw_events` 90 hari; `raw_latest` keep last.

## P2 — Snapshot relasi (country/region/MU/player)

Target UX: buka country → ada list user/MU/party + filter top damage/wealth.

Urutan:
1. **Users dulu (jalan sekarang, kumpulkan data)**
   - `user.getUsersByCountry` (paged, 1 country/10 menit aman). Simpan `dim_user` minimal.
   - step 1b: batch detail `user.getUserLite/getUserById` (50/request) untuk isi `is_active`, `mu_id`, `party_id`, level, wealth/damage bila ada.
2. **MU**
   - dari `mu_id` user + `mu.getManyPaginated` → `dim_mu(country_id,...)`.
3. **Party**
   - dari `party_id` user + `party.getById/getManyPaginated` → `dim_party`.
4. **Agregasi/API**
   - view `v_country_snapshot` (counts + breakdown).
   - endpoint list: `/api/country/:id/users?sort=damage|wealth`, `/api/country/:id/mus?sort=damage|wealth`, `/api/country/:id/parties`.

Aturan:
- raw semua respons ke `ingest_raw_latest`.
- queue/watchlist, jangan scan massal paralel.
- rate limit: batch max 50, hormati `ratelimit-remaining/reset`.

TODO tampilan web (setelah data cukup):
- tambah tab/section di `src/components/CountryDetailPanel.tsx`: Citizens list, MU list, Party list.
- filter/sort: top damage, top wealth, active.
- tampilkan jumlah (`221 citizens`, `67 MU`, dst) dari view, bukan hitung di client.

## P2 — Disiplin migration/schema

- Numbered migration `001_...sql` + tabel `schema_migrations`. Stop copy massal dump.
- Satu source of truth; `era_schema.sql`/`core_schema.sql`/`bigdata_schema.sql`/`era_extras.sql` sekarang duplikat/overlap.
- Pisah schema DB: `dim`, `battle`, `market`, `social`, `ingest`, `discord`. Update PostgREST `db-schemas` + grant `era_service`.
- Konvensi waktu: `observed_at` (API), `fetched_at` (request), `ingested_at` (DB write).
- Damage pakai `numeric` (jangan float/bigint silang).

## P3 — Backlog endpoint ingest (dari TODO lama)

Prioritas publik/berguna:
- `mu.getManyPaginated`, `region.getById`, `alliance.getByIds`, `user.getUserSkills`, `battle.getActiveBattlesByCountry`, `mercenaryContractAuction.getActiveAuctions`, `giveaway.getManyPaginated`, `election.getElections`.
- Endpoint yang dipakai web tapi belum dijadwalkan (lihat daftar lama): putuskan per endpoint `static/paged/stream/watchlist/on-demand`.

Hutang teknis:
- Alihkan fetch langsung ke `upstream()` (`server.ts` W2/trpc/market series, `country-regions.ts`, `country-refresh.ts`, `item-detail.ts`, `_shared/playerDamage.ts`, `src/utils/batchUsers.ts`, `scripts/_shared/warera.ts`).
- Pisah flag egress worker vs web (`ALLOW_API_EGRESS` sekarang satu proses).
- Isi `ingest_runs.finished_at`.
- Dedupe cursor/history kalau `nextCursor` kosong.
- tRPC batch asli saat egress (batchApi2 sekarang sequential).

Jangan jadwalkan endpoint removed/deprecated:
- Removed: `sanction.getPaginated`, `workOffer.getById`, `workOffer.getWorkOffersPaginated`, `workOffer.getWageStats`, `workOffer.getWorkOfferByCompanyId`, `work.getStatsByWorker`, `work.getStatsByWorkerAndCompany`, `worker.getTotalWorkersCount`, `worker.getWorkers`.
- Deprecated: `upgrade.getMapUpgrades`, `upgradeConstruction.getMapConstructions`, `ranking.getRanking`.
