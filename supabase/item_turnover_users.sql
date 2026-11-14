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

create index if not exists item_turnover_users_bucket_idx
  on item_turnover_users (bucket_start desc);

create index if not exists item_turnover_users_user_idx
  on item_turnover_users (user_id, bucket_start desc);
