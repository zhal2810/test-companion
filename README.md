
## Test Companion (ERA Production Planner)

Test Companion is a full-stack web application for analyzing in-game production, market intelligence, and company operations. This repository contains a Vite + React frontend and an Express-based backend used as a local API proxy.

## Fitur

- Market Intelligence: data pasar waktu-nyata, grafik harga, dan analitik perdagangan
- Company Analysis: metrik kinerja perusahaan dan pelacakan rantai pasok
- Production Management: penjadwalan produksi dan optimasi sumber daya
- Order Management: buku order dan ledger transaksi
- Charting: candlestick dan grafik harga dengan `lightweight-charts`

## Struktur Proyek

```
test-companion/
├── src/                   # Frontend React
├── functions/api/         # Endpoint API (serverless / functions)
├── public/                # Static assets
├── server.ts              # Backend/Proxy server
├── vite.config.ts
├── tsconfig.json
└── package.json
```

## Prasyarat

- Node.js 26+ (lihat `package.json` `engines`)
- npm atau yarn

## Instalasi

1. Pasang dependensi:

```bash
npm install
```

2. Buat file `.env` di root (opsional, untuk mengatur endpoint API):

```env
VITE_API_BASE_URL=http://localhost:5000
VITE_GAME_API_ENDPOINT=https://api.era-game.com
```

3. Jalankan secara lokal

Terminal 1 - Backend server:

```bash
npm run dev
```

Terminal 2 - Frontend (Vite):

```bash
npm run dev:client
```

## Script (sesuai `package.json`)

- `npm run dev:client` — jalankan Vite dev server
- `npm run dev` — jalankan server backend (tsx server.ts)
- `npm run build` — build client & bundle server
- `npm run build:client` — build client saja
- `npm start` — jalankan server produksi (`node dist/server.cjs`)
- `npm run preview` — preview build client
- `npm run clean` — hapus artifact build (perintah `rm -rf` di package.json; pada Windows gunakan alternatif)
- `npm run lint` — jalankan TypeScript typecheck

Catatan: `npm run clean` menggunakan `rm -rf` yang mungkin tidak ada di PowerShell; gunakan `rimraf` atau hapus folder `dist` secara manual pada Windows.

## Build & Deployment

```bash
npm run build
npm start
```

## Konfigurasi & Lokasi Kode Penting

- Client HTTP client: [src/api/apiClient.ts](src/api/apiClient.ts)
- Proxy / handler eksternal: [src/utils/proxyHandler.ts](src/utils/proxyHandler.ts)
- Endpoint functions: `functions/api/` (lihat subfolder seperti `market`, `tracker`, `warera`)

## Daftar Endpoint (ringkasan)

- `GET /api/market/items`
- `GET /api/market/stats`
- `GET /api/tracker/prices`
- `GET /api/tracker/candles?itemCode=&tf=`
- `GET /api/tracker/bursa-ingest?itemCode=`
- `GET /api/tracker/donations?countryId=&weekStart=`
- `GET /api/tracker/market-tax?countryId=&weekStart=`
- `GET /api/market/offers/[itemCode]`
- `GET /api/stats/item/[item]`
- `GET /api/warera/...` (lihat `functions/warera`)
- `GET /api/health`

## Troubleshooting

- Jika API tidak terhubung: periksa `VITE_API_BASE_URL` dan jalankan backend
- Jika build gagal: periksa versi Node.js dan jalankan `npm run lint` untuk cek TypeScript

## Lisensi

Lihat file LICENSE untuk detail lisensi.

---

Jika Anda ingin saya menambahkan bagian lain (contoh konfigurasi `.env`, screenshot, atau instruksi deploy), beri tahu dan saya akan memperbarui README lagi.

1. Tambah bullet di ## Fitur (setelah Charting)
- Combat Optimizer: NSGA-II untuk build Soldier/Profiteer, gear mix, target net/1k, dan perbandingan harga pasar live
2. Section baru — taruh sebelum ## Struktur Proyek
## Combat Optimizer (`/tools/optimizer`)

Optimizer mencari alokasi skill + gear dengan NSGA-II. Dua goal:

