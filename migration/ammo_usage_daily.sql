-- ==============================================================================
-- Pemakaian ammo harian (UTC) dari scan battle.getBattles -> lastHits.
--
-- Jalankan sekali sebagai postgres:
--   sudo -u postgres psql -d era -f /opt/era/migration/ammo_usage_daily.sql
--
-- Tabel:
--   ammo_hits         -> dedupe hit (hit_id unik) agar polling tidak double-count
--   ammo_usage_daily  -> agregat pemakaian per hari UTC per tipe ammo
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.ammo_hits (
  hit_id     text PRIMARY KEY,
  battle_id  text NOT NULL DEFAULT '',
  side       text NOT NULL DEFAULT '',
  ammo       text NOT NULL,
  damages    double precision NOT NULL DEFAULT 0,
  hit_at     timestamptz NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ammo_hits_hit_at
  ON public.ammo_hits (hit_at DESC);

CREATE INDEX IF NOT EXISTS idx_ammo_hits_ammo_hit_at
  ON public.ammo_hits (ammo, hit_at DESC);

CREATE TABLE IF NOT EXISTS public.ammo_usage_daily (
  date_utc     date NOT NULL,
  ammo         text NOT NULL,
  hits         bigint NOT NULL DEFAULT 0,
  total_damage double precision NOT NULL DEFAULT 0,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (date_utc, ammo)
);

CREATE INDEX IF NOT EXISTS idx_ammo_usage_daily_date
  ON public.ammo_usage_daily (date_utc DESC);

-- PostgREST memakai role era_service (BYPASSRLS).
GRANT ALL PRIVILEGES ON TABLE public.ammo_hits TO era_service;
GRANT ALL PRIVILEGES ON TABLE public.ammo_usage_daily TO era_service;

-- Muat ulang cache skema PostgREST supaya tabel/fungsi langsung terlihat.
NOTIFY pgrst, 'reload schema';
