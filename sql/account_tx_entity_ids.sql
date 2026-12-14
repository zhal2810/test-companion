-- supabase/account_tx_entity_ids.sql
-- Tambah kolom sumber dana entitas (MU / partai) ke account_tx.
-- Jalankan sekali di SQL Editor project BIGDATA (tabel account_tx ada di sana).
-- Negara sudah ada: buyer_country_id / seller_country_id.
-- Tanpa kolom ini, filter Personal / MU / Partai tidak bisa membedakan transaksi
-- yang memakai kas MU atau kas partai.

alter table account_tx add column if not exists buyer_mu_id text not null default '';
alter table account_tx add column if not exists seller_mu_id text not null default '';
alter table account_tx add column if not exists buyer_party_id text not null default '';
alter table account_tx add column if not exists seller_party_id text not null default '';
