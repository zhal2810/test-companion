# AGENT.md - Dokumentasi Arsitektur & Cara Kerja Projek Era Production Planner

Dokumen ini ditujukan sebagai panduan komprehensif bagi developer/AI agent untuk memahami arsitektur, alur data, integrasi API, dan cara kerja setiap komponen dalam sistem **Era Production Planner (WarEra Companion)**.

-------

## 1. Ikhtisar Sistem (System Overview)

Projek ini adalah platform analitik dan manajemen produksi/kas negara untuk game WarEra. Platform ini terdiri dari 3 lapisan utama:
1. **Frontend (React 19 + Vite + TailwindCSS)**: Menampilkan Dashboard, Tracking Kas Negara, Market Intel, Optimizer, dan Pengelolaan Akun.
2. **Backend Serverless (Cloudflare Pages Functions)**: API gateway di `/functions/api/tracker/*` yang menghubungkan frontend dengan API Game WarEra dan Supabase.
3. **Database & Edge Functions (Supabase Postgres & Supabase Ingest Edge Function)**: Menyimpan riwayat transaksi, snapshot bursa/pajak, serta melakukan ingest berkala data game.

---

## 2. Arsitektur Komunikasi Data & API

```
[ Frontend (React) ]
        │
        ├── (Direct / API Proxy) ──> [ Cloudflare Pages Functions (/functions/api/*) ]
        │                                       │
        │                                       ├── (tRPC POST) ──> [ WarEra API (api2.warera.io) ]
        │                                       └── (REST / SQL) ──> [ Supabase Database ]
        │
        └── (Supabase Client) ──────> [ Supabase Ingest Edge Function ]
```

### Protocol & Routing Game API (`functions/api/_shared/`)
- **`api2.ts`**: Helper utama untuk mengirim `POST /trpc/{procedure}` langsung ke `https://api2.warera.io`. Menggunakan header `X-API-Key` dari token pengguna atau `OWNER_API_TOKEN` server.
- **`community.ts`**: Fallback ke proxy komunitas (`warera.realmarijn.nl`) jika API utama membalas non-200/401.
- **`week.ts`**: Standar bucketing waktu game. Semua perhitungan mingguan memakai patokan **Senin 00:00 UTC** (`weekStart`).

---

## 3. Komponen Utama Backend (`functions/api/tracker/`)

### A. Kas Negara & Biaya State
- **`state-wage-tax.ts`**: Mengambil pajak tenaga kerja live via `country.getCountryById` (`income.employeeIncomeTax` / `income.managerIncomeTax`). Jika API gagal, sistem jatuh ke data Postgres `countries.tax_income`.
- **`state-costs.ts`**: Menghitung biaya operasional negara:
  - **Oil Maintenance**: Biaya daily oil per region berdasarkan upgrade level.
  - **Paper Upkeep**: Biaya perjanjian (pact), perang, alliance.
  - **Government Wage**: Alokasi gaji menteri/presiden (% dari core dev).
  - **War Spend**: Mengagregasikan `battle_bounty` dan `mercenary_contracts`.
- **`donations.ts`**: Mengambil riwayat donasi kas negara via `transaction.getPaginatedTransactions` dengan `transactionType='donation'`. Menghitung total harian & mingguan.

### B. Trading, Market & Bursa
- **`trading-ingest.ts` & `trading-pnl.ts`**: Meng-ingest transaksi pasar negara dan menghitung P&L (Total Buy, Total Sell, Net Profit) ter-filter ketat per minggu (`weekStart`).
- **`trading-txs.ts`**: Menyediakan list transaksi trading individual untuk kalkulasi FIFO Realized Profit di frontend.
- **`market-tax.ts`**: Menghitung pajak transaksi pasar (1%) per citizen/seller.
- **`candles.ts` & `bursa-ingest.ts`**: Meng-ingest harga barang/bursa untuk membentuk grafik Candlestick.

---

## 4. Komponen Utama Frontend (`src/components/`)

### A. Dashboard (`Dashboard.tsx`)
- Container navigasi utama yang mengelola tab aktif: **Market**, **Lokasi**, **Tracking**, dan **Akun**.

### B. Tracking Panel (`TrackingPanel.tsx`)
Menampilkan ringkasan Kas Negara & Keuangan Publik:
1. **Rincian Kas Negara**:
   - **Income**: Regions Development, Transfer to Country, Foreign Citizen Work, Donation, Market Taxes, Income Taxes, Manager Income Taxes, Trading Market, Mercenary Contract Auction (Refund), Battle Bounty (Refund).
   - **Spending**: Government Wage, Transfer to Country, Battle Bounty, Mercenary Contract Auction, Merc. Contract Cancellation, Trading Market.
2. **Kalkulator FIFO (Trading Flip)**: Menghitung profit terealisasi dari aset trading yang laku terjual.
3. **Detail Donasi & Pajak**: Menampilkan Top Donatur dan Top Penjual Barang.

### C. Akun Panel (`AkunPanel.tsx`)
- Mengelola data akun pengguna, verifikasi token API, serta perhitungan share transaksi trading mingguan (`weekStart`).

---

## 5. Ingest Database (`supabase/functions/ingest/index.ts`)

Edge Function yang berjalan terjadwal atau dipicu manual:
- **`ingestCountry`**: Sinkronisasi data negara, populasi, treasury, development, dan pajak (`employeeIncomeTax` / `tax_income`).
- **`ingestTrading`**: Menarik transaksi pasar baru ke tabel `trading_tx`.
- **`ingestDonations`**: Menarik event donasi ke tabel `donations`.
- **`ingestBounty` & `ingestMercenary`**: Memproses biaya perang dan lelang merc.

---

## 6. Aturan Penulisan Kode & Konvensi

1. **Waktu & Tanggal**:
   - Selalu gunakan ISO string UTC untuk query database (`created_at.gte`, `created_at.lt`).
   - Gunakan helper `mondayOf()` untuk memastikannya tepat berada pada Senin 00:00 UTC.
2. **Handling Token & Key**:
   - Token sensitif (`OWNER_API_TOKEN`, Supabase Service Key) dilarang dikirim ke client browser. Hanya diproses di Cloudflare Pages Functions.
3. **Resiliency**:
   - Selalu sediakan fallback saat memanggil tRPC WarEra (`callApi2OrCommunity`).
   - Bila data live API gagal, gunakan data ter-ingest di Supabase DB.
