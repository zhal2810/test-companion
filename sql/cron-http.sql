-- AUTO-SPLIT dari sql/cron.sql (job HTTP ingest)
-- Jalankan di SQL Editor project CORE

-- BAGIAN 3 — PROJECT CORE: job HTTP ingest (butuh app ter-deploy)
-- Ganti <APP_BASE_URL> (mis. https://era-production-planner.pages.dev).
-- CATATAN: ingest bursa (bursa_frontier) ada di BAGIAN 2 (BIGDATA), bukan di sini.
-- ██████████████████████████████████████████████████████████████████████████████

-- H2. Pajak pasar: 1 negara per 5 menit (round-robin dari countries).
select cron.schedule(
  'ingest-tax-5min',
  '2-59/5 * * * *',
  $$
  select net.http_get(
    url := 'https://<APP_BASE_URL>/api/tracker/market-tax?countryId=' || c.country_id
  )
  from (
    select country_id from countries order by updated_at asc limit 1
  ) c;
  $$
);

-- H3. Refresh negara (wealth/dev/pop/strategic) 1x sehari jam 03:00 UTC.
select cron.schedule(
  'ingest-countries-daily',
  '0 3 * * *',
  $$
  select net.http_get(
    url := 'https://<APP_BASE_URL>/api/tracker/countries'
  );
  $$
);

-- Lihat jadwal : select jobid, jobname, schedule, active from cron.job order by jobid;
-- Lihat riwayat: select * from cron.job_run_details order by start_time desc limit 20;
-- Hapus jadwal : select cron.unschedule('nama-job');
