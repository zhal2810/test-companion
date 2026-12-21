# plan_vps.md — rencana penerapan ke VPS (`/opt/era`, user `zxz`)

Target: semua damage tersimpan (`battle_damage` / `battle_damage_agg`), `Top Damage` selalu top-10,
`/saya/profil` "Damage Hari Ini" dibaca dari DB (tidak scan ulang api2 setiap buka).

Repo: `/home/zxz/era-repo` (git). Runtime: `/opt/era` (BUKAN git — file yang dijalankan harus ada
di sini juga). Docs: `docs/DEPLOY-VPS.md`, `docs/ARCHITECTURE.md`, `AGENTS.md`.

## 0. Posisi saat ini (repo, belum deploy)

| Item | Lokasi | Status |
| --- | --- | --- |
| `battle_damage` / `battle_damage_agg` + `side` di PK | `migration/era_battle_damage.sql` | belum terapply |
| RPC `top_damage_countries/mus/players`, `player_damage_daily`, `player_damage_daily_range` | `migration/era_top_damage_rpc.sql` | belum terapply |
| Ingest Python (`scripts/battle_damage_ingest.py`) | repo | `MAX_RANK_BATTLES=10_000`, `MAX_RANK_PAGES=400`, `RANK_REFRESH_SECONDS=600` |
| Ingest TS (`functions/api/_shared/ingest.ts`) | repo | dedupe/upsert pakai `side` |
| API server `/api/tracker/player-damage` DB-first (TTL 15m) | `server.ts` | belum deploy |
| `/api/tracker/top-damage` cache 60s + header | `server.ts` + `functions/api/tracker/top-damage.ts` | belum deploy |
| UI `SayaProfile` (DB badge, riwayat 7 hari, `fromDb`) | `src/components/SayaProfile.tsx` | belum build |
| `TopDamagePanel` (tidak kosong rows saat ganti grup) | `src/components/TopDamagePanel.tsx` | belum build |
| Timer `era-battle-damage` (15m) | repo (`deploy/systemd`) | belum sync ke `/opt/era` |

Keterbatasan yang perlu diketahui:
- Ingest Python/TS hanya menulis baris untuk yang muncul di `battleRanking.getRanking`
  (user dengan damage 0 tidak di row). Jadi `battle_damage` = "battle yang tercantum", bukan 100% damage.
- Leaderboard = cakupan baris `battle_damage_agg` yang tersedia, bukan seluruh damage hari ini.
- Ingestion jalan dari VPS (api2 egress). Lokal tanpa `ALLOW_API_EGRESS` tidak ingest.

## 1. Cek awal VPS (read-only)

```bash
cd /home/zxz/era-repo
git status --short && git log --oneline -3
bash scripts/doctor.sh

# runtime vs repo
ls -l /opt/era/dist/server.cjs /opt/era/migration/era_top_damage_rpc.sql 2>&1
systemctl is-active era-web postgrest-era postgresql nginx
curl -fsS http://127.0.0.1:3000/api/health

# tabel & PK yang dipakai
sudo -u postgres psql -d era -c "\d battle_damage"
sudo -u postgres psql -d era -c "\d battle_damage_agg"
sudo -u postgres psql -d era -c "select count(*), max(battle_date) from battle_damage;"
sudo -u postgres psql -d era -c "select count(*) from battle_damage_agg;"
```

Catatan: `doctor.sh` cek drift `scripts/cron`, `deploy/systemd`, top-level `scripts/*.sh`,
`migration` — jadi kalau migration baru dipasang, `/opt/era/migration` harus ikut (lihat §6).

## 2. Backup DB (wajib sebelum DDL/UPDATE)

```bash
mkdir -p /tmp/era-backup
STAMP=$(date +%Y%m%d-%H%M%S)
sudo -u postgres pg_dump -d era -Fc -f "/tmp/era-backup/era-pre-battledamage.$STAMP.dump"
ls -l "/tmp/era-backup/era-pre-battledamage.$STAMP.dump"
```
Restore bila perlu: `sudo -u postgres pg_restore -d era --clean --if-exists <file>`.

