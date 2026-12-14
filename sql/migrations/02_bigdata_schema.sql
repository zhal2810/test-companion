-- ==============================================================================
-- SUPABASE AKUN 2: BIG DATA & RIWAYAT TRADING DENGAN AUTO-DELETE 30 HARI
-- Jalankan di SQL Editor Supabase Project 2
-- ==============================================================================

-- 1. Database Pabrik Seluruh Dunia (~115.000 baris)
create table if not exists factories (
  factory_id text primary key,
  owner_id text not null,
  name text default '',
  item_code text not null default '',
  region_id text default '',
  region_name text default '',
  country_id text default '',
  snapshot_date date,
  updated_at timestamptz not null default now()
);
create index if not exists idx_factories_owner on factories(owner_id);
create index if not exists idx_factories_item on factories(item_code);
create index if not exists idx_factories_region on factories(region_id);
create index if not exists idx_factories_country on factories(country_id);

-- 2. Database Roster Tenaga Kerja Aktif (~21.000 baris)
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

-- 3. Database Sensus Pemain / Profil User Pilihan (~1.770 baris)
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

-- 4. Riwayat Trading On-Demand (Hanya Disimpan Jika Dicari)
-- Dilengkapi mekanisme otomatis pembersihan data > 30 hari (Rolling 30-day Retention)
create table if not exists trading_search_cache (
  id bigserial primary key,
  search_key text not null,           -- 'user:XYZ' atau 'item:ABC'
  item_code text not null,
  buyer_id text default '',
  seller_id text default '',
  quantity numeric not null default 0,
  unit_price numeric not null default 0,
  total_value numeric not null default 0,
  tx_date date not null,              -- Tanggal transaksi
  created_at timestamptz not null default now()
);

create index if not exists idx_trading_search_key on trading_search_cache(search_key);
create index if not exists idx_trading_tx_date on trading_search_cache(tx_date);

-- 5. FUNCTION & TRIGGER AUTO-DELETE (HAPUS DATA HARI KE-31 KE BELAKANG)
create or replace function purge_expired_trading_records()
returns trigger as $$
begin
  -- Menghapus data transaksi yang lebih tua dari 30 hari dari tanggal sekarang
  delete from trading_search_cache
  where tx_date < (current_date - interval '30 days');
  return new;
end;
$$ language plpgsql;

-- Pasang trigger: Dijalankan otomatis setiap ada ingest pencarian baru
drop trigger if exists trigger_purge_trading_history on trading_search_cache;
create trigger trigger_purge_trading_history
after insert on trading_search_cache
for each statement
execute function purge_expired_trading_records();

-- View pembantu untuk cek status data hari ke berapa
create or replace view v_trading_retention_status as
select 
  count(*) as total_records,
  min(tx_date) as oldest_date,
  max(tx_date) as newest_date,
  (current_date - min(tx_date)) as oldest_age_in_days
from trading_search_cache;
