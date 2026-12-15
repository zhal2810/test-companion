-- migration/dim_mu_party_detail.sql
ALTER TABLE public.dim_mu
  ADD COLUMN IF NOT EXISTS detail_fetched_at timestamptz,
  ADD COLUMN IF NOT EXISTS raw_detail jsonb;

ALTER TABLE public.dim_party
  ADD COLUMN IF NOT EXISTS detail_fetched_at timestamptz,
  ADD COLUMN IF NOT EXISTS raw_detail jsonb,
  ADD COLUMN IF NOT EXISTS description text DEFAULT ''::text NOT NULL;

CREATE INDEX IF NOT EXISTS idx_dim_mu_detail_stale ON public.dim_mu (detail_fetched_at NULLS FIRST);
CREATE INDEX IF NOT EXISTS idx_dim_party_detail_stale ON public.dim_party (detail_fetched_at NULLS FIRST);

NOTIFY pgrst, 'reload schema';
