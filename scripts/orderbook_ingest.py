#!/usr/bin/env python3
"""Snapshot orderbook WarEra (food + ammo) ke Postgres.

Sumber: tradingOrder.getTopOrders (per item)
Tabel : trading_orderbook_snapshots

Jalankan:
  python3 scripts/orderbook_ingest.py

Env:
  DATABASE_URL / DB_ROLE (dipakai pg_client untuk Postgres native)
  OWNER_API_TOKEN (opsional)

"""
from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pg_client import pg_request

API2 = "https://api2.warera.io/trpc"
REPO_ROOT = Path(__file__).resolve().parents[1]
ITEMS = ["cookedFish", "steak", "bread", "lightAmmo", "ammo", "heavyAmmo"]

def log(msg: str) -> None:
    ts = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    print(f"{ts} orderbook-ingest: {msg}", flush=True)

def trpc_post(procedure: str, payload: dict, api_key: str = "", retries: int = 3) -> dict:
    url = f"{API2}/{procedure}"
    body = json.dumps(payload).encode("utf-8")
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "Mozilla/5.0 (compatible; WarEraCompanion/1.0)",
    }
    if api_key:
        headers["X-API-Key"] = api_key
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    for attempt in range(retries):
        try:
            with urllib.request.urlopen(req, timeout=30) as res:
                data = json.loads(res.read().decode("utf-8"))
            result = data.get("result", {})
            if isinstance(result, dict):
                return result.get("data") or {}
            return {}
        except urllib.error.HTTPError as err:
            retryable = err.code in (429, 500, 502, 503, 504)
            if not retryable or attempt >= retries - 1:
                raise
            wait = 5 * (attempt + 1)
            log(f"retry {attempt + 1}/{retries - 1} in {wait}s after HTTP {err.code} ({procedure})")
            time.sleep(wait)
        except urllib.error.URLError as err:
            if attempt >= retries - 1:
                raise
            wait = 5 * (attempt + 1)
            log(f"retry {attempt + 1}/{retries - 1} in {wait}s after network error ({err.reason})")
            time.sleep(wait)
    return {}

def to_num(v: object) -> float:
    try:
        return float(v) if v is not None else 0.0
    except (TypeError, ValueError):
        return 0.0

def main() -> int:
    now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    rows: list[dict] = []
    ok = 0
    fail = 0

    for item in ITEMS:
        try:
            data = trpc_post("tradingOrder.getTopOrders", {"itemCode": item, "limit": 100})
            buy_orders = data.get("buyOrders") or data.get("bids") or []
            sell_orders = data.get("sellOrders") or data.get("asks") or []
            if not isinstance(buy_orders, list):
                buy_orders = []
            if not isinstance(sell_orders, list):
                sell_orders = []

            bid_qty = sum(to_num(o.get("quantity")) for o in buy_orders if isinstance(o, dict))
            ask_qty = sum(to_num(o.get("quantity")) for o in sell_orders if isinstance(o, dict))
            bid_count = len(buy_orders)
            ask_count = len(sell_orders)

            bid_prices = [to_num(o.get("price")) for o in buy_orders if isinstance(o, dict) and to_num(o.get("price")) > 0]
            ask_prices = [to_num(o.get("price")) for o in sell_orders if isinstance(o, dict) and to_num(o.get("price")) > 0]
            top_bid = max(bid_prices) if bid_prices else None
            top_ask = min(ask_prices) if ask_prices else None

            spread_pct = None
            if top_bid and top_ask and top_bid > 0:
                spread_pct = ((top_ask - top_bid) / top_bid) * 100.0

            total = bid_qty + ask_qty
            imbalance_pct = ((bid_qty - ask_qty) / total * 100.0) if total > 0 else 0.0

            rows.append({
                "item_code": item,
                "snapshot_at": now_iso,
                "bid_price": top_bid,
                "bid_quantity": bid_qty,
                "bid_order_count": bid_count,
                "ask_price": top_ask,
                "ask_quantity": ask_qty,
                "ask_order_count": ask_count,
                "spread_pct": spread_pct,
                "imbalance_pct": imbalance_pct,
                "raw_data": {"buyOrders": buy_orders[:20], "sellOrders": sell_orders[:20]},
            })
            ok += 1
        except Exception as e:
            fail += 1
            log(f"fail item={item} err={e}")

        if item != ITEMS[-1]:
            time.sleep(1.0)

    log(f"ok={ok} fail={fail} items={len(ITEMS)}")
    if rows:
        try:
            pg_request("POST", "trading_orderbook_snapshots", rows, prefer="return=minimal")
            log(f"inserted={len(rows)}")
        except Exception as err:
            log(f"insert failed: {err}")
            return 1

    return 0 if fail == 0 else 1

if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as err:
        log(f"error: {err}")
        raise SystemExit(1)