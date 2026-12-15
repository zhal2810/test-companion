-- migration/dim_user_build.sql
ALTER TABLE public.dim_user
  ADD COLUMN IF NOT EXISTS build_type text DEFAULT ''::text NOT NULL;

CREATE INDEX IF NOT EXISTS idx_dim_user_country_build ON public.dim_user (country_id, build_type);

NOTIFY pgrst, 'reload schema';
