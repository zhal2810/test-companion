-- migration/battle_active_view.sql
-- View tipis untuk endpoint /api/tracker/active-battles.
-- Sumber: active_battles_cache + battle_round_damage + battle_live_round + battle_daily_stats + regions + countries.
-- Apply:
--   sudo -u postgres psql -v ON_ERROR_STOP=1 -d era -f /opt/era/migration/battle_active_view.sql
--   sudo -u postgres psql -d era -c "NOTIFY pgrst, 'reload schema';"

CREATE OR REPLACE VIEW public.v_battle_active AS
WITH live AS (
  SELECT DISTINCT ON (battle_id)
    battle_id,
    round_id,
    round_number,
    attacker_damages,
    defender_damages,
    attacker_points,
    defender_points,
    fetched_at
  FROM public.battle_live_round
  ORDER BY battle_id, fetched_at DESC
),
hist AS (
  SELECT
    c.battle_id,
    (h.ord)::int AS round_number,
    COALESCE((h.obj ->> 'attackerDamages')::numeric, (h.obj ->> 'attacker_damages')::numeric, 0) AS attacker_damage,
    COALESCE((h.obj ->> 'defenderDamages')::numeric, (h.obj ->> 'defender_damages')::numeric, 0) AS defender_damage
  FROM public.active_battles_cache c
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE
      WHEN jsonb_typeof(c.battle_data -> 'roundHistory') = 'array' THEN c.battle_data -> 'roundHistory'
      ELSE '[]'::jsonb
    END
  ) WITH ORDINALITY AS h(obj, ord)
),
rd AS (
  SELECT
    battle_id,
    round_id::int AS round_number,
    MAX(CASE WHEN side = 'attacker' THEN damage_total ELSE 0 END) AS attacker_damage,
    MAX(CASE WHEN side = 'defender' THEN damage_total ELSE 0 END) AS defender_damage
  FROM public.battle_round_damage
  GROUP BY battle_id, round_id
),
rounds_merged AS (
  SELECT battle_id, round_number, attacker_damage, defender_damage FROM hist
  UNION ALL
  SELECT battle_id, round_number, attacker_damage, defender_damage FROM rd
  UNION ALL
  SELECT
    battle_id,
    round_number,
    COALESCE(attacker_damages, 0) AS attacker_damage,
    COALESCE(defender_damages, 0) AS defender_damage
  FROM live
  WHERE round_number > 0
),
rounds_pick AS (
  -- Prioritas: nilai terbesar per round (live/history biasanya >= damage_ingest).
  SELECT DISTINCT ON (battle_id, round_number)
    battle_id,
    round_number,
    attacker_damage,
    defender_damage
  FROM rounds_merged
  WHERE round_number > 0
  ORDER BY battle_id, round_number, (COALESCE(attacker_damage, 0) + COALESCE(defender_damage, 0)) DESC
),
rounds_json AS (
  SELECT
    battle_id,
    jsonb_agg(
      jsonb_build_object(
        'number', round_number,
        'attackerDamage', attacker_damage,
        'defenderDamage', defender_damage
      )
      ORDER BY round_number
    ) AS round_damage
  FROM rounds_pick
  GROUP BY battle_id
),
today_damage AS (
  SELECT battle_id, total_damage
  FROM public.battle_daily_stats
  WHERE date_utc = (now() AT TIME ZONE 'utc')::date
)
SELECT
  c.battle_id,
  c.fetched_at,
  c.battle_data,
  COALESCE(NULLIF(r.name, ''), NULLIF(r.region_name, ''), NULLIF(r.code, '')) AS region_name,
  r.code AS region_code,
  ac.name AS attacker_name,
  ac.code AS attacker_code,
  dc.name AS defender_name,
  dc.code AS defender_code,
  l.round_id AS live_round_id,
  l.round_number AS live_round_number,
  l.attacker_damages AS live_attacker_damage,
  l.defender_damages AS live_defender_damage,
  l.attacker_points AS live_attacker_points,
  l.defender_points AS live_defender_points,
  l.fetched_at AS live_fetched_at,
  COALESCE(td.total_damage, 0) AS total_damage,
  COALESCE(rj.round_damage, '[]'::jsonb) AS round_damage
FROM public.active_battles_cache c
LEFT JOIN live l ON l.battle_id = c.battle_id
LEFT JOIN public.regions r ON r.region_id = COALESCE(
  NULLIF(c.battle_data #>> '{attacker,region}', ''),
  NULLIF(c.battle_data ->> 'region', ''),
  NULLIF(c.battle_data #>> '{defender,region}', '')
)
LEFT JOIN public.countries ac ON ac.country_id = COALESCE(
  NULLIF(c.battle_data #>> '{attacker,country}', ''),
  NULLIF(c.battle_data #>> '{attacker,country,_id}', ''),
  NULLIF(c.battle_data #>> '{attacker,country,id}', '')
)
LEFT JOIN public.countries dc ON dc.country_id = COALESCE(
  NULLIF(c.battle_data #>> '{defender,country}', ''),
  NULLIF(c.battle_data #>> '{defender,country,_id}', ''),
  NULLIF(c.battle_data #>> '{defender,country,id}', '')
)
LEFT JOIN today_damage td ON td.battle_id = c.battle_id
LEFT JOIN rounds_json rj ON rj.battle_id = c.battle_id
WHERE COALESCE((c.battle_data ->> 'isActive')::boolean, true) = true;

GRANT SELECT ON public.v_battle_active TO era_service;
NOTIFY pgrst, 'reload schema';
