-- migration/dim_user_buff.sql
ALTER TABLE public.dim_user
  ADD COLUMN IF NOT EXISTS buff_end_at timestamptz,
  ADD COLUMN IF NOT EXISTS debuff_end_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_dim_user_buff_end ON public.dim_user (buff_end_at);
CREATE INDEX IF NOT EXISTS idx_dim_user_debuff_end ON public.dim_user (debuff_end_at);

NOTIFY pgrst, 'reload schema';
