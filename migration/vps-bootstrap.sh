#!/usr/bin/env bash
set -euo pipefail

cd /opt/era
mkdir -p migration

if [ ! -f migration/core_schema.sql ] || [ ! -f migration/bigdata_schema.sql ]; then
  echo "ERROR: migration/core_schema.sql dan migration/bigdata_schema.sql harus ada di /opt/era" >&2
  exit 1
fi

cat > migration/era_extras.sql <<'SQL'
ALTER TABLE public.wage_tax
  ADD COLUMN IF NOT EXISTS remit numeric DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_foreign boolean DEFAULT false NOT NULL,
  ADD COLUMN IF NOT EXISTS week_start date;

CREATE INDEX IF NOT EXISTS wage_tax_worker_week_idx
  ON public.wage_tax USING btree (worker_country_id, week_start);
CREATE INDEX IF NOT EXISTS wage_tax_factory_week_idx
  ON public.wage_tax USING btree (factory_country_id, week_start);

CREATE TABLE IF NOT EXISTS public.account_tx (
  tx_id text NOT NULL PRIMARY KEY,
  user_id text NOT NULL,
  transaction_type text NOT NULL DEFAULT '',
  item_code text NOT NULL DEFAULT '',
  money numeric NOT NULL DEFAULT 0,
  quantity numeric NOT NULL DEFAULT 0,
  unit_price numeric NOT NULL DEFAULT 0,
  buyer_id text NOT NULL DEFAULT '',
  seller_id text NOT NULL DEFAULT '',
  buyer_country_id text NOT NULL DEFAULT '',
  seller_country_id text NOT NULL DEFAULT '',
  buyer_mu_id text NOT NULL DEFAULT '',
  seller_mu_id text NOT NULL DEFAULT '',
  buyer_party_id text NOT NULL DEFAULT '',
  seller_party_id text NOT NULL DEFAULT '',
  created_at timestamp with time zone NOT NULL,
  inserted_at timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE public.account_tx
  ADD COLUMN IF NOT EXISTS buyer_mu_id text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS seller_mu_id text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS buyer_party_id text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS seller_party_id text NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS account_tx_user_created_idx
  ON public.account_tx USING btree (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS account_tx_user_type_idx
  ON public.account_tx USING btree (user_id, transaction_type);

ALTER TABLE public.account_tx ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.trading_search_cache (
  id bigserial NOT NULL PRIMARY KEY,
  search_key text NOT NULL,
  item_code text NOT NULL,
  buyer_id text DEFAULT '',
  seller_id text DEFAULT '',
  quantity numeric NOT NULL DEFAULT 0,
  unit_price numeric NOT NULL DEFAULT 0,
  total_value numeric NOT NULL DEFAULT 0,
  tx_date date NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_trading_search_key
  ON public.trading_search_cache USING btree (search_key);
CREATE INDEX IF NOT EXISTS idx_trading_tx_date
  ON public.trading_search_cache USING btree (tx_date);

CREATE OR REPLACE FUNCTION public.purge_expired_trading_records()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  DELETE FROM public.trading_search_cache
  WHERE tx_date < (current_date - interval '30 days');
  RETURN new;
END;
$$;

DROP TRIGGER IF EXISTS trigger_purge_trading_history ON public.trading_search_cache;
CREATE TRIGGER trigger_purge_trading_history
AFTER INSERT ON public.trading_search_cache
FOR EACH STATEMENT
EXECUTE FUNCTION public.purge_expired_trading_records();

CREATE OR REPLACE VIEW public.v_trading_retention_status AS
SELECT
  count(*) AS total_records,
  min(tx_date) AS oldest_date,
  max(tx_date) AS newest_date,
  (current_date - min(tx_date)) AS oldest_age_in_days
FROM public.trading_search_cache;

ALTER TABLE public.trading_search_cache ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.alliance_members (
  alliance_id text NOT NULL,
  country_id text NOT NULL,
  user_id text NOT NULL DEFAULT '',
  username text NOT NULL DEFAULT '',
  core_development numeric,
  average_development numeric,
  suspended boolean NOT NULL DEFAULT false,
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY (alliance_id, country_id)
);

CREATE INDEX IF NOT EXISTS alliance_members_user_idx
  ON public.alliance_members USING btree (user_id);
CREATE INDEX IF NOT EXISTS alliance_members_country_idx
  ON public.alliance_members USING btree (country_id);

ALTER TABLE public.alliance_members ENABLE ROW LEVEL SECURITY;

ALTER FUNCTION public.market_activity(integer) SET search_path TO 'public';

CREATE OR REPLACE FUNCTION public.factory_region_counts(p_item text DEFAULT NULL)
RETURNS TABLE(region_id text, cnt bigint)
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $$
  SELECT f.region_id, count(*)::bigint AS cnt
  FROM public.factories f
  WHERE f.region_id IS NOT NULL
    AND f.region_id <> ''
    AND (p_item IS NULL OR f.item_code = p_item)
  GROUP BY f.region_id;
$$;

CREATE OR REPLACE FUNCTION public.factory_country_counts(p_item text DEFAULT NULL)
RETURNS TABLE(country_id text, cnt bigint)
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $$
  SELECT f.country_id, count(*)::bigint AS cnt
  FROM public.factories f
  WHERE f.country_id IS NOT NULL
    AND f.country_id <> ''
    AND (p_item IS NULL OR f.item_code = p_item)
  GROUP BY f.country_id;
$$;

CREATE OR REPLACE FUNCTION public.state_wage_tax_summary(p_country text)
RETURNS TABLE(
  factories_count bigint,
  wage_base numeric,
  selfwork_base numeric,
  days_collected bigint,
  foreign_wage numeric,
  foreign_count bigint
)
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $$
  WITH f AS (
    SELECT factory_id FROM public.factories WHERE country_id = p_country
  ),
  w AS (
    SELECT
      coalesce(sum(wage), 0) AS wage,
      coalesce(sum(self_work), 0) AS sw,
      count(DISTINCT daily_date) AS days
    FROM public.work_daily
    WHERE daily_date >= date '2026-10-01'
      AND company_id IN (SELECT factory_id FROM f)
  ),
  fw AS (
    SELECT
      coalesce(sum(wage), 0) AS fwage,
      count(*)::bigint AS cnt
    FROM public.wage_tax
    WHERE worker_country_id = p_country
      AND is_foreign = true
      AND created_at >= date '2026-10-01'
  )
  SELECT
    (SELECT count(*)::bigint FROM f),
    (SELECT wage FROM w),
    (SELECT sw FROM w),
    (SELECT days::bigint FROM w),
    (SELECT fwage FROM fw),
    (SELECT cnt FROM fw);
$$;
SQL

cat > migration/era_roles.sql <<'SQL'
CREATE ROLE era_service NOLOGIN BYPASSRLS;
CREATE ROLE era_anon NOLOGIN;
CREATE ROLE era_authenticator LOGIN NOINHERIT;

GRANT era_service TO era_authenticator;
GRANT era_anon TO era_authenticator;

GRANT USAGE ON SCHEMA public TO era_authenticator, era_service, era_anon;

GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO era_service;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO era_service;
GRANT ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public TO era_service;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO era_service;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO era_service;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO era_service;
SQL

cat > migration/era_post_restore.sql <<'SQL'
UPDATE public.wage_tax
SET week_start = date_trunc('week', COALESCE(created_at, now()) AT TIME ZONE 'UTC')::date
WHERE week_start IS NULL;

UPDATE public.wage_tax
SET is_foreign = (worker_country_id <> factory_country_id)
WHERE is_foreign IS DISTINCT FROM (worker_country_id <> factory_country_id);

ALTER TABLE public.wage_tax ALTER COLUMN week_start SET NOT NULL;
SQL

cat > migration/build-era-schema.mjs <<'NODE'
import fs from 'node:fs';

function clean(file) {
  let sql = fs.readFileSync(file, 'utf8');
  sql = sql.replace(/^\\restrict .*$/gm, '');
  sql = sql.replace(/^\\unrestrict .*$/gm, '');
  sql = sql.replace(/^CREATE SCHEMA public;\s*$/m, '');
  sql = sql.replace(/^COMMENT ON SCHEMA public IS 'standard public schema';\s*$/m, '');
  sql = sql.replace(/--\r?\n-- Name: rls_auto_enable\(\);[\s\S]*?\r?\n\$\$;\r?\n?/g, '');
  return sql.trim();
}

const core = clean('migration/core_schema.sql');
const bigdata = clean('migration/bigdata_schema.sql');
const extras = fs.readFileSync('migration/era_extras.sql', 'utf8').trim();
const out = ['BEGIN;', core, bigdata, extras, 'COMMIT;', ''].join('\n\n');

fs.writeFileSync('migration/era_schema.sql', out);
console.log(`migration/era_schema.sql ${Buffer.byteLength(out)} bytes`);
NODE

node migration/build-era-schema.mjs

ls -l migration/era_schema.sql migration/era_roles.sql migration/era_post_restore.sql
