-- ==============================================================================
-- SUPABASE PROJECT 2 — BIGDATA (Pabrik, Roster, Sensus, Transaksi)
-- Jalankan di database BIGDATA lokal (psql "$DB_URL" -f sql/bigdata-schema.sql)
-- Digabung dari: migrations/02_bigdata_schema.sql, account_tx.sql,
-- income_tax_schema.sql (factories versi kaya + work_daily), country_players.sql
-- CATATAN: skema `factories` digabung (union kolom versi lama & income-tax).
-- ==============================================================================

-- 1. Database Pabrik Seluruh Dunia (union skema lama + income tax)
create table if not exists factories (
  factory_id text primary key,
  owner_id text not null default '',
  name text not null default '',
  item_code text not null default '',
  region_id text not null default '',
  region_name text default '',
  country_id text not null default '',
  worker_count integer not null default 0,
  production numeric not null default 0,
  concrete_invested numeric not null default 0,
  is_full boolean not null default false,
  snapshot_date date,
  updated_at timestamptz not null default now()
);
create index if not exists idx_factories_owner on factories(owner_id);
create index if not exists idx_factories_item on factories(item_code);
create index if not exists idx_factories_region on factories(region_id);
create index if not exists idx_factories_country on factories(country_id);
create index if not exists factories_country_idx on factories (country_id, item_code);
create index if not exists factories_region_idx on factories (region_id, item_code);

-- 2. Database Roster Tenaga Kerja Aktif
create table if not exists active_roster (
  employee_id text primary key,
  company_id text not null,
  owner_id text not null,
  employee_name text not null,
  age integer not null default 0,
  wage numeric not null default 0,
  estimated_production numeric not null default 0,
  item_code text not null default '',
  retire_in_days integer not null default 0,
  updated_at timestamptz not null default now()
);
create index if not exists idx_roster_company on active_roster(company_id);
create index if not exists idx_roster_owner on active_roster(owner_id);
create index if not exists idx_roster_item on active_roster(item_code);

-- 3. Sensus Pemain: Profil User Pilihan
create table if not exists user_profiles (
  user_id text primary key,
  username text not null,
  country_id text not null default '',
  level integer not null default 1,
  prestige_level integer not null default 0,
  military_rank integer not null default 0,
  damages_count numeric not null default 0,
  avatar_url text default '',
  updated_at timestamptz not null default now()
);
create index if not exists idx_user_profiles_country on user_profiles(country_id);
create index if not exists idx_user_profiles_username on user_profiles(username);

-- 3b. Roster user per negara (lookup lintas negara, source='roster')
create table if not exists country_players (
  user_id       text primary key,
  country_id    text not null,
  source        text not null default 'roster',
  snapshot_date date,
  updated_at    timestamptz not null default now()
);
create index if not exists country_players_country_idx on country_players (country_id);

-- 4. Riwayat Trading On-Demand (Rolling 30-day retention via trigger)
create table if not exists trading_search_cache (
  id bigserial primary key,
  search_key text not null,           -- 'user:XYZ' atau 'item:ABC'
  item_code text not null,
  buyer_id text default '',
  seller_id text default '',
  quantity numeric not null default 0,
  unit_price numeric not null default 0,
  total_value numeric not null default 0,
  tx_date date not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_trading_search_key on trading_search_cache(search_key);
create index if not exists idx_trading_tx_date on trading_search_cache(tx_date);

create or replace function purge_expired_trading_records()
returns trigger as $$
begin
  delete from trading_search_cache
  where tx_date < (current_date - interval '30 days');
  return new;
end;
$$ language plpgsql;

drop trigger if exists trigger_purge_trading_history on trading_search_cache;
create trigger trigger_purge_trading_history
after insert on trading_search_cache
for each statement
execute function purge_expired_trading_records();

create or replace view v_trading_retention_status as
select
  count(*) as total_records,
  min(tx_date) as oldest_date,
  max(tx_date) as newest_date,
  (current_date - min(tx_date)) as oldest_age_in_days
from trading_search_cache;

-- 5. Transaksi per akun (NAV pribadi, semua tipe) — sumber /saya/transaksi & FIFO
create table if not exists account_tx (
  tx_id text primary key,
  user_id text not null,
  transaction_type text not null default '',
  item_code text not null default '',
  money numeric not null default 0,
  quantity numeric not null default 0,
  unit_price numeric not null default 0,
  buyer_id text not null default '',
  seller_id text not null default '',
  buyer_country_id text not null default '',
  seller_country_id text not null default '',
  created_at timestamptz not null,
  inserted_at timestamptz not null default now()
);
create index if not exists account_tx_user_created_idx on account_tx (user_id, created_at desc);
create index if not exists account_tx_user_type_idx on account_tx (user_id, transaction_type);

-- 6. Work stats harian per company (produksi engine/karyawan/self-work)
create table if not exists work_daily (
  company_id text not null,
  daily_date date not null,
  total numeric not null default 0,
  wage numeric not null default 0,
  employee_prod numeric not null default 0,
  self_work numeric not null default 0,
  automated_engine numeric not null default 0,
  inserted_at timestamptz not null default now(),
  primary key (company_id, daily_date)
);
create index if not exists work_daily_date_idx on work_daily (daily_date);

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

-- 19. Harga pasar live (fallback DB; mirror D1 market_prices)
create table if not exists market_prices (
  item_code text primary key,
  price numeric not null default 0,
  change_24h numeric default 0,
  updated_at timestamptz not null default now()
);

-- 20. Kamus region (versi DB, kolom lengkap untuk tab Lokasi Mu)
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
