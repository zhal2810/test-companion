-- supabase/donation_tx.sql
-- Ingest donasi per negara agar tidak perlu scan API berulang kali.

create table if not exists donation_tx (
  tx_id text primary key,
  country_id text not null,
  donor_id text not null,
  money numeric not null default 0,
  created_at timestamptz not null,
  inserted_at timestamptz not null default now()
);

-- Index untuk filter per negara & waktu
create index if not exists donation_tx_country_created_idx
  on donation_tx (country_id, created_at desc);

-- Tabel state ingest (pelacak halaman terakhir)
create table if not exists donation_ingest_state (
  country_id text primary key,
  last_cursor text,
  newest_seen_at timestamptz,
  updated_at timestamptz default now()
);

-- Views for quick summaries (optional, bisa dibuat lewat SQL editor nanti)
-- view: total donasi minggu ini per negara
create or replace view donation_week_view as
select
  country_id,
  extract(week from created_at) as week_num,
  extract(year from created_at) as year_num,
  sum(money) as total_money,
  count(*) as tx_count,
  count(distinct donor_id) as unique_donors
from donation_tx
where created_at >= date_trunc('week', now()) - interval '7 day'
group by country_id, extract(year from created_at), extract(week from created_at);
