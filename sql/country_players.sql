-- supabase/country_players.sql
-- Roster user per negara (snapshot). Tabel cache terpisah dari seller_country
-- agar tidak mengubah logika atribusi yang berjalan; disimpan untuk pemakaian
-- fitur berikutnya (lookup negara user lintas negara dengan cepat).
--
-- Sumber: ekspor D:\UserIds.csv (format country_id,user_id, tanpa header).
-- Diisi oleh scripts/import-userids.ts (source='roster').

create table if not exists country_players (
  user_id       text primary key,
  country_id    text not null,
  source        text not null default 'roster',
  snapshot_date date,
  updated_at    timestamptz not null default now()
);

create index if not exists country_players_country_idx
  on country_players (country_id);
