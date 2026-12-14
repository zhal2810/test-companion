-- supabase/account_tx.sql
-- Tabel riwayat transaksi per akun (NAV pribadi) — run sekali di SQL Editor.
-- Beda dengan trading_tx (per country_id, cuma tipe trading): tabel ini
-- per user_id dan menyimpan SEMUA tipe (trading, itemMarket, wage,
-- donation, openCase, ...) agar AkunPanel bisa hitung ringkasan + FIFO
-- tanpa menunggu pagination API tiap buka tab.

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
  buyer_mu_id text not null default '',
  seller_mu_id text not null default '',
  buyer_party_id text not null default '',
  seller_party_id text not null default '',
  created_at timestamptz not null,
  inserted_at timestamptz not null default now()
);

create index if not exists account_tx_user_created_idx
  on account_tx (user_id, created_at desc);

create index if not exists account_tx_user_type_idx
  on account_tx (user_id, transaction_type);
