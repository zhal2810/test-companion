-- ==============================================================================
-- SUPABASE PROJECT 2 - BIGDATA: tabel tracker/bursa (tambahan)
-- Jalankan sekali di SQL Editor project BIGDATA. Idempotent (IF NOT EXISTS).
-- ==============================================================================

-- TAMBAHAN: tabel tracker per-negara / pasar (dipakai functions/api/tracker)
-- ==============================================================================

-- 7. Pemetaan seller -> negara (lookup lintas negara)
create table if not exists seller_country (
  seller_id text primary key,
  country_id text not null default '',
  username text not null default '',
  source text not null default 'api',
  verified_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists seller_country_country_idx on seller_country (country_id);

-- 8. Transaksi item market per negara (sumber pajak pasar)
create table if not exists market_tx (
  tx_id text primary key,
  country_id text not null default '',
  week_start date,
  item_code text not null default '',
  money numeric not null default 0,
  tax numeric not null default 0,
  seller_id text not null default '',
  seller_name text not null default '',
  sold_at timestamptz,
  inserted_at timestamptz not null default now()
);
create index if not exists market_tx_country_week_idx on market_tx (country_id, week_start);
create index if not exists market_tx_sold_idx on market_tx (sold_at desc);

-- 9. Transaksi trading (bursa) per negara
create table if not exists trading_tx (
  tx_id text primary key,
  country_id text not null default '',
  item_code text not null default '',
  money numeric not null default 0,
  quantity numeric not null default 0,
  unit_price numeric not null default 0,
  buyer_id text not null default '',
  seller_id text not null default '',
  buyer_country_id text not null default '',
  seller_country_id text not null default '',
  is_buy boolean not null default false,
  is_sell boolean not null default false,
  created_at timestamptz not null,
  inserted_at timestamptz not null default now()
);
create index if not exists trading_tx_country_time_idx on trading_tx (country_id, created_at desc);

-- 10. Rekap pajak pasar per negara per pekan
create table if not exists weekly_tax (
  country_id text not null,
  week_start date not null,
  total_tax numeric not null default 0,
  total_volume numeric not null default 0,
  tx_count integer not null default 0,
  seller_count integer not null default 0,
  rate numeric not null default 0,
  updated_at timestamptz not null default now(),
  primary key (country_id, week_start)
);

-- 11. State ingest per negara per pekan (cursor pagination API)
create table if not exists ingest_state (
  country_id text not null,
  week_start date not null,
  newest_seen_at timestamptz,
  oldest_covered_at timestamptz,
  done boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (country_id, week_start)
);

-- 12. Order tempur (paper cost) per battle
create table if not exists battle_orders (
  battle_id text not null,
  country_id text not null,
  side text not null default '',
  priority text not null default '',
  paper numeric not null default 0,
  discount_reason text not null default '',
  region_name text not null default '',
  vs_country_id text not null default '',
  first_seen_at timestamptz not null default now(),
  primary key (battle_id, country_id)
);
create index if not exists battle_orders_country_time_idx on battle_orders (country_id, first_seen_at desc);

-- 13. Belanja negara via law (event spend)
create table if not exists law_spend (
  event_id text primary key,
  country_id text not null default '',
  kind text not null default '',
  paper numeric,
  coins numeric,
  detail jsonb,
  created_at timestamptz not null,
  inserted_at timestamptz not null default now()
);
create index if not exists law_spend_country_time_idx on law_spend (country_id, created_at desc);

-- 14. Candle bursa multi-timeframe (agregat trading)
create table if not exists bursa_candles (
  item_code text not null,
  tf text not null,
  bucket_start timestamptz not null,
  open numeric not null default 0,
  high numeric not null default 0,
  low numeric not null default 0,
  close numeric not null default 0,
  volume numeric not null default 0,
  tx_count integer not null default 0,
  open_time timestamptz,
  close_time timestamptz,
  updated_at timestamptz not null default now(),
  primary key (item_code, tf, bucket_start)
);
create index if not exists bursa_candles_tf_time_idx on bursa_candles (tf, bucket_start desc);

-- 15. Frontier tracking candle per item (data terakhir yang sudah di-ingest)
create table if not exists bursa_frontier (
  item_code text primary key,
  newest_seen_at timestamptz,
  updated_at timestamptz not null default now()
);

-- 15b. Turnover per item per jam (retensi 3 hari)
create table if not exists item_turnover (
  item_code text not null,
  bucket_start timestamptz not null,
  money numeric not null default 0,
  quantity numeric not null default 0,
  tx_count integer not null default 0,
  buyer_count integer not null default 0,
  seller_count integer not null default 0,
  avg_price numeric not null default 0,
  updated_at timestamptz not null default now(),
  primary key (item_code, bucket_start)
);
create index if not exists item_turnover_bucket_idx on item_turnover (bucket_start desc);
create index if not exists item_turnover_item_time_idx on item_turnover (item_code, bucket_start desc);

-- 16. Ringkasan aliansi
create table if not exists alliances (
  alliance_id text primary key,
  name text not null default '',
  avatar_url text default '',
  members jsonb,
  updated_at timestamptz not null default now()
);

-- 17. Anggota aliansi
create table if not exists alliance_members (
  alliance_id text not null,
  user_id text not null,
  username text not null default '',
  country_id text not null default '',
  updated_at timestamptz not null default now(),
  primary key (alliance_id, user_id)
);

-- 18. Riwayat pasar harian (agregat harga)
create table if not exists market_history (
  item_code text not null,
  day_index integer not null,
  total_quantity numeric not null default 0,
  avg_value numeric not null default 0,
  updated_at timestamptz not null default now(),
  primary key (item_code, day_index)
);

-- 19. Harga pasar live (fallback Supabase; mirror D1 market_prices)
create table if not exists market_prices (
  item_code text primary key,
  price numeric not null default 0,
  change_24h numeric default 0,
  updated_at timestamptz not null default now()
);

-- 20. Kamus region (versi Supabase, kolom lengkap untuk tab Lokasi Mu)
create table if not exists regions (
  region_id text primary key,
  region_name text not null default '',
  code text default '',
  name text default '',
  country_id text default '',
  development numeric default 0,
  base_development numeric default 0,
  deposit_type text default '',
  deposit_bonus_percent numeric default 0,
  current_population integer default 0,
  lvl_base integer default 0,
  lvl_bunker integer default 0,
  lvl_pacification_center integer default 0,
  has_active_battle boolean default false,
  updated_at timestamptz not null default now()
);
create index if not exists regions_country_idx on regions (country_id);
