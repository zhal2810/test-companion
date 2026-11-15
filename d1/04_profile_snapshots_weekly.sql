-- ==============================================================================
-- Tambah kolom weekly_damages untuk delta damage mingguan (/profil & /saya).
-- Jalankan: npx wrangler d1 execute warera-d1 --remote --file=./d1/04_profile_snapshots_weekly.sql
-- ==============================================================================

alter table profile_snapshots add column weekly_damages real not null default 0;