Kalau lebih aman: dump juga tabel yang akan diubah:
`pg_dump -d era -t battle_damage -t battle_damage_agg -t battles_meta`.

## 3. Terapkan schema/baru (DDL) — psql admin, bukan PostgREST

Urutan penting: **backfill dulu, ganti PK belakangan**, supaya tidak ada window data hilang.

```bash
cd /opt/era/migration

# 3a. tabel/view/baru (aman, IF NOT EXISTS) — menangani kasus table belum ada
sudo -u postgres psql -v ON_ERROR_STOP=1 -d era -f era_battle_damage.sql
sudo -u postgres psql -v ON_ERROR_STOP=1 -d era -f era_top_damage_rpc.sql
sudo -u postgres psql -d era -c "NOTIFY pgrst, 'reload schema';"
```

`era_battle_damage.sql` memakai `CREATE TABLE IF NOT EXISTS` → kalau `battle_damage` sudah ada
dengan PK lama, **tidak ada yang berubah**. Itu normal. Yang perlu dicek setelahnya (§3b).

### 3b. Backfill PK baru (hanya kalau tabel sudah ada data & PK lama)

`migration/era_top_damage_rpc.sql` blok komentar berisi SQL-nya. Yang dijalankan (admin/psql):

```sql
-- 1) Cek duplikat tanpa side (harus 0 sebelum ganti PK)
select battle_id, user_id, count(*)
from battle_damage group by 1,2 having count(*) > 1;

-- 2) Kalau ada duplikat: pilih baris terbaru per (battle_id,user_id)
begin;
create temporary table bd_keep on commit drop as
select distinct on (battle_id, user_id) *
from battle_damage order by battle_id, user_id, captured_at desc;
truncate battle_damage;
insert into battle_damage select * from bd_keep;
commit;
```

Lalu ganti PK (kedua tabel):

```sql
alter table battle_damage drop constraint battle_damage_pkey;
alter table battle_damage add constraint battle_damage_pkey primary key (battle_id, user_id, side);

alter table battle_damage_agg drop constraint battle_damage_agg_pkey;
alter table battle_damage_agg add constraint battle_damage_agg_pkey
  primary key (battle_id, group_type, group_id, side);
```

Kalau `battle_damage` masih kosong (belum pernah di-ingest): lewati backfill, cukup ganti PK.

Setelah DDL:
```bash
sudo -u postgres psql -d era -c "NOTIFY pgrst, 'reload schema';"
sudo -u postgres psql -d era -c "\d battle_damage"   # PK harus (battle_id,user_id,side)
```
Konfirmasi (jangan pakai `v_battle_damage_country_daily` sebagai jalur utama — bisa stale karena join `battles_meta`):
```sql
select battle_date, sum(damage) as total, count(distinct battle_id) as battles
from battle_damage where battle_date = current_date group by 1;
select count(*), count(distinct battle_id) from battle_damage_agg
where battle_date = current_date and group_type in ('country','mu');
```

**Syarat:** jangan run saat ingest berjalan. Kalau timer `era-battle-damage` 15 menit berjalan,
tunggu jendela rendah atau stop sementara: `sudo systemctl stop era-battle-damage.timer` →
jalankan DDL → `start` lagi.

## 4. Pasang code baru ke VPS (server + frontend)

```bash
cd /home/zxz/era-repo
npm run lint                     # tsc --noEmit, harus 0 error

# backend (esbuild bundle + restart era-web + cek health)
bash scripts/deploy-server.sh
#   -> esbuild server.ts, backup server.cjs.bak.<ts>, copy, systemctl restart era-web,
#      poll /api/health ~10s. If gagal: jangan lanjut, lihat journalctl.
```

