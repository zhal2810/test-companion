-- migration/era_upstream.sql
-- Upstream cache + ingest helpers (WarEra api2 only fetched on VPS)
-- Apply to Postgres (127.0.0.1:3002 via PostgREST on VPS)

CREATE TABLE IF NOT EXISTS upstream_cache (
  cache_key  text PRIMARY KEY,
  procedure  text NOT NULL,
  params     jsonb NOT NULL DEFAULT '{}'::jsonb,
  body       jsonb,
  status     int,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  error_msg  text
);
CREATE INDEX IF NOT EXISTS idx_upstream_cache_procedure ON upstream_cache (procedure);
CREATE INDEX IF NOT EXISTS idx_upstream_cache_expires_at ON upstream_cache (expires_at);

CREATE TABLE IF NOT EXISTS upstream_cursor (
  procedure  text NOT NULL,
  scope      text NOT NULL,
  cursor     text,
  page       int,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (procedure, scope)
);

CREATE TABLE IF NOT EXISTS ingest_watchlist (
  entity_type  text NOT NULL,
  entity_id    text NOT NULL,
  status       text NOT NULL DEFAULT 'pending', -- pending | running | done | failed
  attempts     int  NOT NULL DEFAULT 0,
  requested_at timestamptz NOT NULL DEFAULT now(),
  last_attempt timestamptz,
  last_error   text,
  PRIMARY KEY (entity_type, entity_id)
);
CREATE INDEX IF NOT EXISTS idx_ingest_watchlist_status ON ingest_watchlist (status, requested_at);

CREATE TABLE IF NOT EXISTS ingest_runs (
  id         bigserial PRIMARY KEY,
  worker     text NOT NULL,
  tier       text,
  procedure  text,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  items      int,
  ok         bool,
  error      text
);
CREATE INDEX IF NOT EXISTS idx_ingest_runs_worker_started ON ingest_runs (worker, started_at DESC);

-- Stream history tables (raw inserts, 90d retention via prune script)
CREATE TABLE IF NOT EXISTS battle_history (
  id         bigserial PRIMARY KEY,
  battle_id  text,
  payload    jsonb NOT NULL,
  captured_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_battle_history_battle_id ON battle_history (battle_id);
CREATE INDEX IF NOT EXISTS idx_battle_history_captured_at ON battle_history (captured_at);

CREATE TABLE IF NOT EXISTS event_history (
  id         bigserial PRIMARY KEY,
  event_id   text,
  payload    jsonb NOT NULL,
  captured_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_event_history_event_id ON event_history (event_id);
CREATE INDEX IF NOT EXISTS idx_event_history_captured_at ON event_history (captured_at);

CREATE TABLE IF NOT EXISTS txn_history (
  id         bigserial PRIMARY KEY,
  tx_id      text,
  item_code  text,
  tx_type    text,
  payload    jsonb NOT NULL,
  captured_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_txn_history_tx_id ON txn_history (tx_id);
CREATE INDEX IF NOT EXISTS idx_txn_history_captured_at ON txn_history (captured_at);

CREATE TABLE IF NOT EXISTS donation_history (
  id         bigserial PRIMARY KEY,
  donation_id text,
  payload    jsonb NOT NULL,
  captured_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_donation_history_captured_at ON donation_history (captured_at);
