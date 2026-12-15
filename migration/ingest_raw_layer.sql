-- migration/ingest_raw_layer.sql
-- Raw ingest layer generik (P1c). Aman dipakai bertahap.
-- Apply:
--   sudo -u postgres psql -v ON_ERROR_STOP=1 -d era < ~/era-repo/migration/ingest_raw_layer.sql
--   sudo -u postgres psql -d era -c "NOTIFY pgrst, 'reload schema';"

CREATE SCHEMA IF NOT EXISTS ingest;

CREATE TABLE IF NOT EXISTS public.ingest_endpoint_catalog (
  procedure   text PRIMARY KEY,
  domain      text NOT NULL DEFAULT '',
  mode        text NOT NULL DEFAULT 'latest', -- static|latest|paginated|timeseries
  ttl_sec     integer NOT NULL DEFAULT 120,
  tier        text NOT NULL DEFAULT 'ondemand',
  enabled     boolean NOT NULL DEFAULT true,
  notes       text NOT NULL DEFAULT '',
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ingest_raw_latest (
  procedure     text NOT NULL,
  params_hash   text NOT NULL,
  params        jsonb NOT NULL DEFAULT '{}'::jsonb,
  response      jsonb,
  response_hash text,
  http_status   integer,
  observed_at   timestamptz,
  fetched_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz,
  error_msg     text,
  PRIMARY KEY (procedure, params_hash)
);

CREATE INDEX IF NOT EXISTS idx_ingest_raw_latest_procedure_fetched
  ON public.ingest_raw_latest (procedure, fetched_at DESC);
CREATE INDEX IF NOT EXISTS idx_ingest_raw_latest_expires
  ON public.ingest_raw_latest (expires_at);
CREATE INDEX IF NOT EXISTS idx_ingest_raw_latest_response_gin
  ON public.ingest_raw_latest USING gin (response jsonb_path_ops);

CREATE TABLE IF NOT EXISTS public.ingest_raw_events (
  id            bigserial PRIMARY KEY,
  procedure     text NOT NULL,
  params_hash   text NOT NULL,
  params        jsonb NOT NULL DEFAULT '{}'::jsonb,
  response      jsonb,
  response_hash text,
  http_status   integer,
  observed_at   timestamptz,
  fetched_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ingest_raw_events_proc_fetched
  ON public.ingest_raw_events (procedure, fetched_at DESC);
CREATE INDEX IF NOT EXISTS idx_ingest_raw_events_hash_fetched
  ON public.ingest_raw_events (procedure, params_hash, fetched_at DESC);

-- Kompatibilitas: expose nama lama sebagai view bila tabel upstream_cache belum dipakai langsung.
-- Jangan drop upstream_cache otomatis (masih dipakai code lama).

GRANT ALL PRIVILEGES ON TABLE public.ingest_endpoint_catalog TO era_service;
GRANT ALL PRIVILEGES ON TABLE public.ingest_raw_latest TO era_service;
GRANT ALL PRIVILEGES ON TABLE public.ingest_raw_events TO era_service;
GRANT USAGE, SELECT ON SEQUENCE public.ingest_raw_events_id_seq TO era_service;

NOTIFY pgrst, 'reload schema';
