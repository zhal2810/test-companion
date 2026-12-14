-- migration/battle_damage_tracking.sql

CREATE TABLE IF NOT EXISTS public.battle_round_damage (
    battle_id text NOT NULL,
    round_id integer NOT NULL,
    side text NOT NULL, -- 'attacker' or 'defender'
    damage_total numeric DEFAULT 0,
    hit_count integer DEFAULT 0,
    snapshot_at timestamp with time zone DEFAULT now(),
    PRIMARY KEY (battle_id, round_id, side)
);

CREATE TABLE IF NOT EXISTS public.battle_daily_stats (
    date_utc date NOT NULL,
    battle_id text NOT NULL,
    total_damage numeric DEFAULT 0,
    PRIMARY KEY (date_utc, battle_id)
);

CREATE INDEX IF NOT EXISTS idx_battle_damage_battle_id ON public.battle_round_damage (battle_id);
