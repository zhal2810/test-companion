-- migration/market_orderbook_signals.sql
-- Ingest orderbook snapshots & market signals

CREATE TABLE IF NOT EXISTS public.trading_orderbook_snapshots (
    item_code text NOT NULL,
    snapshot_at timestamp with time zone DEFAULT now() NOT NULL,
    bid_price numeric,
    bid_quantity numeric,
    bid_order_count integer,
    ask_price numeric,
    ask_quantity numeric,
    ask_order_count integer,
    spread_pct numeric,
    imbalance_pct numeric, -- (bid_qty - ask_qty) / (bid_qty + ask_qty)
    raw_data jsonb, -- top bids/asks
    PRIMARY KEY (item_code, snapshot_at)
);

CREATE TABLE IF NOT EXISTS public.market_signal_daily (
    date_utc date NOT NULL,
    item_code text NOT NULL,
    signal text, -- BUY, STRONG_BUY, SELL, STRONG_SELL, NEUTRAL
    score numeric, -- 0-100
    reason text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    PRIMARY KEY (date_utc, item_code)
);

CREATE INDEX IF NOT EXISTS idx_orderbook_item_ts ON public.trading_orderbook_snapshots (item_code, snapshot_at DESC);

-- PostgREST memakai role era_service (BYPASSRLS).
GRANT ALL PRIVILEGES ON TABLE public.trading_orderbook_snapshots TO era_service;
GRANT ALL PRIVILEGES ON TABLE public.market_signal_daily TO era_service;

-- Muat ulang schema cache PostgREST agar tabel langsung terlihat.
NOTIFY pgrst, 'reload schema';