Frontend (TIDAK ikut `deploy-server.sh`):
```bash
npm run build:client
stamp=$(date +%Y%m%d-%H%M%S)
mkdir -p "/opt/era/dist.bak.frontend.$stamp"
cp -a /opt/era/dist/index.html /opt/era/dist/assets /opt/era/dist/_redirects* "/opt/era/dist.bak.frontend.$stamp/"
cp -a dist/index.html dist/assets dist/favicon.svg dist/_redirects* /opt/era/dist/
```
Jangan copy sebagian `assets/` (index.html baru referenc hash lama → 404).

### Sync runner cron + systemd + migration (copy kedua-duanya)
```bash
cd /home/zxz/era-repo
cp -a scripts/cron/. /opt/era/scripts/cron/
cp -a deploy/systemd/. /opt/era/deploy/systemd/
cp -a migration/. /opt/era/migration/
chmod 0755 /opt/era/scripts/cron/*.sh
sudo bash /opt/era/scripts/install-timers.sh
# verify: systemctl list-timers 'era-*' --all --no-pager | grep battle
```
`install-timers.sh` membaca `/opt/era/deploy/systemd` (hardcoded), BUKAN repo. Timer
`era-battle-damage` harus di list: 15m, `OnBootSec=180s`, `TimeoutStartSec=300`.

Kalau timer perlu dijalankan cepat untuk test: `sudo systemctl start era-battle-damage.service`
atau `install-timers.sh --run-now` (ini start SEMUA timer — hati-hati).

## 5. Tes setelah deploy (VPS, dari shell)

```bash
# a. health + bundle baru
curl -fsS http://127.0.0.1:3000/api/health
stat -c '%y' /opt/era/dist/server.cjs        # harus baru
journalctl -u era-web -n 30 --no-pager

# b. DB ada data (butuh ingest sudah jalan sekali)
sudo -u postgres psql -d era -c "
select battle_date, count(*) rows, count(distinct battle_id) battles, sum(damage) damage
from battle_damage group by 1 order by 1 desc limit 5;"

# c. leaderboard mu (2x: yang kedua harus dari cache 60s, body sama)
curl -fsS 'http://127.0.0.1:3000/api/tracker/top-damage?group=mu&limit=10' | head -c 800
curl -fsS 'http://127.0.0.1:3000/api/tracker/top-damage?group=mu&limit=10' | head -c 800

# d. player-damage DB-first (harus source=db, fromDb=true, battles=[] total dari SUM)
UID=<user_id>
curl -fsS "http://127.0.0.1:3000/api/tracker/player-damage?userId=$UID"
# -> total harus ==:
sudo -u postgres psql -d era -c "
select sum(damage), count(distinct battle_id) from battle_damage
where user_id='$UID' and battle_date = current_date;"

# e. riwayat 7 hari
curl -fsS "http://127.0.0.1:3000/api/tracker/player-damage-history?userId=$UID&days=7"

# f. paksa scan (kalau DB kosong/usang) — cek fallback & scan tidak error
curl -fsS "http://127.0.0.1:3000/api/tracker/player-damage?userId=$UID&refresh=1"

# g. RPC langsung (kalau ada di DB)
KEY=$(cat /opt/era/.postgrest-service-key)
curl -fsS -X POST http://127.0.0.1:3002/rest/v1/rpc/player_damage_daily_range \
  -H "apikey: $KEY" -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -d "{\"p_user_id\":\"$UID\",\"p_days\":7}"
```

Cek log ingest (ops): `journalctl -u era-battle-damage -n 100 --no-pager` — harus tidak ada
`gagal`, dan jumlah baris naik dibanding sebelumnya (sebelum ingest dibatasi 8 battle/2 halaman).

## 6. Verifikasi frontend di browser

- `/saya/profil` (akun sendiri): baris "Damage Hari Ini" → total dari DB, badge `DB`,
  jumlah battle = `count(distinct battle_id)` DB (bukan jumlah row), dan bila DB kosong tetap
  muncul total dari stat/scan (tidak flicker).
- `/saya/profil` profil lain: memakai `userId` itu sendiri, tanpa `&refresh=1`.
- Home: panel "Top damage" → ganti User/MU/Country; rows tidak hilang saat ganti grup (flicker).
- Hard refresh / cek Network: `/api/tracker/player-damage` dipanggil 1x per profil (bukan tiap
  render); refresh profil sendiri memang `&refresh=1`.
