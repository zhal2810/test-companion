-- ==============================================================================
-- CLOUDFLARE D1 (SQLITE AT THE EDGE)
-- Jalankan via Wrangler CLI: npx wrangler d1 execute <DATABASE_NAME> --file=./d1/01_d1_schema.sql
-- ==============================================================================

-- 1. Game Config Official Cache (BOM, Upgrades, Rules)
create table if not exists game_config_cache (
  key text primary key,
  value text not null,                -- JSON stringified
  updated_at text not null default (datetime('now'))
);

-- 2. Region Mapping Dictionary (ID Region -> Nama Region)
create table if not exists regions (
  region_id text primary key,
  region_name text not null,
  country_id text default '',
  updated_at text not null default (datetime('now'))
);
create index if not exists idx_regions_name on regions(region_name);

-- 3. Live Market Prices Ticker
create table if not exists market_prices (
  item_code text primary key,
  price real not null default 0.0,
  change_24h real default 0.0,
  updated_at text not null default (datetime('now'))
);

-- 4. Country Lookup Ringkas
create table if not exists country_lookup (
  country_id text primary key,
  country_name text not null
);
create index if not exists idx_country_name on country_lookup(country_name);
