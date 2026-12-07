--
-- PostgreSQL database dump
--

\restrict SfWOCfHiz1ECpdxhc9z3wvCn84GrpYbkgRTqdKvV5jiNxZeL8S9GyRKObbzgIcE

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
-- Name: battle_bounty; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.battle_bounty (
    battle_id text NOT NULL,
    side text NOT NULL,
    country_id text DEFAULT ''::text NOT NULL,
    damages numeric DEFAULT 0 NOT NULL,
    rate numeric DEFAULT 0 NOT NULL,
    bounty numeric DEFAULT 0 NOT NULL,
    ended_at timestamp with time zone,
    inserted_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: contract_baseline; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.contract_baseline (
    battle_id text NOT NULL,
    round_id text NOT NULL,
    auction_id text NOT NULL,
    side text NOT NULL,
    mu_id text NOT NULL,
    baseline_value double precision NOT NULL,
    source text NOT NULL,
    captured_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT contract_baseline_side_check CHECK ((side = ANY (ARRAY['attacker'::text, 'defender'::text]))),
    CONSTRAINT contract_baseline_source_check CHECK ((source = ANY (ARRAY['poll'::text, 'chain'::text])))
);


--
-- Name: contract_baseline_chain; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.contract_baseline_chain (
    battle_id text NOT NULL,
    round_id text NOT NULL,
    side text NOT NULL,
    mu_id text NOT NULL,
    value double precision NOT NULL,
    captured_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT contract_baseline_chain_side_check CHECK ((side = ANY (ARRAY['attacker'::text, 'defender'::text])))
);


--
-- Name: contract_baseline_meta; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.contract_baseline_meta (
    battle_id text NOT NULL,
    first_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    worker_run_at timestamp with time zone
);


--
-- Name: countries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.countries (
    country_id text NOT NULL,
    name text NOT NULL,
    money numeric DEFAULT 0 NOT NULL,
    gov_type text DEFAULT '-'::text,
    current_population integer DEFAULT 0 NOT NULL,
    core_development numeric DEFAULT 0 NOT NULL,
    average_development numeric DEFAULT 0 NOT NULL,
    income_tax numeric DEFAULT 0 NOT NULL,
    market_tax numeric DEFAULT 0 NOT NULL,
    manager_tax numeric DEFAULT 0 NOT NULL,
    total_income numeric DEFAULT 0 NOT NULL,
    damage_value numeric DEFAULT 0 NOT NULL,
    damage_rank integer DEFAULT 0 NOT NULL,
    active_pop_value integer DEFAULT 0 NOT NULL,
    active_pop_rank integer DEFAULT 0 NOT NULL,
    allies_count integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    code text,
    tax_income numeric DEFAULT 0,
    tax_market numeric DEFAULT 0,
    tax_selfwork numeric DEFAULT 0,
    orgs jsonb,
    production_bonus numeric DEFAULT 0,
    specialized_item text,
    enemy text DEFAULT ''::text,
    current_development numeric DEFAULT 0,
    active_population bigint DEFAULT 0,
    defensive_pacts jsonb,
    alliance_id text DEFAULT ''::text,
    ruling_party text DEFAULT ''::text,
    country_wealth numeric DEFAULT 0,
    country_wealth_rank integer,
    captured_at timestamp with time zone
);


--
-- Name: country_snapshots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.country_snapshots (
    id bigint NOT NULL,
    country_id text NOT NULL,
    captured_at timestamp with time zone DEFAULT now() NOT NULL,
    money numeric DEFAULT 0 NOT NULL,
    core_development numeric DEFAULT 0 NOT NULL,
    current_population integer DEFAULT 0 NOT NULL,
    total_income numeric DEFAULT 0 NOT NULL,
    wealth numeric,
    active_population bigint,
    average_development numeric,
    specialized_item text,
    production_bonus numeric
);


--
-- Name: country_snapshots_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.country_snapshots_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: country_snapshots_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.country_snapshots_id_seq OWNED BY public.country_snapshots.id;


--
-- Name: donation_ingest_state; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.donation_ingest_state (
    country_id text NOT NULL,
    last_cursor text,
    newest_seen_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: donation_tx; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.donation_tx (
    tx_id text NOT NULL,
    country_id text NOT NULL,
    donor_id text DEFAULT ''::text NOT NULL,
    amount numeric DEFAULT 0 NOT NULL,
    created_at timestamp with time zone NOT NULL,
    inserted_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: mercenary_contracts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mercenary_contracts (
    auction_id text NOT NULL,
    for_country text NOT NULL,
    for_side text DEFAULT ''::text NOT NULL,
    battle_id text DEFAULT ''::text NOT NULL,
    budget numeric DEFAULT 0 NOT NULL,
    payout numeric DEFAULT 0 NOT NULL,
    per_k numeric DEFAULT 0 NOT NULL,
    winner_mu text DEFAULT ''::text NOT NULL,
    winner_user text DEFAULT ''::text NOT NULL,
    status text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    expired_at timestamp with time zone,
    inserted_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: money_transfers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.money_transfers (
    tx_id text NOT NULL,
    from_country text DEFAULT ''::text NOT NULL,
    to_country text DEFAULT ''::text NOT NULL,
    money numeric DEFAULT 0 NOT NULL,
    created_at timestamp with time zone NOT NULL,
    inserted_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: wage_tax; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.wage_tax (
    tx_id text NOT NULL,
    worker_id text DEFAULT ''::text NOT NULL,
    worker_country_id text DEFAULT ''::text NOT NULL,
    owner_id text DEFAULT ''::text NOT NULL,
    factory_country_id text DEFAULT ''::text NOT NULL,
    item_code text DEFAULT ''::text NOT NULL,
    wage numeric DEFAULT 0 NOT NULL,
    tax numeric DEFAULT 0 NOT NULL,
    manager_tax numeric DEFAULT 0,
    employee_tax numeric DEFAULT 0,
    created_at timestamp with time zone,
    inserted_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: wage_tx; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.wage_tx (
    tx_id text NOT NULL,
    country_id text NOT NULL,
    payer_id text DEFAULT ''::text NOT NULL,
    payee_id text DEFAULT ''::text NOT NULL,
    money numeric DEFAULT 0 NOT NULL,
    created_at timestamp with time zone NOT NULL,
    inserted_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: wealth_snapshots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.wealth_snapshots (
    user_id text NOT NULL,
    captured_at date NOT NULL,
    total numeric DEFAULT 0 NOT NULL,
    money numeric DEFAULT 0 NOT NULL,
    companies numeric DEFAULT 0 NOT NULL,
    items numeric DEFAULT 0 NOT NULL,
    equipments numeric DEFAULT 0 NOT NULL,
    weapons numeric DEFAULT 0 NOT NULL
);


--
-- Name: weekly_country_flow; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.weekly_country_flow (
    country_id text NOT NULL,
    week_start date NOT NULL,
    kind text NOT NULL,
    total numeric DEFAULT 0 NOT NULL,
    tx_count integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: country_snapshots id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.country_snapshots ALTER COLUMN id SET DEFAULT nextval('public.country_snapshots_id_seq'::regclass);


--
-- Name: battle_bounty battle_bounty_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.battle_bounty
    ADD CONSTRAINT battle_bounty_pkey PRIMARY KEY (battle_id, side);


--
-- Name: contract_baseline_chain contract_baseline_chain_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.contract_baseline_chain
    ADD CONSTRAINT contract_baseline_chain_pkey PRIMARY KEY (battle_id, round_id, side, mu_id);


--
-- Name: contract_baseline_meta contract_baseline_meta_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.contract_baseline_meta
    ADD CONSTRAINT contract_baseline_meta_pkey PRIMARY KEY (battle_id);


--
-- Name: contract_baseline contract_baseline_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.contract_baseline
    ADD CONSTRAINT contract_baseline_pkey PRIMARY KEY (battle_id, round_id, auction_id);


--
-- Name: countries countries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.countries
    ADD CONSTRAINT countries_pkey PRIMARY KEY (country_id);


--
-- Name: country_snapshots country_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.country_snapshots
    ADD CONSTRAINT country_snapshots_pkey PRIMARY KEY (id);


--
-- Name: donation_ingest_state donation_ingest_state_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.donation_ingest_state
    ADD CONSTRAINT donation_ingest_state_pkey PRIMARY KEY (country_id);


--
-- Name: donation_tx donation_tx_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.donation_tx
    ADD CONSTRAINT donation_tx_pkey PRIMARY KEY (tx_id);


--
-- Name: mercenary_contracts mercenary_contracts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mercenary_contracts
    ADD CONSTRAINT mercenary_contracts_pkey PRIMARY KEY (auction_id);


--
-- Name: money_transfers money_transfers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.money_transfers
    ADD CONSTRAINT money_transfers_pkey PRIMARY KEY (tx_id);


--
-- Name: wage_tax wage_tax_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wage_tax
    ADD CONSTRAINT wage_tax_pkey PRIMARY KEY (tx_id);


--
-- Name: wage_tx wage_tx_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wage_tx
    ADD CONSTRAINT wage_tx_pkey PRIMARY KEY (tx_id);


--
-- Name: wealth_snapshots wealth_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wealth_snapshots
    ADD CONSTRAINT wealth_snapshots_pkey PRIMARY KEY (user_id, captured_at);


--
-- Name: weekly_country_flow weekly_country_flow_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.weekly_country_flow
    ADD CONSTRAINT weekly_country_flow_pkey PRIMARY KEY (country_id, week_start, kind);


--
-- Name: donation_tx_country_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX donation_tx_country_created_idx ON public.donation_tx USING btree (country_id, created_at DESC);


--
-- Name: idx_bounty_country_ended; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_bounty_country_ended ON public.battle_bounty USING btree (country_id, ended_at DESC);


--
-- Name: idx_contract_baseline_chain_lookup; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_contract_baseline_chain_lookup ON public.contract_baseline_chain USING btree (battle_id, round_id);


--
-- Name: idx_contract_baseline_lookup; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_contract_baseline_lookup ON public.contract_baseline USING btree (battle_id, round_id);


--
-- Name: idx_donation_country_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_donation_country_created ON public.donation_tx USING btree (country_id, created_at DESC);


--
-- Name: idx_merc_country_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_merc_country_created ON public.mercenary_contracts USING btree (for_country, created_at DESC);


--
-- Name: idx_snapshots_country_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_snapshots_country_time ON public.country_snapshots USING btree (country_id, captured_at DESC);


--
-- Name: idx_wage_country_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_wage_country_created ON public.wage_tx USING btree (country_id, created_at DESC);


--
-- Name: mercenary_contracts_country_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX mercenary_contracts_country_idx ON public.mercenary_contracts USING btree (for_country, created_at DESC);


--
-- Name: money_transfers_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX money_transfers_created_idx ON public.money_transfers USING btree (created_at DESC);


--
-- Name: money_transfers_from_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX money_transfers_from_idx ON public.money_transfers USING btree (from_country, created_at DESC);


--
-- Name: money_transfers_to_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX money_transfers_to_idx ON public.money_transfers USING btree (to_country, created_at DESC);


--
-- Name: wage_tax_employee_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX wage_tax_employee_idx ON public.wage_tax USING btree (employee_tax);


--
-- Name: wage_tax_factory_country_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX wage_tax_factory_country_idx ON public.wage_tax USING btree (factory_country_id, created_at DESC);


--
-- Name: wage_tax_manager_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX wage_tax_manager_idx ON public.wage_tax USING btree (manager_tax);


--
-- Name: wage_tax_owner_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX wage_tax_owner_idx ON public.wage_tax USING btree (owner_id, created_at DESC);


--
-- Name: wage_tax_worker_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX wage_tax_worker_idx ON public.wage_tax USING btree (worker_id, created_at DESC);


--
-- Name: wealth_snapshots_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX wealth_snapshots_user_idx ON public.wealth_snapshots USING btree (user_id, captured_at DESC);


--
-- Name: weekly_country_flow_country_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX weekly_country_flow_country_idx ON public.weekly_country_flow USING btree (country_id, week_start DESC);


--
-- Name: country_snapshots country_snapshots_country_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.country_snapshots
    ADD CONSTRAINT country_snapshots_country_id_fkey FOREIGN KEY (country_id) REFERENCES public.countries(country_id) ON DELETE CASCADE;


--
-- Name: battle_bounty; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.battle_bounty ENABLE ROW LEVEL SECURITY;

--
-- Name: contract_baseline; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.contract_baseline ENABLE ROW LEVEL SECURITY;

--
-- Name: contract_baseline_chain; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.contract_baseline_chain ENABLE ROW LEVEL SECURITY;

--
-- Name: contract_baseline_meta; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.contract_baseline_meta ENABLE ROW LEVEL SECURITY;

--
-- Name: countries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.countries ENABLE ROW LEVEL SECURITY;

--
-- Name: country_snapshots; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.country_snapshots ENABLE ROW LEVEL SECURITY;

--
-- Name: donation_ingest_state; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.donation_ingest_state ENABLE ROW LEVEL SECURITY;

--
-- Name: donation_tx; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.donation_tx ENABLE ROW LEVEL SECURITY;

--
-- Name: mercenary_contracts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.mercenary_contracts ENABLE ROW LEVEL SECURITY;

--
-- Name: money_transfers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.money_transfers ENABLE ROW LEVEL SECURITY;

--
-- Name: wage_tax; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.wage_tax ENABLE ROW LEVEL SECURITY;

--
-- Name: wage_tx; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.wage_tx ENABLE ROW LEVEL SECURITY;

--
-- Name: wealth_snapshots; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.wealth_snapshots ENABLE ROW LEVEL SECURITY;

--
-- Name: weekly_country_flow; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.weekly_country_flow ENABLE ROW LEVEL SECURITY;

--
-- PostgreSQL database dump complete
--

\unrestrict SfWOCfHiz1ECpdxhc9z3wvCn84GrpYbkgRTqdKvV5jiNxZeL8S9GyRKObbzgIcE

