-- supabase/country_flow.sql
-- Arus kas negara (cermin layar Income/Spendings game): wage, transfer,
-- bounty, mercenary. Run sekali di SQL Editor.
-- Donasi/pajak/trading yang sudah ada ikut diagregat ke weekly_country_flow.

-- 1. Kontrak mercenary yang won (spend).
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
create index if not exists mercenary_contracts_country_idx
  on mercenary_contracts (for_country, created_at desc);

-- 2. Bounty battle per sisi (spend).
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
create index if not exists battle_bounty_country_idx
  on battle_bounty (country_id, ended_at desc);

-- 3. Gaji pemerintahan (spend). Payer/payee + country hasil seller_country map.
create table if not exists wage_tx (
  tx_id text primary key,
  country_id text not null,
  payer_id text not null default '',
  payee_id text not null default '',
  money numeric not null default 0,
  created_at timestamptz not null,
  inserted_at timestamptz not null default now()
);
create index if not exists wage_tx_country_created_idx
  on wage_tx (country_id, created_at desc);

-- 4. Transfer antar negara (dua arah).
create table if not exists money_transfers (
  tx_id text primary key,
  from_country text not null default '',
  to_country text not null default '',
  money numeric not null default 0,
  created_at timestamptz not null,
  inserted_at timestamptz not null default now()
);
create index if not exists money_transfers_created_idx
  on money_transfers (created_at desc);
create index if not exists money_transfers_from_idx
  on money_transfers (from_country, created_at desc);
create index if not exists money_transfers_to_idx
  on money_transfers (to_country, created_at desc);

-- 5. Agregat mingguan semua arus (sumber untuk layar Income/Spendings).
-- kind: wage_out | transfer_in | transfer_out | bounty | mercenary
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
