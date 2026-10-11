-- supabase/cron.sql
-- Jadwal ingest otomatis (pg_cron + pg_net memanggil Edge Function 'ingest').
-- Run sekali di SQL Editor. Prasyarat: function 'ingest' sudah di-deploy
-- dengan JWT verification DIMATIKAN (setting function di Dashboard).

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Bursa candles: 4 item paling basi per 5 menit (round-robin).
select cron.schedule(
  'ingest-bursa-5min',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := 'https://eszgulntqssumxljqxbw.supabase.co/functions/v1/ingest',
    headers := '{"Content-Type": "application/json"}'::jsonb,
    body := '{"entity": "bursa"}'::jsonb
  );
  $$
);

-- Market tax: 1 chunk (25 halaman) tiap 5 menit, offset 2 menit dari bursa.
select cron.schedule(
  'ingest-tax-5min',
  '2-59/5 * * * *',
  $$
  select net.http_post(
    url := 'https://eszgulntqssumxljqxbw.supabase.co/functions/v1/ingest',
    headers := '{"Content-Type": "application/json"}'::jsonb,
    body := '{"entity": "tax"}'::jsonb
  );
  $$
);

-- Citizen refresh: 1x sehari jam 03:00 UTC (dipakai juga otomatis dari tax bila basi).
select cron.schedule(
  'ingest-citizens-daily',
  '0 3 * * *',
  $$
  select net.http_post(
    url := 'https://eszgulntqssumxljqxbw.supabase.co/functions/v1/ingest',
    headers := '{"Content-Type": "application/json"}'::jsonb,
    body := '{"entity": "citizens"}'::jsonb
  );
  $$
);

-- Lihat jadwal: select * from cron.job;
-- Hapus jadwal: select cron.unschedule('ingest-bursa-5min');
