-- migration/battle_live_round.sql
-- Damage ronde aktif dari battle.getLiveBattleData (bukan 0 seperti battle.getById).

CREATE TABLE IF NOT EXISTS public.battle_live_round (
    battle_id text PRIMARY KEY,
    round_id text DEFAULT ''::text NOT NULL,
    round_number integer DEFAULT 0,
    attacker_damages numeric DEFAULT 0,
    defender_damages numeric DEFAULT 0,
    attacker_points numeric DEFAULT 0,
    defender_points numeric DEFAULT 0,
    fetched_at timestamp with time zone DEFAULT now() NOT NULL
);
