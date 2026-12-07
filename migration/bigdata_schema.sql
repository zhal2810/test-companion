--
-- PostgreSQL database dump
--

\restrict WKCcVpNnAC22XAcZC8sbUKKoqlX3kWLJeUXBec5MarFfgHs9CCpv8gYrF43pENy

-- Dumped from database version 17.11
-- Dumped by pg_dump version 17.12 (Ubuntu 17.12-1.pgdg22.04+1)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA public;


--
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON SCHEMA public IS 'standard public schema';


--
-- Name: market_activity(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.market_activity(p_hours integer DEFAULT 24) RETURNS jsonb
    LANGUAGE sql STABLE
    AS $$
with win as (
  select user_id, buy_money, buy_quantity, buy_tx_count,
         buy_mu_money, buy_country_money, buy_country_id,
         sell_money, sell_quantity, sell_tx_count,
         sell_mu_money, sell_country_money, sell_country_id,
         updated_at
  from item_turnover_users
  where bucket_start >= now() - make_interval(hours => greatest(1, least(p_hours, 168)))
),
buyers as (
  select user_id,
         sum(buy_money)::float8 as money,
         sum(buy_quantity)::float8 as quantity,
         sum(buy_tx_count)::bigint as tx_count,
         sum(buy_mu_money)::float8 as mu_money,
         sum(buy_country_money)::float8 as country_money,
         max(buy_country_id) as country_id
  from win
  group by user_id
  having sum(buy_money) > 0 or sum(buy_quantity) > 0
),
sellers as (
  select user_id,
         sum(sell_money)::float8 as money,
         sum(sell_quantity)::float8 as quantity,
         sum(sell_tx_count)::bigint as tx_count,
         sum(sell_mu_money)::float8 as mu_money,
         sum(sell_country_money)::float8 as country_money,
         max(sell_country_id) as country_id
  from win
  group by user_id
  having sum(sell_money) > 0 or sum(sell_quantity) > 0
),
totals as (
  select coalesce(sum(buy_money), 0)::float8 as money,
         coalesce(sum(buy_quantity), 0)::float8 as quantity,
         coalesce(sum(buy_tx_count), 0)::bigint as tx_count,
         (select count(*) from buyers) as unique_buyers,
         (select count(*) from sellers) as unique_sellers,
         (select max(updated_at) from win) as last_updated
  from win
)
select jsonb_build_object(
  'totals', jsonb_build_object(
    'money', totals.money,
    'quantity', totals.quantity,
    'txCount', totals.tx_count,
    'uniqueBuyers', totals.unique_buyers,
    'uniqueSellers', totals.unique_sellers
  ),
  'lastUpdated', totals.last_updated,
  'topBuyers', coalesce((
    select jsonb_agg(jsonb_build_object(
      'userId', x.user_id,
      'money', x.money,
      'quantity', x.quantity,
      'txCount', x.tx_count,
      'muMoney', x.mu_money,
      'countryMoney', x.country_money,
      'countryId', x.country_id
    ) order by x.money desc)
    from (select user_id, money, quantity, tx_count, mu_money, country_money, country_id from buyers order by money desc limit 10) x
  ), '[]'::jsonb),
  'topSellers', coalesce((
    select jsonb_agg(jsonb_build_object(
      'userId', x.user_id,
      'money', x.money,
      'quantity', x.quantity,
      'txCount', x.tx_count,
      'muMoney', x.mu_money,
      'countryMoney', x.country_money,
      'countryId', x.country_id
    ) order by x.money desc)
    from (select user_id, money, quantity, tx_count, mu_money, country_money, country_id from sellers order by money desc limit 10) x
  ), '[]'::jsonb)
)
from totals;
$$;


--
-- Name: rls_auto_enable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.rls_auto_enable() RETURNS event_trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  cmd record;
  tbl name;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        SELECT c.relname INTO tbl FROM pg_catalog.pg_class c WHERE c.oid = cmd.objid;
        EXECUTE format('alter table if exists %I.%I enable row level security', cmd.schema_name, tbl);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: active_roster; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.active_roster (
    employee_id text NOT NULL,
    company_id text NOT NULL,
    owner_id text NOT NULL,
    employee_name text NOT NULL,
    age integer DEFAULT 0 NOT NULL,
    wage numeric DEFAULT 0 NOT NULL,
    estimated_production numeric DEFAULT 0 NOT NULL,
    item_code text DEFAULT ''::text NOT NULL,
    retire_in_days integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: alliances; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.alliances (
    alliance_id text NOT NULL,
    name text DEFAULT ''::text NOT NULL,
    avatar_url text DEFAULT ''::text,
    members jsonb,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: battle_orders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.battle_orders (
    battle_id text NOT NULL,
    country_id text NOT NULL,
    side text DEFAULT ''::text NOT NULL,
    priority text DEFAULT ''::text NOT NULL,
    paper numeric DEFAULT 0 NOT NULL,
    discount_reason text DEFAULT ''::text NOT NULL,
    region_name text DEFAULT ''::text NOT NULL,
    vs_country_id text DEFAULT ''::text NOT NULL,
    first_seen_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: bursa_candles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.bursa_candles (
    item_code text NOT NULL,
    tf text NOT NULL,
    bucket_start timestamp with time zone NOT NULL,
    open numeric DEFAULT 0 NOT NULL,
    high numeric DEFAULT 0 NOT NULL,
    low numeric DEFAULT 0 NOT NULL,
    close numeric DEFAULT 0 NOT NULL,
    volume numeric DEFAULT 0 NOT NULL,
    tx_count integer DEFAULT 0 NOT NULL,
    open_time timestamp with time zone,
    close_time timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: bursa_frontier; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.bursa_frontier (
    item_code text NOT NULL,
    newest_seen_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: country_players; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.country_players (
    user_id text NOT NULL,
    country_id text NOT NULL,
    source text DEFAULT 'roster'::text NOT NULL,
    snapshot_date date,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: factories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.factories (
    factory_id text NOT NULL,
    owner_id text DEFAULT ''::text NOT NULL,
    name text DEFAULT ''::text NOT NULL,
    item_code text DEFAULT ''::text NOT NULL,
    region_id text DEFAULT ''::text NOT NULL,
    region_name text DEFAULT ''::text,
    country_id text DEFAULT ''::text NOT NULL,
    worker_count integer DEFAULT 0 NOT NULL,
    production numeric DEFAULT 0 NOT NULL,
    concrete_invested numeric DEFAULT 0 NOT NULL,
    is_full boolean DEFAULT false NOT NULL,
    snapshot_date date,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: ingest_state; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ingest_state (
    country_id text NOT NULL,
    week_start date NOT NULL,
    newest_seen_at timestamp with time zone,
    oldest_covered_at timestamp with time zone,
    done boolean DEFAULT false NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: item_turnover; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.item_turnover (
    item_code text NOT NULL,
    bucket_start timestamp with time zone NOT NULL,
    money numeric DEFAULT 0 NOT NULL,
    quantity numeric DEFAULT 0 NOT NULL,
    tx_count integer DEFAULT 0 NOT NULL,
    buyer_count integer DEFAULT 0 NOT NULL,
    seller_count integer DEFAULT 0 NOT NULL,
    avg_price numeric DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: item_turnover_users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.item_turnover_users (
    item_code text NOT NULL,
    bucket_start timestamp with time zone NOT NULL,
    user_id text NOT NULL,
    buy_money numeric DEFAULT 0 NOT NULL,
    buy_quantity numeric DEFAULT 0 NOT NULL,
    buy_tx_count integer DEFAULT 0 NOT NULL,
    sell_money numeric DEFAULT 0 NOT NULL,
    sell_quantity numeric DEFAULT 0 NOT NULL,
    sell_tx_count integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    buy_mu_money numeric DEFAULT 0 NOT NULL,
    buy_country_money numeric DEFAULT 0 NOT NULL,
    buy_country_id text DEFAULT ''::text NOT NULL,
    sell_mu_money numeric DEFAULT 0 NOT NULL,
    sell_country_money numeric DEFAULT 0 NOT NULL,
    sell_country_id text DEFAULT ''::text NOT NULL
);


--
-- Name: law_spend; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.law_spend (
    event_id text NOT NULL,
    country_id text DEFAULT ''::text NOT NULL,
    kind text DEFAULT ''::text NOT NULL,
    paper numeric,
    coins numeric,
    detail jsonb,
    created_at timestamp with time zone NOT NULL,
    inserted_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: market_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.market_history (
    item_code text NOT NULL,
    day_index integer NOT NULL,
    total_quantity numeric DEFAULT 0 NOT NULL,
    avg_value numeric DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: market_prices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.market_prices (
    item_code text NOT NULL,
    price numeric DEFAULT 0 NOT NULL,
    change_24h numeric DEFAULT 0,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: market_tx; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.market_tx (
    tx_id text NOT NULL,
    country_id text DEFAULT ''::text NOT NULL,
    week_start date,
    item_code text DEFAULT ''::text NOT NULL,
    money numeric DEFAULT 0 NOT NULL,
    tax numeric DEFAULT 0 NOT NULL,
    seller_id text DEFAULT ''::text NOT NULL,
    seller_name text DEFAULT ''::text NOT NULL,
    sold_at timestamp with time zone,
    inserted_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: player_damage_daily; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.player_damage_daily (
    user_id text NOT NULL,
    damage_date date NOT NULL,
    total_damage bigint DEFAULT 0 NOT NULL,
    battles integer DEFAULT 0 NOT NULL,
    payload jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: regions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.regions (
    region_id text NOT NULL,
    region_name text DEFAULT ''::text NOT NULL,
    code text DEFAULT ''::text,
    name text DEFAULT ''::text,
    country_id text DEFAULT ''::text,
    development numeric DEFAULT 0,
    base_development numeric DEFAULT 0,
    deposit_type text DEFAULT ''::text,
    deposit_bonus_percent numeric DEFAULT 0,
    current_population integer DEFAULT 0,
    lvl_base integer DEFAULT 0,
    lvl_bunker integer DEFAULT 0,
    lvl_pacification_center integer DEFAULT 0,
    has_active_battle boolean DEFAULT false,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: seller_country; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.seller_country (
    seller_id text NOT NULL,
    country_id text DEFAULT ''::text NOT NULL,
    username text DEFAULT ''::text NOT NULL,
    source text DEFAULT 'api'::text NOT NULL,
    verified_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: trading_tx; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.trading_tx (
    tx_id text NOT NULL,
    country_id text DEFAULT ''::text NOT NULL,
    item_code text DEFAULT ''::text NOT NULL,
    money numeric DEFAULT 0 NOT NULL,
    quantity numeric DEFAULT 0 NOT NULL,
    unit_price numeric DEFAULT 0 NOT NULL,
    buyer_id text DEFAULT ''::text NOT NULL,
    seller_id text DEFAULT ''::text NOT NULL,
    buyer_country_id text DEFAULT ''::text NOT NULL,
    seller_country_id text DEFAULT ''::text NOT NULL,
    is_buy boolean DEFAULT false NOT NULL,
    is_sell boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone NOT NULL,
    inserted_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: user_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_profiles (
    user_id text NOT NULL,
    username text NOT NULL,
    country_id text DEFAULT ''::text NOT NULL,
    level integer DEFAULT 1 NOT NULL,
    prestige_level integer DEFAULT 0 NOT NULL,
    military_rank integer DEFAULT 0 NOT NULL,
    damages_count numeric DEFAULT 0 NOT NULL,
    avatar_url text DEFAULT ''::text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: weekly_tax; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.weekly_tax (
    country_id text NOT NULL,
    week_start date NOT NULL,
    total_tax numeric DEFAULT 0 NOT NULL,
    total_volume numeric DEFAULT 0 NOT NULL,
    tx_count integer DEFAULT 0 NOT NULL,
    seller_count integer DEFAULT 0 NOT NULL,
    rate numeric DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: work_daily; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.work_daily (
    company_id text NOT NULL,
    daily_date date NOT NULL,
    total numeric DEFAULT 0 NOT NULL,
    wage numeric DEFAULT 0 NOT NULL,
    employee_prod numeric DEFAULT 0 NOT NULL,
    self_work numeric DEFAULT 0 NOT NULL,
    automated_engine numeric DEFAULT 0 NOT NULL,
    inserted_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: active_roster active_roster_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.active_roster
    ADD CONSTRAINT active_roster_pkey PRIMARY KEY (employee_id);


--
-- Name: alliances alliances_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alliances
    ADD CONSTRAINT alliances_pkey PRIMARY KEY (alliance_id);


--
-- Name: battle_orders battle_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.battle_orders
    ADD CONSTRAINT battle_orders_pkey PRIMARY KEY (battle_id, country_id);


--
-- Name: bursa_candles bursa_candles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bursa_candles
    ADD CONSTRAINT bursa_candles_pkey PRIMARY KEY (item_code, tf, bucket_start);


--
-- Name: bursa_frontier bursa_frontier_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bursa_frontier
    ADD CONSTRAINT bursa_frontier_pkey PRIMARY KEY (item_code);


--
-- Name: country_players country_players_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.country_players
    ADD CONSTRAINT country_players_pkey PRIMARY KEY (user_id);


--
-- Name: factories factories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.factories
    ADD CONSTRAINT factories_pkey PRIMARY KEY (factory_id);


--
-- Name: ingest_state ingest_state_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingest_state
    ADD CONSTRAINT ingest_state_pkey PRIMARY KEY (country_id, week_start);


--
-- Name: item_turnover item_turnover_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.item_turnover
    ADD CONSTRAINT item_turnover_pkey PRIMARY KEY (item_code, bucket_start);


--
-- Name: item_turnover_users item_turnover_users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.item_turnover_users
    ADD CONSTRAINT item_turnover_users_pkey PRIMARY KEY (item_code, bucket_start, user_id);


--
-- Name: law_spend law_spend_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.law_spend
    ADD CONSTRAINT law_spend_pkey PRIMARY KEY (event_id);


--
-- Name: market_history market_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.market_history
    ADD CONSTRAINT market_history_pkey PRIMARY KEY (item_code, day_index);


--
-- Name: market_prices market_prices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.market_prices
    ADD CONSTRAINT market_prices_pkey PRIMARY KEY (item_code);


--
-- Name: market_tx market_tx_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.market_tx
    ADD CONSTRAINT market_tx_pkey PRIMARY KEY (tx_id);


--
-- Name: player_damage_daily player_damage_daily_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.player_damage_daily
    ADD CONSTRAINT player_damage_daily_pkey PRIMARY KEY (user_id, damage_date);


--
-- Name: regions regions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.regions
    ADD CONSTRAINT regions_pkey PRIMARY KEY (region_id);


--
-- Name: seller_country seller_country_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.seller_country
    ADD CONSTRAINT seller_country_pkey PRIMARY KEY (seller_id);


--
-- Name: trading_tx trading_tx_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trading_tx
    ADD CONSTRAINT trading_tx_pkey PRIMARY KEY (tx_id);


--
-- Name: user_profiles user_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_profiles
    ADD CONSTRAINT user_profiles_pkey PRIMARY KEY (user_id);


--
-- Name: weekly_tax weekly_tax_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.weekly_tax
    ADD CONSTRAINT weekly_tax_pkey PRIMARY KEY (country_id, week_start);


--
-- Name: work_daily work_daily_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_daily
    ADD CONSTRAINT work_daily_pkey PRIMARY KEY (company_id, daily_date);


--
-- Name: battle_orders_country_time_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX battle_orders_country_time_idx ON public.battle_orders USING btree (country_id, first_seen_at DESC);


--
-- Name: bursa_candles_tf_time_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX bursa_candles_tf_time_idx ON public.bursa_candles USING btree (tf, bucket_start DESC);


--
-- Name: country_players_country_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX country_players_country_idx ON public.country_players USING btree (country_id);


--
-- Name: factories_country_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX factories_country_idx ON public.factories USING btree (country_id, item_code);


--
-- Name: factories_region_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX factories_region_idx ON public.factories USING btree (region_id, item_code);


--
-- Name: idx_factories_country; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_factories_country ON public.factories USING btree (country_id);


--
-- Name: idx_factories_item; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_factories_item ON public.factories USING btree (item_code);


--
-- Name: idx_factories_owner; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_factories_owner ON public.factories USING btree (owner_id);


--
-- Name: idx_factories_region; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_factories_region ON public.factories USING btree (region_id);


--
-- Name: idx_roster_company; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_roster_company ON public.active_roster USING btree (company_id);


--
-- Name: idx_roster_item; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_roster_item ON public.active_roster USING btree (item_code);


--
-- Name: idx_roster_owner; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_roster_owner ON public.active_roster USING btree (owner_id);


--
-- Name: idx_user_profiles_country; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_profiles_country ON public.user_profiles USING btree (country_id);


--
-- Name: idx_user_profiles_username; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_profiles_username ON public.user_profiles USING btree (username);


--
-- Name: item_turnover_bucket_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX item_turnover_bucket_idx ON public.item_turnover USING btree (bucket_start DESC);


--
-- Name: item_turnover_item_time_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX item_turnover_item_time_idx ON public.item_turnover USING btree (item_code, bucket_start DESC);


--
-- Name: item_turnover_users_bucket_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX item_turnover_users_bucket_idx ON public.item_turnover_users USING btree (bucket_start DESC);


--
-- Name: item_turnover_users_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX item_turnover_users_user_idx ON public.item_turnover_users USING btree (user_id);


--
-- Name: law_spend_country_time_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX law_spend_country_time_idx ON public.law_spend USING btree (country_id, created_at DESC);


--
-- Name: market_tx_country_week_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX market_tx_country_week_idx ON public.market_tx USING btree (country_id, week_start);


--
-- Name: market_tx_sold_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX market_tx_sold_idx ON public.market_tx USING btree (sold_at DESC);


--
-- Name: player_damage_daily_damage_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX player_damage_daily_damage_idx ON public.player_damage_daily USING btree (damage_date DESC, total_damage DESC);


--
-- Name: player_damage_daily_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX player_damage_daily_date_idx ON public.player_damage_daily USING btree (damage_date DESC);


--
-- Name: regions_country_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX regions_country_idx ON public.regions USING btree (country_id);


--
-- Name: seller_country_country_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX seller_country_country_idx ON public.seller_country USING btree (country_id);


--
-- Name: trading_tx_country_time_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX trading_tx_country_time_idx ON public.trading_tx USING btree (country_id, created_at DESC);


--
-- Name: work_daily_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX work_daily_date_idx ON public.work_daily USING btree (daily_date);


--
-- Name: active_roster; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.active_roster ENABLE ROW LEVEL SECURITY;

--
-- Name: alliances; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.alliances ENABLE ROW LEVEL SECURITY;

--
-- Name: battle_orders; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.battle_orders ENABLE ROW LEVEL SECURITY;

--
-- Name: bursa_candles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.bursa_candles ENABLE ROW LEVEL SECURITY;

--
-- Name: bursa_frontier; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.bursa_frontier ENABLE ROW LEVEL SECURITY;

--
-- Name: country_players; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.country_players ENABLE ROW LEVEL SECURITY;

--
-- Name: factories; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.factories ENABLE ROW LEVEL SECURITY;

--
-- Name: ingest_state; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ingest_state ENABLE ROW LEVEL SECURITY;

--
-- Name: item_turnover; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.item_turnover ENABLE ROW LEVEL SECURITY;

--
-- Name: item_turnover_users; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.item_turnover_users ENABLE ROW LEVEL SECURITY;

--
-- Name: law_spend; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.law_spend ENABLE ROW LEVEL SECURITY;

--
-- Name: market_history; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.market_history ENABLE ROW LEVEL SECURITY;

--
-- Name: market_prices; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.market_prices ENABLE ROW LEVEL SECURITY;

--
-- Name: market_tx; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.market_tx ENABLE ROW LEVEL SECURITY;

--
-- Name: player_damage_daily; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.player_damage_daily ENABLE ROW LEVEL SECURITY;

--
-- Name: regions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.regions ENABLE ROW LEVEL SECURITY;

--
-- Name: seller_country; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.seller_country ENABLE ROW LEVEL SECURITY;

--
-- Name: trading_tx; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.trading_tx ENABLE ROW LEVEL SECURITY;

--
-- Name: user_profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: weekly_tax; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.weekly_tax ENABLE ROW LEVEL SECURITY;

--
-- Name: work_daily; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.work_daily ENABLE ROW LEVEL SECURITY;

--
-- PostgreSQL database dump complete
--

\unrestrict WKCcVpNnAC22XAcZC8sbUKKoqlX3kWLJeUXBec5MarFfgHs9CCpv8gYrF43pENy

