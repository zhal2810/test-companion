-- ==============================================================================
-- PROFILE SNAPSHOTS (harian) — dasar hitung "since yesterday" di /profil & /saya.
-- Jalankan: npx wrangler d1 execute warera-d1 --remote --file=./d1/03_profile_snapshots.sql
-- ==============================================================================

create table if not exists profile_snapshots (
  user_id      text not null,
  snapshot_date text not null,          -- YYYY-MM-DD (UTC)
  damages      real not null default 0,
  wealth       real not null default 0,
  weekly_damages real not null default 0,
  rank_damages integer not null default 0,
  rank_wealth  integer not null default 0,
  updated_at   text not null default (datetime('now')),
  primary key (user_id, snapshot_date)
);

create index if not exists idx_profile_snapshots_user_date
  on profile_snapshots(user_id, snapshot_date desc);
