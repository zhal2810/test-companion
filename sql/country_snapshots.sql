-- supabase/country_snapshots.sql
-- Snapshot harian tabel countries untuk delta di tab Negara.
-- Run sekali di SQL Editor. Isi via: npx tsx scripts/snapshot-countries.ts
-- (jadwalkan harian — delta baru muncul setelah ada 2 hari berbeda).

create table if not exists country_snapshots (
  country_id text not null,
  captured_at timestamptz not null,
  wealth numeric,
  current_population numeric,
  active_population numeric,
  average_development numeric,
  primary key (country_id, captured_at)
);

-- Spesialis negara (riwayat) — tambahan 20 Okt 2026; idempoten utk DB lama.
alter table country_snapshots add column if not exists specialized_item text;
alter table country_snapshots add column if not exists production_bonus numeric;

create index if not exists country_snapshots_captured_idx
  on country_snapshots (captured_at desc);
