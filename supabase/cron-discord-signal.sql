-- ==============================================================================
-- Sinyal BUY/SELL otomatis ke Discord, tiap 30 menit.
-- Jalankan HANYA di SQL Editor project CORE (mtmbhdbmlojxpgmpydur) setelah:
--   supabase functions deploy discord-signal --no-verify-jwt
-- Jangan jalankan di project BIGDATA (spqwrbxpzhdxqionwaxe).
--
-- Ganti:
--   <CRON_SECRET>  → sama dengan CRON_SECRET di Cloudflare Pages
--
-- Jangan commit file ini setelah diisi secret asli.
-- pg_net tidak bisa resolve pages.dev, jadi target adalah Edge Function supabase.co.
-- ==============================================================================
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule(jobid) from cron.job where jobname = 'discord-signal-30min';

select cron.schedule(
  'discord-signal-30min',
  '*/30 * * * *',
  $$
  select net.http_post(
    url := 'https://mtmbhdbmlojxpgmpydur.supabase.co/functions/v1/discord-signal',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', '<CRON_SECRET>'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  )
  $$
);

-- Cek jadwal : select jobid, jobname, schedule, active from cron.job where jobname = 'discord-signal-30min';
-- Cek respons: select status_code, error_msg, left(content, 300) from net._http_response order by created desc limit 5;
-- Hapus     : select cron.unschedule('discord-signal-30min');
-- Kalau job ini pernah kebuat di BIGDATA, hapus juga di SQL Editor BIGDATA:
--   select cron.unschedule('discord-signal-30min');
