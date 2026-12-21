-- migration/era_top_damage_rpc.sql
-- RPC agregat Top Damage (leaderboard) langsung di Postgres.
-- Jalan sekali di project BIGDATA (sama dengan battle_damage_agg / v_battle_damage_user_daily),
-- role era_service (BYPASSRLS) yang dipakai PostgREST.
-- Apply: sudo -u postgres psql -v ON_ERROR_STOP=1 -d era -f era_top_damage_rpc.sql
-- lalu:  NOTIFY pgrst, 'reload schema';
-- Kalau tabel battle_damage/battle_damage_agg SUDAH ada dengan PK lama
-- (battle_id,user_id) / (battle_id,group_type,group_id): CREATE TABLE IF NOT EXISTS
-- tidak mengubah PK. Jalankan blok backfill di bawah untuk ganti PK.

create or replace function top_damage_countries(p_date date default current_date, p_limit int default 10)
returns table (country_id text, total_damage numeric, battles bigint)
language sql
stable
as $$
  select group_id::text                                   as country_id,
         sum(damage)::numeric                              as total_damage,
         count(distinct battle_id)::bigint                 as battles
  from battle_damage_agg
  where battle_date = p_date
    and group_type = 'country'
    and group_id is not null
    and group_id <> ''
  group by group_id
  order by 2 desc, 1
  limit greatest(1, least(coalesce(p_limit, 10), 100));
$$;

create or replace function top_damage_mus(p_date date default current_date, p_limit int default 10)
returns table (mu_id text, total_damage numeric, battles bigint)
language sql
stable
as $$
  select group_id::text                                   as mu_id,
         sum(damage)::numeric                              as total_damage,
         count(distinct battle_id)::bigint                 as battles
  from battle_damage_agg
  where battle_date = p_date
    and group_type = 'mu'
    and group_id is not null
    and group_id <> ''
  group by group_id
  order by 2 desc, 1
  limit greatest(1, least(coalesce(p_limit, 10), 100));
$$;

create or replace function top_damage_players(p_date date default current_date, p_limit int default 10)
returns table (user_id text, total_damage numeric, battles bigint)
language sql
stable
as $$
  select user_id::text,
         total_damage::numeric,
         battles_count::bigint
  from v_battle_damage_user_daily
  where battle_date = p_date
  order by total_damage desc, user_id
  limit greatest(1, least(coalesce(p_limit, 10), 100));
$$;

grant execute on function top_damage_countries(date, int) to era_service;
grant execute on function top_damage_mus(date, int) to era_service;
grant execute on function top_damage_players(date, int) to era_service;

-- ─── Backfill PK baru (battle_damage/agg memuat `side`) ─────────────────
-- Jalankan SETELAH tabel kosong/sedang tidak di-ingest, atau di jendela rendah.
-- 1) Cek duplikat tanpa side (harus 0 sebelum ganti PK):
--    select battle_id, user_id, count(*) from battle_damage
--    group by 1,2 having count(*) > 1;
-- 2) Kalau ada duplikat: pilih baris terbaru per (battle_id,user_id) dan
--    isi side kalau masih kosong:
--    begin;
--      create temporary table bd_keep on commit drop as
--      select distinct on (battle_id, user_id) *
--      from battle_damage order by battle_id, user_id, captured_at desc;
--      truncate battle_damage;
--      insert into battle_damage select * from bd_keep;
--    commit;
--    update battle_damage set side = 'attacker' where side is null or side = '';
-- 2b) Sama untuk battle_damage_agg dengan (battle_id, group_type, group_id):
--    select battle_id, group_type, group_id, count(*) from battle_damage_agg
--    group by 1,2,3 having count(*) > 1;
--    create temporary table bdagg_keep on commit drop as
--    select distinct on (battle_id, group_type, group_id) *
--    from battle_damage_agg order by battle_id, group_type, group_id, captured_at desc;
--    truncate battle_damage_agg;
--    insert into battle_damage_agg select * from bdagg_keep;
--    update battle_damage_agg set side = 'attacker' where side is null or side = '';
-- 3) Ganti PK (tidak ada data duplikat):
--    alter table battle_damage drop constraint battle_damage_pkey;
--    alter table battle_damage add constraint battle_damage_pkey
--      primary key (battle_id, user_id, side);
-- Sama untuk battle_damage_agg dengan (battle_id, group_type, group_id, side).
-- Catatan: `truncate` butuh akses admin (psql era_service owner/superuser),
-- bukan lewat PostgREST. Setelah itu NOTIFY pgrst, 'reload schema'.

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