- Kalau ada lambat/flicker pertama: hitung dari `scannedAt` (max `captured_at` DB) — kalau > 15m,
  server akan scan api2 (bukan bug).

## 7. Rollback (per lapis)

| Komponen | Cara |
| --- | --- |
| Server bundle | `cp -a /opt/era/dist/server.cjs.bak.<ts> /opt/era/dist/server.cjs && sudo systemctl restart era-web` |
| Frontend | copy `index.html`/`assets` balik dari `/opt/era/dist.bak.frontend.<ts>/` |
| Timer/unit | restore file di `/opt/era/deploy/systemd`, `sudo bash /opt/era/scripts/install-timers.sh` |
| DDL/PK | **jangan** revert PK tanpa dump (§2). Bila butuh: restore dump lama `pg_restore --clean` (hilang data baru) — lebih baik: tambahkan backfill balik atau biarkan PK baru (tidak merusak data lama, justru baris tanpa `side` akan gagal insert sampai diisi `side`). |
| Source | `git -C /home/zxz/era-repo log --oneline`, revert commit, `deploy-server.sh` |

Catatan PK lama→baru: baris lama (tanpa `side`) masih ada di tabel; insert baru dengan `side`
selama tidak ada duplikat (battle,user,side). Kalau ada baris lama `side=''`, ingest akan
menanggapinya sebagai baris lain → sebaiknya UPDATE dulu `set side='attacker' where side=''`
(atau backfill pilih sisi berdasarkan `battles_meta.attacker_country`).

## 8. Setelah stabil: loot (sesuai keputusan sebelumnya)

- Loader: `battleLootSummary.getByBattleAndUser` via tRPC batch, per `battleId` (cap, mis. 20),
  cache pendek (<15m), hanya untuk battle yang muncul di riwayat/damage hari ini.
- UI: list item per battle (item + qty + side/battle), `SayaProfile` / panel top damage.
- Loot juga butuh data sumber (battle loot) — belum ada schema/ingest; cek dulu sumbernya
  sebelum implementasi.

## 9. Daftar perintah ringkas (urut)

```bash
# 1 backup
STAMP=$(date +%Y%m%d-%H%M%S); sudo -u postgres pg_dump -d era -Fc -f /tmp/era-backup/era-pre.$STAMP.dump
# 2 DDL + backfill PK (jika tabel sudah ada data) + reload schema
sudo -u postgres psql -v ON_ERROR_STOP=1 -d era -f /opt/era/migration/era_battle_damage.sql
sudo -u postgres psql -v ON_ERROR_STOP=1 -d era -f /opt/era/migration/era_top_damage_rpc.sql
sudo -u postgres psql -d era -c "NOTIFY pgrst, 'reload schema';"
# 3 sync file runtime + timer
cp -a scripts/cron/. /opt/era/scripts/cron/ && cp -a deploy/systemd/. /opt/era/deploy/systemd/ \
  && cp -a migration/. /opt/era/migration/ && chmod 0755 /opt/era/scripts/cron/*.sh
sudo bash /opt/era/scripts/install-timers.sh
# 4 deploy server + frontend
npm run lint && bash scripts/deploy-server.sh
npm run build:client
cp -a dist/index.html dist/assets dist/favicon.svg dist/_redirects* /opt/era/dist/
# 5 tes
bash scripts/doctor.sh
curl -fsS 'http://127.0.0.1:3000/api/tracker/top-damage?group=mu&limit=10'
curl -fsS 'http://127.0.0.1:3000/api/tracker/player-damage?userId=<id>'
journalctl -u era-battle-damage -n 50 --no-pager
```

Catatan PowerShell (jika menjalankan dari Windows ke VPS via SSH): jangan pakai `&&`/`head`/`grep`
di shell VPS pakai bash — file ini dirancang bash. `scripts/doctor.sh` read-only, aman dijalankan kapan saja.