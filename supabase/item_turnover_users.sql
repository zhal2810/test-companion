-- supabase/item_turnover_users.sql
-- Agregat pembeli/penjual per item per jam, dipakai untuk panel
-- "Aktivitas Pasar" (top buyer & top seller global) di halaman Bursa.
-- Jalankan sekali di SQL Editor project BIGDATA (sama dengan item_turnover).

create table if not exists item_turnover_users (
  item_code text not null,
  bucket_start timestamptz not null,
  user_id text not null,
  buy_money numeric not null default 0,
  buy_quantity numeric not null default 0,
  buy_tx_count integer not null default 0,
  sell_money numeric not null default 0,
  sell_quantity numeric not null default 0,
  sell_tx_count integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (item_code, bucket_start, user_id)
);

alter table item_turnover_users
  add column if not exists buy_mu_money numeric not null default 0,
  add column if not exists buy_country_money numeric not null default 0,
  add column if not exists buy_country_id text not null default '',
  add column if not exists sell_mu_money numeric not null default 0,
  add column if not exists sell_country_money numeric not null default 0,
  add column if not exists sell_country_id text not null default '';

create index if not exists item_turnover_users_bucket_idx
  on item_turnover_users (bucket_start desc);

create index if not exists item_turnover_users_user_idx
  on item_turnover_users (user_id, bucket_start desc);

-- Agregasi global top buyer/seller langsung di Postgres.
-- Dipakai endpoint /api/tracker/market-activity via RPC (hindari cap 1000 baris PostgREST).
create or replace function market_activity(p_hours int default 24)
returns jsonb
language sql
stable
as $$
with win as (
  select user_id, buy_money, buy_quantity, buy_tx_count,
         buy_mu_money, buy_country_money, buy_country_id,
         sell_money, sell_quantity, sell_tx_count,
         sell_mu_money, sell_country_money, sell_country_id,
         updated_at
  from item_turnover_users
  where bucket_start >= now() - make_interval(hours => greatest(1, least(p_hours, 168)))
),
buyers as (
  select user_id,
         sum(buy_money)::float8 as money,
         sum(buy_quantity)::float8 as quantity,
         sum(buy_tx_count)::bigint as tx_count,
         sum(buy_mu_money)::float8 as mu_money,
         sum(buy_country_money)::float8 as country_money,
         max(buy_country_id) as country_id
  from win
  group by user_id
  having sum(buy_money) > 0 or sum(buy_quantity) > 0
),
sellers as (
  select user_id,
         sum(sell_money)::float8 as money,
         sum(sell_quantity)::float8 as quantity,
         sum(sell_tx_count)::bigint as tx_count,
         sum(sell_mu_money)::float8 as mu_money,
         sum(sell_country_money)::float8 as country_money,
         max(sell_country_id) as country_id
  from win
  group by user_id
  having sum(sell_money) > 0 or sum(sell_quantity) > 0
),
totals as (
  select coalesce(sum(buy_money), 0)::float8 as money,
         coalesce(sum(buy_quantity), 0)::float8 as quantity,
         coalesce(sum(buy_tx_count), 0)::bigint as tx_count,
         (select count(*) from buyers) as unique_buyers,
         (select count(*) from sellers) as unique_sellers,
         (select max(updated_at) from win) as last_updated
  from win
)
select jsonb_build_object(
  'totals', jsonb_build_object(
    'money', totals.money,
    'quantity', totals.quantity,
    'txCount', totals.tx_count,
    'uniqueBuyers', totals.unique_buyers,
    'uniqueSellers', totals.unique_sellers
  ),
  'lastUpdated', totals.last_updated,
  'topBuyers', coalesce((
    select jsonb_agg(jsonb_build_object(
      'userId', x.user_id,
      'money', x.money,
      'quantity', x.quantity,
      'txCount', x.tx_count,
      'muMoney', x.mu_money,
      'countryMoney', x.country_money,
      'countryId', x.country_id
    ) order by x.money desc)
    from (select user_id, money, quantity, tx_count, mu_money, country_money, country_id from buyers order by money desc limit 10) x
  ), '[]'::jsonb),
  'topSellers', coalesce((
    select jsonb_agg(jsonb_build_object(
      'userId', x.user_id,
      'money', x.money,
      'quantity', x.quantity,
      'txCount', x.tx_count,
      'muMoney', x.mu_money,
      'countryMoney', x.country_money,
      'countryId', x.country_id
    ) order by x.money desc)
    from (select user_id, money, quantity, tx_count, mu_money, country_money, country_id from sellers order by money desc limit 10) x
  ), '[]'::jsonb)
)
from totals;
$$;
