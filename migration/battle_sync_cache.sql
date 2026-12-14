-- migration/battle_sync_cache.sql

CREATE TABLE IF NOT EXISTS public.active_battles_cache (
    battle_id text PRIMARY KEY,
    battle_data jsonb NOT NULL,
    fetched_at timestamp with time zone DEFAULT now() NOT NULL
);
