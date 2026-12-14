-- ==============================================================================
-- SUPABASE AKUN 1: CORE DATABASE & KAS NEGARA
-- Jalankan di SQL Editor Supabase Project 1
-- ==============================================================================

-- 1. Tabel Profil Negara & Metrik Kas
create table if not exists countries (
  country_id text primary key,
  name text not null,
  money numeric not null default 0,
  gov_type text default '-',
  current_population integer not null default 0,
  core_development numeric not null default 0,
  average_development numeric not null default 0,
  income_tax numeric not null default 0,
  market_tax numeric not null default 0,
  manager_tax numeric not null default 0,
  total_income numeric not null default 0,
  damage_value numeric not null default 0,
  damage_rank integer not null default 0,
  active_pop_value integer not null default 0,
  active_pop_rank integer not null default 0,
  allies_count integer not null default 0,
  updated_at timestamptz not null default now()
);

-- 2. Snapshot Harian Negara (Untuk Chart Historis)
create table if not exists country_snapshots (
  id bigserial primary key,
  country_id text not null references countries(country_id) on delete cascade,
  captured_at timestamptz not null default now(),
  money numeric not null default 0,
  core_development numeric not null default 0,
  current_population integer not null default 0,
  total_income numeric not null default 0
);
create index if not exists idx_snapshots_country_time on country_snapshots(country_id, captured_at desc);

-- 3. Arus Kas: Kontrak Mercenary (Pengeluaran Militer)
create table if not exists mercenary_contracts (
  auction_id text primary key,
  for_country text not null,
  for_side text not null default '',
  battle_id text not null default '',
  budget numeric not null default 0,
  payout numeric not null default 0,
  per_k numeric not null default 0,
  winner_mu text not null default '',
  winner_user text not null default '',
  status text not null default '',
  created_at timestamptz not null,
  expired_at timestamptz,
  inserted_at timestamptz not null default now()
);
create index if not exists idx_merc_country_created on mercenary_contracts(for_country, created_at desc);

-- 4. Arus Kas: Battle Bounty (Pengeluaran Perang)
create table if not exists battle_bounty (
  battle_id text not null,
  side text not null,
  country_id text not null default '',
  damages numeric not null default 0,
  rate numeric not null default 0,
  bounty numeric not null default 0,
  ended_at timestamptz,
  inserted_at timestamptz not null default now(),
  primary key (battle_id, side)
);
create index if not exists idx_bounty_country_ended on battle_bounty(country_id, ended_at desc);

-- 5. Arus Kas: Transaksi Gaji Pemerintahan
create table if not exists wage_tx (
  tx_id text primary key,
  country_id text not null,
  payer_id text not null default '',
  payee_id text not null default '',
  money numeric not null default 0,
  created_at timestamptz not null,
  inserted_at timestamptz not null default now()
);
create index if not exists idx_wage_country_created on wage_tx(country_id, created_at desc);

-- 6. Arus Kas: Donasi Kas Negara
create table if not exists donation_tx (
  tx_id text primary key,
  country_id text not null,
  donor_id text not null default '',
  amount numeric not null default 0,
  created_at timestamptz not null,
  inserted_at timestamptz not null default now()
);
create index if not exists idx_donation_country_created on donation_tx(country_id, created_at desc);

-- 7. Ringkasan Mingguan Arus Kas Negara (Standar Reset Senin 00:00 UTC)
create table if not exists weekly_country_flow (
  country_id text not null,
  week_start timestamptz not null,
  income_tax_sum numeric not null default 0,
  market_tax_sum numeric not null default 0,
  donations_sum numeric not null default 0,
  wage_paid_sum numeric not null default 0,
  bounty_paid_sum numeric not null default 0,
  mercenary_paid_sum numeric not null default 0,
  net_flow numeric not null default 0,
  updated_at timestamptz not null default now(),
  primary key (country_id, week_start)
);
