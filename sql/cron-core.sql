-- AUTO-SPLIT dari sql/cron.sql (retensi + snapshot)
-- Jalankan di SQL Editor project CORE

-- BAGIAN 1 — PROJECT CORE
-- ██████████████████████████████████████████████████████████████████████████████
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- C1. Snapshot negara: simpan 14 hari (UI bandingkan hari ini vs kemarin).
select cron.schedule(
  'retention-country-snapshots',
  '15 0 * * *',
  $$
  delete from country_snapshots
  where captured_at < now() - interval '14 days';
  $$
);

-- C2. Wealth history user: 30 hari (kode juga prune saat menulis snapshot baru).
select cron.schedule(
  'retention-wealth-snapshots',
  '20 0 * * *',
  $$
  delete from wealth_snapshots
  where captured_at < (current_date - interval '30 days');
  $$
);

-- C3. Snapshot harian negara — DIMATIKAN.
-- Pemilik snapshot = GitHub Actions `daily-snapshot.yml` (refresh data + snapshot
-- sekaligus). Kalau cron ini ikut jalan, satu hari bisa punya 2 snapshot yang
-- hanya berjarak beberapa jam -> delta tab Negara jadi ~0% (tidak ada pertumbuhan).
-- Kalau mau pakai cron ini sebagai gantinya: aktifkan balik blok ini DAN hapus
-- step "Snapshot harian countries" dari workflow, jangan dua-duanya.
-- select cron.schedule(
--   'snapshot-countries-daily',
--   '5 0 * * *',
--   $$
--   insert into country_snapshots (
--     country_id, captured_at, wealth, current_population, active_population,
--     average_development, specialized_item, production_bonus, money,
--     core_development, total_income
--   )
--   select
--     country_id, now(), country_wealth, current_population, active_population,
--     average_development, specialized_item, production_bonus, money,
--     core_development, total_income
--   from countries
--   where country_wealth is not null;
--   $$
-- );


-- ██████████████████████████████████████████████████████████████████████████████
-- 