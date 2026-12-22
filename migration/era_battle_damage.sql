-- migration/era_battle_damage.sql
-- Battle metadata (dedupe per battle) + per-user damage extracts from
-- battleRanking.getRanking, used for "Damage Hari Ini" detail and the
-- Top Damage leaderboard (player / country / MU grouping).
-- Apply: sudo -u postgres psql -v ON_ERROR_STOP=1 -d era -f era_battle_damage.sql
-- lalu:  NOTIFY pgrst, 'reload schema';

CREATE TABLE IF NOT EXISTS battles_meta (
  battle_id        text PRIMARY KEY,
  war_id           text,
  attacker_country text,
  defender_country text,
  attacker_damages numeric NOT NULL DEFAULT 0,
  defender_damages numeric NOT NULL DEFAULT 0,
  is_active        boolean NOT NULL DEFAULT true,
  ended_at         timestamptz,
  battle_date      date NOT NULL DEFAULT CURRENT_DATE,
  payload          jsonb,
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_battles_meta_date_active ON battles_meta (battle_date, is_active);

CREATE TABLE IF NOT EXISTS battle_damage (
  battle_id          text NOT NULL,
  user_id            text NOT NULL,
  side               text NOT NULL, -- attacker | defender
  damage             numeric NOT NULL DEFAULT 0,
  rank               int,
  total_participants int,
  battle_date        date NOT NULL DEFAULT CURRENT_DATE,
  captured_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (battle_id, user_id, side)
);
CREATE INDEX IF NOT EXISTS idx_battle_damage_date_damage ON battle_damage (battle_date, damage DESC);
CREATE INDEX IF NOT EXISTS idx_battle_damage_user_date ON battle_damage (user_id, battle_date);

-- Aggregates straight from battleRanking.getRanking type=country|mu
-- (group_id = country_id / mu_id). The user extract above is type=user.
CREATE TABLE IF NOT EXISTS battle_damage_agg (
  battle_id          text NOT NULL,
  group_type         text NOT NULL, -- country | mu
  group_id           text NOT NULL,
  side               text NOT NULL,
  damage             numeric NOT NULL DEFAULT 0,
  rank               int,
  total_participants int,
  battle_date        date NOT NULL DEFAULT CURRENT_DATE,
  captured_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (battle_id, group_type, group_id, side)
);
CREATE INDEX IF NOT EXISTS idx_battle_damage_agg_date ON battle_damage_agg (battle_date, group_type, damage DESC);

-- Daily aggregates for the leaderboard (PostgREST reads views as tables).
CREATE OR REPLACE VIEW v_battle_damage_user_daily AS
  SELECT battle_date,
         user_id,
         SUM(damage)        AS total_damage,
         COUNT(DISTINCT battle_id) AS battles_count
  FROM battle_damage
  GROUP BY battle_date, user_id;

CREATE OR REPLACE VIEW v_battle_damage_country_daily AS
  SELECT bd.battle_date,
         CASE WHEN bd.side = 'attacker' THEN bm.attacker_country
              ELSE bm.defender_country END AS country_id,
         SUM(bd.damage)        AS total_damage,
         COUNT(DISTINCT bd.battle_id) AS battles_count,
         COUNT(DISTINCT bd.user_id)   AS players_count
  FROM battle_damage bd
  JOIN battles_meta bm ON bm.battle_id = bd.battle_id
  GROUP BY bd.battle_date,
           CASE WHEN bd.side = 'attacker' THEN bm.attacker_country
                ELSE bm.defender_country END;

GRANT SELECT ON v_battle_damage_user_daily, v_battle_damage_country_daily TO era_service;
GRANT SELECT ON battle_damage, battle_damage_agg TO era_service;
-- PERINGATAN: PK battle_damage/agg sekarang mencakup `side`.
-- Jika tabel sudah berisi data, backfill/ubah PK sebelum ingest memakai PK baru.
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO era_service;
