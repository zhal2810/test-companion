-- migration/v_country_snapshot.sql
-- Ringkasan snapshot per country (P2)
-- Apply:
--   sudo -u postgres psql -v ON_ERROR_STOP=1 -d era -f ~/era-repo/migration/v_country_snapshot.sql

CREATE OR REPLACE VIEW public.v_country_snapshot AS
SELECT
  c.country_id,
  c.name AS country_name,
  c.code AS country_code,
  COALESCE(u.citizens_total, 0) AS citizens_total,
  COALESCE(u.citizens_active, 0) AS citizens_active,
  COALESCE(u.detail_fetched, 0) AS detail_fetched,
  COALESCE(u.leveling, 0) AS leveling,
  COALESCE(u.eco_build, 0) AS eco_build,
  COALESCE(u.damage_build, 0) AS damage_build,
  COALESCE(u.hybrid_build, 0) AS hybrid_build,
  COALESCE(u.buffed, 0) AS buffed,
  COALESCE(u.debuffed, 0) AS debuffed,
  COALESCE(m.mu_count, 0) AS mu_count,
  COALESCE(p.party_count, 0) AS party_count,
  GREATEST(COALESCE(u.last_seen, 'epoch'::timestamptz), COALESCE(m.last_seen, 'epoch'::timestamptz), COALESCE(p.last_seen, 'epoch'::timestamptz)) AS last_seen
FROM public.countries c
LEFT JOIN (
  SELECT
    country_id,
    count(*)::int AS citizens_total,
    count(*) FILTER (WHERE is_active = true)::int AS citizens_active,
    count(*) FILTER (WHERE detail_fetched_at IS NOT NULL)::int AS detail_fetched,
    count(*) FILTER (WHERE level > 0 AND level < 20)::int AS leveling,
    count(*) FILTER (WHERE build_type = 'eco')::int AS eco_build,
    count(*) FILTER (WHERE build_type = 'damage')::int AS damage_build,
    count(*) FILTER (WHERE build_type = 'hybrid')::int AS hybrid_build,
    count(*) FILTER (WHERE buff_end_at > now())::int AS buffed,
    count(*) FILTER (WHERE debuff_end_at > now())::int AS debuffed,
    max(fetched_at) AS last_seen
  FROM public.dim_user
  WHERE country_id <> ''
  GROUP BY country_id
) u ON u.country_id = c.country_id
LEFT JOIN (
  SELECT country_id, count(*)::int AS mu_count, max(fetched_at) AS last_seen
  FROM public.dim_mu
  WHERE country_id <> ''
  GROUP BY country_id
) m ON m.country_id = c.country_id
LEFT JOIN (
  SELECT country_id, count(*)::int AS party_count, max(fetched_at) AS last_seen
  FROM public.dim_party
  WHERE country_id <> ''
  GROUP BY country_id
) p ON p.country_id = c.country_id;

GRANT SELECT ON public.v_country_snapshot TO era_service;
NOTIFY pgrst, 'reload schema';
