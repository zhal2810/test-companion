-- ==============================================================================
-- PLAYER DAMAGE DAILY (cache hasil scan damage harian per user)
-- Sumber: scan battle.getBattles + battleRanking.getRanking.
-- Jalankan: npx wrangler d1 execute warera-d1 --remote --file=./d1/05_player_damage_daily.sql
-- ==============================================================================

create table if not exists player_damage_daily (
  user_id     text not null,
  damage_date text not null,           -- YYYY-MM-DD (UTC)
  payload     text not null,           -- JSON PlayerDamageToday
  updated_at  text not null default (datetime('now')),
  primary key (user_id, damage_date)
);

create index if not exists idx_player_damage_daily_date
  on player_damage_daily(damage_date);
