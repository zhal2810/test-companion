-- AUTO-SPLIT dari sql/cron.sql (retensi tabel besar)
-- Jalankan di SQL Editor project BIGDATA

-- BAGIAN 2 — PROJECT BIGDATA
-- ██████████████████████████████████████████████████████████████████████████████
create extension if not exists pg_cron;

-- B1. Cache pencarian bursa: 30 hari (trigger juga sudah ada; jaring pengaman).
select cron.schedule(
  'retention-trading-cache',
  '25 0 * * *',
  $$
  delete from trading_search_cache
  where tx_date < (current_date - interval '30 days');
  $$
);

-- B2. State ingest yang sudah selesai: 120 hari.
select cron.schedule(
  'retention-ingest-state',
  '35 0 * * *',
  $$
  delete from ingest_state
  where done = true and updated_at < now() - interval '120 days';
  $$
);

-- B3. Candle bursa: semua timeframe disimpan 30 hari (hari ke-31 dihapus).
select cron.schedule(
  'retention-bursa-candles',
  '40 0 * * *',
  $$
  delete from bursa_candles
  where bucket_start < now() - interval '30 days';
  $$
);

-- B4. Turnover per item per jam: simpan 3 hari (hari ke-3 terakhir, hari ke-4 dihapus).
select cron.schedule(
  'retention-item-turnover',
  '0 1 * * *',
  $$
  delete from item_turnover
  where bucket_start < now() - interval '3 days';
  $$
);

-- B5. Transaksi akun: simpan 30 hari (hari ke-31 dihapus).
--     /saya/transaksi window maksimal 30d, jadi FIFO/NAV tetap konsisten.
select cron.schedule(
  'retention-account-tx',
  '45 0 * * *',
  $$
  delete from account_tx
  where created_at < now() - interval '30 days';
  $$
);

-- B6. Transaksi market per negara: 30 hari.
select cron.schedule(
  'retention-market-tx',
  '50 0 * * *',
  $$
  delete from market_tx
  where coalesce(sold_at, inserted_at) < now() - interval '30 days';
  $$
);

-- B7. Transaksi trading (bursa) per negara: 30 hari.
select cron.schedule(
  'retention-trading-tx',
  '55 0 * * *',
  $$
  delete from trading_tx
  where created_at < now() - interval '30 days';
  $$
);

-- B8. Bursa: 4 item paling basi tiap 5 menit (round-robin dari bursa_frontier).
--     WAJIB di project BIGDATA: query membaca bursa_frontier yang hanya ada di sini.
--     Butuh app ter-deploy; ganti <APP_BASE_URL>.
create extension if not exists pg_net;
select cron.schedule(
  'ingest-bursa-5min',
  '*/5 * * * *',
  $$
  select net.http_get(
    url := 'https://<APP_BASE_URL>/api/tracker/bursa-ingest?itemCode=' || f.item_code || '&pages=30'
  )
  from (
    select item_code from bursa_frontier
    order by updated_at asc nulls first
    limit 4
  ) f;
  $$
);

select cron.unschedule(jobid) from cron.job where jobname = 'discover-bursa-items-5min';
select cron.unschedule(jobid) from cron.job where jobname = 'ingest-turnover-5min';
select cron.schedule(
  'discover-bursa-items-5min',
  '0-59/5 * * * *',
  $$
  select net.http_get(url := 'https://<APP_BASE_URL>/api/tracker/bursa-ingest')
  $$
);

-- B9. Ingest turnover semua item tiap 5 menit (butuh app ter-deploy).
--     Ganti <APP_BASE_URL>. Endpoint menulis agregat jam ke item_turnover & item_turnover_users.
create extension if not exists pg_net;
select cron.schedule(
  'ingest-turnover-5min',
  '3-59/5 * * * *',
  $$
  select net.http_get(
    url := 'https://<APP_BASE_URL>/api/tracker/item-turnover?itemCode=' || f.item_code || '&hours=24&pages=30'
  )
  from (
    select item_code
    from bursa_frontier
    order by item_code
  ) f;
  $$
);

-- B10. Agregat user turnover (top buyer/seller global): simpan 7 hari.
--      Panel Aktivitas Pasar bisa lihat 24 jam / 7 hari.
select cron.schedule(
  'retention-item-turnover-users',
  '10 1 * * *',
  $$
  delete from item_turnover_users
  where bucket_start < now() - interval '7 days';
  $$
);

-- TIDAK dihapus otomatis (butuh utuh):
--   work_daily, wage_tx, wage_tax, donation_tx, battle_bounty, mercenary_contracts,
--   factories, active_roster, user_profiles, countries, weekly_tax.
-- Dampak retensi 30 hari: FIFO/NAV dan PnL bursa hanya menghitung 30 hari terakhir.


-- ██████████████████████████████████████████████████████████████████████████████
-- 