- **Soldier** — urutkan kartu dari damage tertinggi (`stats.dPD`).
- **Profiteer** — headline `case/hari`, plus baris `loot profit` = `case + scrap − total cost`.

### Satu angka damage
Kartu, peringkat, target damage, dan net/1k memakai `stats.dPD` (damage pada window aktif). `stats.dPDCycle` dihitung tapi hanya info siklus pil — tidak dipakai untuk ranking. `eco.damage === stats.dPD`.

Model combat: miss = setengah damage dan tidak loot; crit independen dari miss; dodge hanya menghemat HP/durability armor, tidak mengurangi damage maupun loot; case = `lootRate × hits × min(1, precision/100)`.

### Konvensi tanda ekonomi
`net cost` = uang keluar − uang masuk, jadi **minus itu untung**.

| Field | Rumus | Arti |
| --- | --- | --- |
| `net` | `revenue − totalCost` | `+` = untung |
| `netCostSigned` | `−net` | `−` = untung |
| `netCostPer1k` | `(totalCost − revenue) / damage × 1000` | `−` = untung |
| `costPer1k` | `totalCost / damage × 1000` | selalu `+`, biaya kotor |

Contoh kartu 8h:
```text
biaya    = gear 726,0 + consumables 133,8        = 859,8
income   = scrap 187,3 + case 201,3 + rate 142,9
         + battle loot 207,2 + company 88,1 + base 93,6 = 920,4
net      = 920,4 − 859,8                          = +60,6 G
damage   ≈ 1.790.000
netPer1k = 60,6 / 1.790.000 × 1000                = +0,034
netCostPer1k                                      = −0,034
Jadi net +60,7 (total untung) dan 8h net cost −0,034 (untung yang sama per 1.000 damage) adalah angka yang sama dalam dua skala. cost /1k dmg 0,4813 adalah biaya kotor sebelum pendapatan dikurangkan.
Komponen ekonomi: wear + ammo + food + pill − scrap − case − rate/1k − battle loot − company − base income. Employee income ditampilkan terpisah, tidak masuk skor. Toggle Cost Factors: Cases, Scrap, Companies, Base income, Battle loot (off|ceiling|average). Kontrak hanya satu sumber: ratePer1k; field battleLootRate di context dipakai untuk membandingkan kartu referensi.
Gear mix
Genome = base tier (rare 2 … mythic 5) + 5 offset slot ±1 (weapon, helmet, chest+pants, boots, gloves) + gen ammo (none/light/medium/heavy) + gen food (bread/steak/cookedFish).
- Set armor/weapon minimal rare; tidak ada fallback ke item murah — build dengan slot kosong ditolak.
- price <= 0 dibuang dari opsi.
- Ammo hanya dipakai kalau weapon bukan knife.
- Kombinasi rarity yang jaraknya lebih dari ±1 dari base tier ditolak dengan pesan jelas.
Harga gear dari gameStat.getEquipmentAvgByCode; consumable dari itemTrading.getPrices; harga pil mengikuti cocain.
Seleksi kartu
NSGA-II: populasi 40, 16 generasi, Pareto + crowding di P ∪ Q, archive untuk pool akhir. optimizePlan pakai beam 300 dengan bin SP/4 : PP.
Kartu dipilih untuk 10 target net/1k dari −0,10 sampai max(0,1, min(0,5, net/1k terbaik)). Untuk tiap target:
λ     = 1000 / target
score = dPD + λ × netCostSigned
Kandidat diurutkan dari yang terdekat ke target, lalu score sebagai tie-break._sketch Satu kartu GOLD deterministik (damage maksimal) tetap ditambahkan.
File terkait
- src/data/combatConfig.ts — model combat, biaya, harga gear, simulasi
- src/data/optimizerV2.ts — context, genome, NSGA-II, ekonomi, seleksi kartu
- src/components/tools/optimizer/OptimizerPage.tsx — UI goal, pins, cost factors, kartu
- src/api/apiClient.ts — harga pasar + rata-rata equipment
Cek cepat: npm run lint dan npm run build.

Typo di draft: "tie-break._sketch" — fix before final. I'll write clean in final.

Need final answer: tell switch agent, provide draft. Terse.</think:6124c78e>Plan mode aktif — belum bisa edit. Ini teks siap paste. Switch agent buat masang.

**1. Bullet baru di `## Fitur`**
```md
- Combat Optimizer: NSGA-II untuk build Soldier/Profiteer, gear mix, target net/1k, dan harga pasar live
2. Section baru — sebelum ## Struktur Proyek
## Combat Optimizer (`/tools/optimizer`)

Optimizer mencari alokasi skill + gear dengan NSGA-II. Dua goal:

- **Soldier** — kartu diurut dari damage tertinggi (`stats.dPD`).
- **Profiteer** — headline `case/hari`, plus baris `loot profit` = `case + scrap − total cost`.

### Satu angka damage
Kartu, peringkat, target damage, dan net/1k memakai `stats.dPD` (damage window aktif). `stats.dPDCycle` hanya info siklus pil, tidak dipakai ranking. Berlaku `eco.damage === stats.dPD`.

Model combat: miss = setengah damage dan tidak loot; crit independen dari miss; dodge hanya menghemat HP/durability armor; case = `lootRate × hits × min(1, precision/100)`.

### Konvensi tanda ekonomi
`net cost` = uang keluar − uang masuk, jadi **minus itu untung**.

| Field | Rumus | Arti |
| --- | --- | --- |
| `net` | `revenue − totalCost` | `+` = untung |
| `netCostSigned` | `−net` | `−` = untung |
| `netCostPer1k` | `(totalCost − revenue) / damage × 1000` | `−` = untung |
| `costPer1k` | `totalCost / damage × 1000` | selalu `+`, biaya kotor |

Contoh kartu 8h:
```text
biaya    = gear 726,0 + consumables 133,8                     = 859,8
income   = scrap 187,3 + case 201,3 + rate 142,9
         + battle loot 207,2 + company 88,1 + base 93,6       = 920,4
