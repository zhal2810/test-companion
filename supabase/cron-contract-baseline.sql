-- ==============================================================================
-- Worker baseline kontrak: jalankan di SQL Editor project CORE.
-- Ganti <APP_BASE_URL> dengan domain app (mis. https://era-production-planner.pages.dev).
--
-- Record mulai dari saat job ini aktif. Tidak bisa backfill ke awal battle:
-- API ranking hanya kasih value kumulatif sekarang, bukan histori per MU.
-- Job tiap 15 detik — akurasi baseline ±15 detik.
-- ==============================================================================
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule(jobid) from cron.job where jobname = 'contract-baseline-15s';

select cron.schedule(
  'contract-baseline-15s',
  '15 seconds',
  $$
  select net.http_get(
    url := 'https://<APP_BASE_URL>/api/tracker/contract-baseline-ingest'
  )
  $$
);

-- Cek: select jobid, jobname, schedule, active from cron.job where jobname = 'contract-baseline-15s';
-- Hapus: select cron.unschedule('contract-baseline-15s');
