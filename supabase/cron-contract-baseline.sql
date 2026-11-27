-- ==============================================================================
-- Worker baseline kontrak tiap 15 detik lewat Supabase Edge Function.
-- Jalankan di SQL Editor project CORE setelah:
--   supabase functions deploy contract-baseline --no-verify-jwt
--
-- Ganti <PROJECT_REF> dengan ref project Supabase (dari Dashboard / SUPABASE_URL).
-- Jangan pakai domain pages.dev: pg_net di project gagal resolve domain itu
-- (DNS timeout 5000 ms, request tidak pernah sampai).
--
-- Record mulai dari saat worker ini aktif. Tidak bisa backfill ke awal battle:
-- API ranking hanya kasih value kumulatif sekarang, bukan histori per MU.
-- ==============================================================================
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule(jobid) from cron.job where jobname in (
  'contract-baseline-15s',
  'contract-baseline-edge-15s'
);

select cron.schedule(
  'contract-baseline-edge-15s',
  '15 seconds',
  $$
  select net.http_post(
    url := 'https://<PROJECT_REF>.supabase.co/functions/v1/contract-baseline',
    headers := jsonb_build_object('Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  )
  $$
);

-- Cek: select jobid, jobname, schedule, active from cron.job where jobname = 'contract-baseline-edge-15s';
-- Respons: select status_code, error_msg, left(content, 200) from net._http_response order by created desc limit 5;
-- Hapus: select cron.unschedule('contract-baseline-edge-15s');
