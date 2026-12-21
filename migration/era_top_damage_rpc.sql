-- migration/era_top_damage_rpc.sql
-- RPC agregat Top Damage (leaderboard) langsung di Postgres.
-- Jalan sekali di project BIGDATA (sama dengan battle_damage_agg / v_battle_damage_user_daily),
-- role era_service (BYPASSRLS) yang dipakai PostgREST.
-- Apply: sudo -u postgres psql -v ON_ERROR_STOP=1 -d era -f era_top_damage_rpc.sql
-- lalu:  NOTIFY pgrst, "reload schema";
-- Kalau tabel battle_damage/battle_damage_agg SUDAH ada dengan PK lama
-- (battle_id,user_id) / (battle_id,group_type,group_id): CREATE TABLE IF NOT EXISTS
-- tidak mengubah PK. Jalankan blok AUTO BACKUP + PK di bawah, lalu ulangi apply
-- (fungsi sudah create or replace). Selesai bila \d menampilkan PK
-- (battle_id, user_id, side) / (battle_id, group_type, group_id, side).
-- Bloat/timestamp: ingest jalan walau PK baru sudah ada.

-- ─── AUTO BACKUP + PK baru (jalankan sekali, di jendela rendah) ─────────
-- Aman diulang. Selesai bila \d battle_damage menampilkan PK
-- (battle_id, user_id, side). Gagal kalau ada duplikat (battle,user).
begin;
create temporary table bd_keep on commit drop as
select distinct on (battle_id, user_id) *
from battle_damage order by battle_id, user_id, captured_at desc;
truncate battle_damage;
insert into battle_damage select * from bd_keep;
create temporary table bdagg_keep on commit drop as
select distinct on (battle_id, group_type, group_id) *
from battle_damage_agg order by battle_id, group_type, group_id, captured_at desc;
truncate battle_damage_agg;
insert into battle_damage_agg select * from bdagg_keep;
update battle_damage set side = 'attacker' where side is null or side = '';
update battle_damage_agg set side = 'attacker' where side is null or side = '';
commit;
-- ganti PK
alter table battle_damage drop constraint battle_damage_pkey;
alter table battle_damage add constraint battle_damage_pkey primary key (battle_id, user_id, side);
alter table battle_damage_agg drop constraint battle_damage_agg_pkey;
alter table battle_damage_agg add constraint battle_damage_agg_pkey primary key (battle_id, group_type, group_id, side);

NOTIFY pgrst, "reload schema";

-- ─── RPC: total damage user per hari (attacker+defender, dari battle_damage) ───
create or replace function player_damage_daily(p_user_id text, p_date date default current_date)
returns table (user_id text, total_damage numeric, battles bigint, last_captured_at timestamptz)
language sql
stable
as $$
  select bd.user_id::text,
         sum(bd.damage)::numeric,
         count(distinct bd.battle_id)::bigint,
         max(bd.captured_at)
  from battle_damage bd
  where bd.user_id = p_user_id
    and bd.battle_date = p_date
  group by bd.user_id;
$$;

grant execute on function player_damage_daily(text, date) to era_service;

-- ─── RPC: riwayat total damage per hari (attacker+defender) untuk N hari terakhir ───
create or replace function player_damage_daily_range(
  p_user_id text,
  p_days int default 7
)
returns table (date date, total_damage numeric, battles bigint, last_captured_at timestamptz)
language sql
stable
as $$
  select bd.battle_date::date                                   as date,
         sum(bd.damage)::numeric                                as total_damage,
         count(distinct bd.battle_id)::bigint                   as battles,
         max(bd.captured_at)                                    as last_captured_at
  from battle_damage bd
  where bd.user_id = p_user_id
    and bd.battle_date >= (current_date - greatest(1, least(coalesce(p_days, 7), 31)) + 1)
  group by bd.battle_date
  order by bd.battle_date;
$$;

grant execute on function player_damage_daily_range(text, int) to era_service;