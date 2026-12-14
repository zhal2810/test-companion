-- ==============================================================================
-- PLAYER DAMAGE DAILY (DB BIGDATA)
-- Cache + riwayat hasil scan damage harian per user.
-- Sumber: scan battle.getBattles + battleRanking.getRanking (tanpa pihak ketiga).
-- Jalankan di database BIGDATA lokal.
-- ==============================================================================

create table if not exists player_damage_daily (
  user_id      text not null,
  damage_date  date not null,              -- YYYY-MM-DD (UTC)
  total_damage bigint not null default 0,
  battles      integer not null default 0,
  payload      jsonb not null,             -- PlayerDamageToday lengkap
  updated_at   timestamptz not null default now(),
  primary key (user_id, damage_date)
);

create index if not exists player_damage_daily_date_idx
  on player_damage_daily (damage_date desc);

create index if not exists player_damage_daily_damage_idx
  on player_damage_daily (damage_date desc, total_damage desc);
