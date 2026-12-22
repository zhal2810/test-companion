-- Grant SELECT on battle_damage + battle_damage_agg to era_service
-- Apply by VPS admin: psql -h 127.0.0.1 -U postgres -d era -f grant_battle_damage_to_era_service.sql

GRANT SELECT ON public.battle_damage TO era_service;
GRANT SELECT ON public.battle_damage_agg TO era_service;
