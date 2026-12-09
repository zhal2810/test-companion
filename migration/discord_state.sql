-- ==============================================================================
-- State Discord di PostgreSQL lokal (pengganti D1 Cloudflare).
--
-- Jalankan sekali sebagai postgres:
--   sudo -u postgres psql -d era -f /opt/era/migration/discord_state.sql
--
-- Tabel:
--   discord_signal_state  → dedupe sinyal BUY/SELL otomatis (cron 30 menit)
--   profile_snapshots     → snapshot harian profil untuk delta "sejak kemarin"
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.discord_signal_state (
  item_code  text PRIMARY KEY,
  signal     text NOT NULL,
  confidence text NOT NULL,
  last_price double precision NOT NULL,
  sent_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.profile_snapshots (
  user_id        text NOT NULL,
  snapshot_date  date NOT NULL,
  damages        double precision NOT NULL DEFAULT 0,
  wealth         double precision NOT NULL DEFAULT 0,
  weekly_damages double precision NOT NULL DEFAULT 0,
  rank_damages   integer NOT NULL DEFAULT 0,
  rank_wealth    integer NOT NULL DEFAULT 0,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, snapshot_date)
);

CREATE INDEX IF NOT EXISTS idx_profile_snapshots_user_date
  ON public.profile_snapshots (user_id, snapshot_date DESC);

-- PostgREST memakai role era_service (BYPASSRLS).
GRANT ALL PRIVILEGES ON TABLE public.discord_signal_state TO era_service;
GRANT ALL PRIVILEGES ON TABLE public.profile_snapshots TO era_service;

-- Muat ulang cache skema PostgREST supaya tabel langsung terlihat.
NOTIFY pgrst, 'reload schema';
