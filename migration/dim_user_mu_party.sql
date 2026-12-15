-- migration/dim_user_mu_party.sql
-- Dim list user/MU/party untuk snapshot country (P2).
-- Apply:
--   sudo -u postgres psql -v ON_ERROR_STOP=1 -d era < ~/era-repo/migration/dim_user_mu_party.sql
--   sudo -u postgres psql -d era -c "NOTIFY pgrst, 'reload schema';"

CREATE TABLE IF NOT EXISTS public.dim_user (
  user_id text PRIMARY KEY,
  country_id text DEFAULT ''::text NOT NULL,
  mu_id text DEFAULT ''::text NOT NULL,
  party_id text DEFAULT ''::text NOT NULL,
  username text DEFAULT ''::text NOT NULL,
  avatar_url text DEFAULT ''::text,
  level integer,
  fighting_level integer,
  is_active boolean,
  last_active_at timestamptz,
  wealth numeric,
  damage numeric,
  fights bigint,
  weekly_damage numeric,
  source text DEFAULT ''::text NOT NULL,
  observed_at timestamptz,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dim_user_country ON public.dim_user (country_id);
CREATE INDEX IF NOT EXISTS idx_dim_user_country_active ON public.dim_user (country_id, is_active);
CREATE INDEX IF NOT EXISTS idx_dim_user_country_damage ON public.dim_user (country_id, damage DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS idx_dim_user_country_wealth ON public.dim_user (country_id, wealth DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS idx_dim_user_mu ON public.dim_user (mu_id);

CREATE TABLE IF NOT EXISTS public.dim_mu (
  mu_id text PRIMARY KEY,
  country_id text DEFAULT ''::text NOT NULL,
  name text DEFAULT ''::text NOT NULL,
  avatar_url text DEFAULT ''::text,
  members_count integer,
  is_active boolean,
  damage numeric,
  wealth numeric,
  source text DEFAULT ''::text NOT NULL,
  observed_at timestamptz,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dim_mu_country ON public.dim_mu (country_id);
CREATE INDEX IF NOT EXISTS idx_dim_mu_country_damage ON public.dim_mu (country_id, damage DESC NULLS LAST);

CREATE TABLE IF NOT EXISTS public.dim_party (
  party_id text PRIMARY KEY,
  country_id text DEFAULT ''::text NOT NULL,
  name text DEFAULT ''::text NOT NULL,
  members_count integer,
  is_active boolean,
  source text DEFAULT ''::text NOT NULL,
  observed_at timestamptz,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dim_party_country ON public.dim_party (country_id);

GRANT ALL PRIVILEGES ON TABLE public.dim_user TO era_service;
GRANT ALL PRIVILEGES ON TABLE public.dim_mu TO era_service;
GRANT ALL PRIVILEGES ON TABLE public.dim_party TO era_service;

NOTIFY pgrst, 'reload schema';
