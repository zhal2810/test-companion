-- ==============================================================================
-- Baseline kontrak mercenary untuk panel "Contract Damage — Estimasi Sisa".
-- Jalankan di SQL Editor project CORE.
--
-- Worker /api/tracker/contract-baseline-ingest menulis ke tabel ini untuk
-- SEMUA battle aktif. Frontend hanya membaca. Baris dihapus saat battle tidak
-- lagi aktif — tidak pakai TTL 24 jam (battle bisa berlangsung >25 jam).
-- ==============================================================================

create table if not exists contract_baseline (
  battle_id text not null,
  round_id text not null,
  auction_id text not null,
  side text not null check (side in ('attacker', 'defender')),
  mu_id text not null,
  baseline_value double precision not null,
  source text not null check (source in ('poll', 'chain')),
  captured_at timestamptz not null default now(),
  primary key (battle_id, round_id, auction_id)
);

create index if not exists idx_contract_baseline_lookup
  on contract_baseline (battle_id, round_id);

create table if not exists contract_baseline_chain (
  battle_id text not null,
  round_id text not null,
  side text not null check (side in ('attacker', 'defender')),
  mu_id text not null,
  value double precision not null,
  captured_at timestamptz not null default now(),
  primary key (battle_id, round_id, side, mu_id)
);

create index if not exists idx_contract_baseline_chain_lookup
  on contract_baseline_chain (battle_id, round_id);

create table if not exists contract_baseline_meta (
  battle_id text primary key,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  worker_run_at timestamptz
);

-- Service role hanya lewat proxy. Browser tidak pegang service key.
alter table contract_baseline enable row level security;
alter table contract_baseline_chain enable row level security;
alter table contract_baseline_meta enable row level security;