net      = 920,4 − 859,8                                       = +60,6 G
damage   ≈ 1.790.000
netPer1k = 60,6 / 1.790.000 × 1000                             = +0,034
netCostPer1k                                                   = −0,034
net +60,7 (untung total) dan 8h net cost −0,034 (untung per 1.000 damage) adalah angka sama dalam dua skala. cost /1k dmg 0,4813 = biaya kotor sebelum pendapatan.
Rumus ekonomi: wear + ammo + food + pill − scrap − case − rate/1k − battle loot − company − base income. Employee income tampil terpisah, tidak masuk skor. Toggle Cost Factors: Cases, Scrap, Companies, Base income, Battle loot (off|ceiling|average). Kontrak satu sumber di ratePer1k; battleLootRate di context untuk banding kartu referensi.
Gear mix
Genome = base tier (rare 2 … mythic 5) + 5 offset slot ±1 (weapon, helmet, chest+pants, boots, gloves) + gen ammo (none/light/medium/heavy) + gen food (bread/steak/cookedFish).
- Armor/weapon minimal rare. Tidak ada fallback murah — slot kosong membuat build ditolak.
- price <= 0 dibuang dari opsi.
- Ammo hanya dipakai jika weapon bukan knife.
- Kombinasi rarity lebih dari ±1 dari base tier ditolak dengan pesan jelas.
Harga gear dari gameStat.getEquipmentAvgByCode, consumable dari itemTrading.getPrices, pil mengikuti cocain.
Seleksi kartu
NSGA-II: populasi 40, 16 generasi, Pareto + crowding di P ∪ Q, archive untuk pool akhir. optimizePlan pakai beam 300 dengan bin SP/4 : PP.
Kartu dipilih untuk 10 target net/1k dari −0,10 sampai max(0,1, min(0,5, net/1k terbaik)). Tiap target:
λ     = 1000 / target
score = dPD + λ × netCostSigned
Kandidat diurut dari yang terdekat ke target, score jadi tie-break. Satu kartu GOLD deterministik (damage maksimal) tetap ditambahkan.
File terkait
- src/data/combatConfig.ts — model combat, biaya, harga gear, simulasi
- src/data/optimizerV2.ts — context, genome, NSGA-II, ekonomi, seleksi kartu
- src/components/tools/optimizer/OptimizerPage.tsx — UI goal, pins, cost factors, kartu
- src/api/apiClient.ts — harga pasar + rata-rata equipment