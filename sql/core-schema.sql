-- ==============================================================================
-- SUPABASE PROJECT 1 — CORE (Negara, Kas, Pajak, Perang)
-- Jalankan di SQL Editor Supabase Project 1 (atau: supabase db push --db-url ...)
-- Digabung dari: migrations/01_supabase1_core_schema.sql, income_tax_schema.sql
-- (bagian wage_tax), update_wage_tax_schema.sql, donation_tx.sql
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
  updated_at timestamptz not null default now(),
  -- Kolom dipakai UI negara (functions/api/tracker/countries.ts)
  code text,
  tax_income numeric default 0,
  tax_market numeric default 0,
  tax_selfwork numeric default 0,
  orgs jsonb,
  production_bonus numeric default 0,
  specialized_item text,
  enemy text default '',
  current_development numeric default 0,
  active_population bigint default 0,
  defensive_pacts jsonb,
  alliance_id text default '',
  ruling_party text default '',
  country_wealth numeric default 0,
  country_wealth_rank integer,
  captured_at timestamptz
);

-- 2. Snapshot Harian Negara (Untuk Chart Historis)
create table if not exists country_snapshots (
  id bigserial primary key,
  country_id text not null references countries(country_id) on delete cascade,
  captured_at timestamptz not null default now(),
  money numeric not null default 0,
  core_development numeric not null default 0,
  current_population integer not null default 0,
  total_income numeric not null default 0,
  wealth numeric,
  active_population bigint,
  average_development numeric,
  specialized_item text,
  production_bonus numeric
);
create index if not exists idx_snapshots_country_time on country_snapshots(country_id, captured_at desc);

-- 2b. Snapshot kekayaan user (wealth history, retensi 30 hari)
create table if not exists wealth_snapshots (
  user_id text not null,
  captured_at date not null,
  total numeric not null default 0,
  money numeric not null default 0,
  companies numeric not null default 0,
  items numeric not null default 0,
  equipments numeric not null default 0,
  weapons numeric not null default 0,
  primary key (user_id, captured_at)
);
create index if not exists wealth_snapshots_user_idx on wealth_snapshots (user_id, captured_at desc);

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
create index if not exists mercenary_contracts_country_idx on mercenary_contracts (for_country, created_at desc);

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
create index if not exists donation_tx_country_created_idx on donation_tx (country_id, created_at desc);

-- 6b. State ingest donasi (pelacak halaman terakhir)
create table if not exists donation_ingest_state (
  country_id text primary key,
  last_cursor text,
  newest_seen_at timestamptz,
  updated_at timestamptz default now()
);

-- 7. Ringkasan Arus Kas Negara per pekan & jenis (sumber layar Income/Spendings)
-- kind: wage_out | wage_in | transfer_in | transfer_out | bounty | mercenary
--      | donation | market_tax | trading_buy | trading_sell
create table if not exists weekly_country_flow (
  country_id text not null,
  week_start date not null,
  kind text not null,
  total numeric not null default 0,
  tx_count integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (country_id, week_start, kind)
);
create index if not exists weekly_country_flow_country_idx
  on weekly_country_flow (country_id, week_start desc);

-- 7b. Transfer uang antar negara (dua arah)
create table if not exists money_transfers (
  tx_id text primary key,
  from_country text not null default '',
  to_country text not null default '',
  money numeric not null default 0,
  created_at timestamptz not null,
  inserted_at timestamptz not null default now()
);
create index if not exists money_transfers_created_idx on money_transfers (created_at desc);
create index if not exists money_transfers_from_idx on money_transfers (from_country, created_at desc);
create index if not exists money_transfers_to_idx on money_transfers (to_country, created_at desc);

-- 8. Pajak Upah (worker/owner/factory) + kolom manager & employee
create table if not exists wage_tax (
  tx_id text primary key,
  worker_id text not null default '',
  worker_country_id text not null default '',
  owner_id text not null default '',
  factory_country_id text not null default '',
  item_code text not null default '',
  wage numeric not null default 0,
  tax numeric not null default 0,
  manager_tax numeric default 0,
  employee_tax numeric default 0,
  created_at timestamptz,
  inserted_at timestamptz not null default now()
);
create index if not exists wage_tax_manager_idx on wage_tax (manager_tax);
create index if not exists wage_tax_employee_idx on wage_tax (employee_tax);
create index if not exists wage_tax_worker_idx on wage_tax (worker_id, created_at desc);
create index if not exists wage_tax_owner_idx on wage_tax (owner_id, created_at desc);
create index if not exists wage_tax_factory_country_idx on wage_tax (factory_country_id, created_at desc);
