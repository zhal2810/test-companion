UPDATE public.wage_tax
SET week_start = date_trunc('week', COALESCE(created_at, now()) AT TIME ZONE 'UTC')::date
WHERE week_start IS NULL;

UPDATE public.wage_tax
SET is_foreign = (worker_country_id <> factory_country_id)
WHERE is_foreign IS DISTINCT FROM (worker_country_id <> factory_country_id);

ALTER TABLE public.wage_tax ALTER COLUMN week_start SET NOT NULL;
