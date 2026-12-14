-- ==============================================================================
-- SUPABASE PROJECT 2 — BIGDATA
-- Tabel item_turnover: agregat turnover per item per jam (retensi 3 hari).
-- Jalankan sekali di SQL Editor project BIGDATA. Idempotent.
--
-- Sumber data: endpoint /api/tracker/item-turnover (dan /api/market/turnover)
-- menulis agregat jam-jam yang sudah LENGKAP ke tabel ini (write-through).
-- Retensi: cron `retention-item-turnover` (lihat sql/cron-bigdata.sql)
-- menghapus bucket lebih tua dari 3 hari setiap 01:00 UTC.
-- ==============================================================================

create table if not exists item_turnover (
  item_code text not null,
  bucket_start timestamptz not null,          -- awal jam (UTC)
  money numeric not null default 0,           -- total nilai transaksi (cc)
  quantity numeric not null default 0,        -- total unit
  tx_count integer not null default 0,        -- jumlah transaksi
  buyer_count integer not null default 0,     -- pembeli unik
  seller_count integer not null default 0,    -- penjual unik
  avg_price numeric not null default 0,       -- money / quantity
  updated_at timestamptz not null default now(),
  primary key (item_code, bucket_start)
);
create index if not exists item_turnover_bucket_idx on item_turnover (bucket_start desc);
create index if not exists item_turnover_item_time_idx on item_turnover (item_code, bucket_start desc);
