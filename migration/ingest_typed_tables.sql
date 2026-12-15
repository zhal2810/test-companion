-- migration/ingest_typed_tables.sql
-- Typed destinations for the catalog-driven raw ingest runner.
-- Raw payload always remains in ingest_raw_latest / ingest_raw_events.
-- Apply:
--   sudo -u postgres psql -v ON_ERROR_STOP=1 -d era -f ~/era-repo/migration/ingest_typed_tables.sql
--   sudo -u postgres psql -d era -c "NOTIFY pgrst, 'reload schema';"

CREATE TABLE IF NOT EXISTS public.dim_game_stat (
  stat_key   text PRIMARY KEY,
  value      jsonb NOT NULL DEFAULT 'null'::jsonb,
  observed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.dim_country_unrest (
  country_id text PRIMARY KEY,
  bar numeric,
  bar_max numeric,
  is_full boolean,
  is_on_revolution_cooldown boolean,
  last_contribution_at timestamptz,
  observed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.dim_country_diplomacy (
  country_id text NOT NULL,
  counterparty_id text NOT NULL,
  relation text NOT NULL, -- enemy | defensive_pact
  bonus_percent numeric,
  damages_dealt numeric,
  observed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (country_id, counterparty_id, relation)
);

CREATE TABLE IF NOT EXISTS public.dim_strategic_bonus (
  entity_type text NOT NULL, -- country | alliance
  entity_id text NOT NULL,
  bonuses jsonb NOT NULL DEFAULT '{}'::jsonb,
  region_ids jsonb NOT NULL DEFAULT '{}'::jsonb,
  country_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  observed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (entity_type, entity_id)
);

CREATE TABLE IF NOT EXISTS public.dim_government (
  country_id text PRIMARY KEY,
  government_id text,
  president text,
  vice_president text,
  ministers jsonb NOT NULL DEFAULT '[]'::jsonb,
  congress_members jsonb NOT NULL DEFAULT '[]'::jsonb,
  announced_at jsonb NOT NULL DEFAULT '[]'::jsonb,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  observed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.dim_congress_seat (
  country_id text NOT NULL,
  user_id text NOT NULL,
  party_id text,
  has_left_party boolean,
  observed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (country_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.dim_company_estimate (
  company_id text PRIMARY KEY,
  item_code text NOT NULL DEFAULT '',
  production numeric,
  toolboxes numeric,
  wage_cost numeric,
  manager_cost numeric,
  cap integer,
  engine_multiplier numeric,
  production_per_point numeric,
  manager jsonb NOT NULL DEFAULT '{}'::jsonb,
  observed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.dim_army_expense (
  country_id text PRIMARY KEY,
  by_day jsonb NOT NULL DEFAULT '[]'::jsonb,
  by_kind jsonb NOT NULL DEFAULT '[]'::jsonb,
  by_unit jsonb NOT NULL DEFAULT '[]'::jsonb,
  ledger jsonb NOT NULL DEFAULT '[]'::jsonb,
  observed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.dim_tournament (
  tournament_id text PRIMARY KEY,
  name text,
  type text,
  status text,
  start_at timestamptz,
  is_active boolean,
  skill_key text,
  team_size integer,
  max_rarity text,
  team_count integer,
  registered_count integer DEFAULT 0,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  observed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.dim_tournament_team (
  team_id text PRIMARY KEY,
  tournament_id text,
  number integer,
  status text,
  total_damage numeric,
  estimated_users integer,
  participants jsonb NOT NULL DEFAULT '[]'::jsonb,
  damage_by_entity jsonb NOT NULL DEFAULT '{}'::jsonb,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  observed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.dim_event (
  event_id text PRIMARY KEY,
  event_type text,
  priority text,
  countries jsonb NOT NULL DEFAULT '[]'::jsonb,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz,
  updated_at timestamptz,
  observed_at timestamptz,
  updated_at_db timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.dim_market_order (
  order_id text PRIMARY KEY,
  item_code text NOT NULL DEFAULT '',
  side text NOT NULL DEFAULT '', -- buy | sell
  user_id text NOT NULL DEFAULT '',
  price numeric,
  quantity numeric,
  offer_at timestamptz,
  observed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dim_market_order_item_side
  ON public.dim_market_order (item_code, side, price DESC);

CREATE TABLE IF NOT EXISTS public.dim_live_battle (
  battle_id text PRIMARY KEY,
  round_id text,
  is_active boolean,
  attacker_damages numeric,
  defender_damages numeric,
  observed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dim_live_battle_round
  ON public.dim_live_battle (round_id DESC);

CREATE TABLE IF NOT EXISTS public.dim_battle_hit (
  hit_id text PRIMARY KEY,
  round_id text NOT NULL DEFAULT '',
  side text NOT NULL DEFAULT '', -- attacker | defender
  user_id text NOT NULL DEFAULT '',
  mu_id text NOT NULL DEFAULT '',
  ammo_code text NOT NULL DEFAULT '',
  weapon_code text NOT NULL DEFAULT '',
  damages numeric,
  is_missed boolean,
  is_critical boolean,
  hit_at timestamptz,
  observed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dim_battle_hit_round_side
  ON public.dim_battle_hit (round_id, side, hit_at DESC);

CREATE TABLE IF NOT EXISTS public.dim_ranking (
  entity_id text NOT NULL,
  ranking_type text NOT NULL,
  range_code text NOT NULL,
  ranks jsonb NOT NULL DEFAULT '{}'::jsonb,
  observed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (entity_id, ranking_type, range_code)
);

CREATE INDEX IF NOT EXISTS idx_dim_ranking_type_range
  ON public.dim_ranking (ranking_type, range_code, updated_at DESC);

GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO era_service;
NOTIFY pgrst, 'reload schema';
