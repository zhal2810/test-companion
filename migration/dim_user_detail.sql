-- migration/dim_user_detail.sql
-- Tambah kolom detail user.
-- Apply:
--   sudo -u postgres psql -v ON_ERROR_STOP=1 -d era < ~/era-repo/migration/dim_user_detail.sql

ALTER TABLE public.dim_user
  ADD COLUMN IF NOT EXISTS detail_fetched_at timestamptz,
  ADD COLUMN IF NOT EXISTS energy integer,
  ADD COLUMN IF NOT EXISTS health integer,
  ADD COLUMN IF NOT EXISTS region_id text DEFAULT ''::text NOT NULL,
  ADD COLUMN IF NOT EXISTS country_rank text DEFAULT ''::text NOT NULL,
  ADD COLUMN IF NOT EXISTS military_rank text DEFAULT ''::text NOT NULL,
  ADD COLUMN IF NOT EXISTS premium boolean,
  ADD COLUMN IF NOT EXISTS raw_detail jsonb;

CREATE INDEX IF NOT EXISTS idx_dim_user_detail_stale
  ON public.dim_user (detail_fetched_at NULLS FIRST, is_active, fetched_at DESC);

NOTIFY pgrst, 'reload schema';
