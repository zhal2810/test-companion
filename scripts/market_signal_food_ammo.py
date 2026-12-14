#!/usr/bin/env python3
"""Hitung signal market food+ammo (rule-based) -> market_signal_daily.

Sumber (Postgres/PostgREST):
- trading_orderbook_snapshots (latest per item)
- item_turnover (24h window)
- ammo_usage_daily (war hits ammo, UTC today)

Output:
- market_signal_daily(date_utc,item_code,signal,score,reason,updated_at)

Jalankan:
  python3 scripts/market_signal_food_ammo.py
"""
from __future__ import annotations

import json
import os
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
ITEMS = ["cookedFish", "steak", "bread", "lightAmmo", "ammo", "heavyAmmo"]
AMMO = {"lightAmmo", "ammo", "heavyAmmo"}


def log(msg: str) -> None:
    ts = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    print(f"{ts} market-signal: {msg}", flush=True)


def load_env() -> dict[str, str]:
    env: dict[str, str] = {}
    path = REPO_ROOT / ".env"
    if not path.exists():
        return env
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        env[k.strip()] = v.strip()
    return env


def env_get(file_env: dict[str, str], *names: str, default: str = "") -> str:
    for name in names:
        val = os.environ.get(name) or file_env.get(name) or ""
        if val:
            return val
    return default


def sb_headers(key: str, prefer: str = "") -> dict[str, str]:
    h = {
        "apikey": key,
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
        "Accept": "application/json",
    }
    if prefer:
        h["Prefer"] = prefer
    return h


def sb_get(base: str, key: str, path: str) -> list[dict]:
    url = f"{base}/{path}"
    req = urllib.request.Request(url, headers=sb_headers(key), method="GET")
    with urllib.request.urlopen(req, timeout=60) as res:
        raw = res.read().decode("utf-8").strip()
    if not raw:
        return []
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return []
    return data if isinstance(data, list) else []


def sb_post_rows(base: str, key: str, table: str, rows: list[dict], prefer: str) -> None:
    if not rows:
        return
    url = f"{base}/{table}"
    body = json.dumps(rows).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers=sb_headers(key, prefer), method="POST")
    with urllib.request.urlopen(req, timeout=60):
        pass


def to_num(v: object) -> float:
    try:
        return float(v) if v is not None else 0.0
    except (TypeError, ValueError):
        return 0.0


def latest_orderbook(base: str, key: str, item: str) -> dict:
    rows = sb_get(base, key, f"trading_orderbook_snapshots?item_code=eq.{urllib.parse.quote(item)}&order=snapshot_at.desc&limit=1")
    return rows[0] if rows else {}


def turnover_24h(base: str, key: str, item: str) -> dict:
    since = (datetime.now(timezone.utc) - timedelta(hours=24)).isoformat().replace("+00:00", "Z")
    rows = sb_get(
        base,
        key,
        "item_turnover?item_code=eq.{item}&bucket_start=gte.{since}&select=quantity,money,tx_count,bucket_start".format(
            item=urllib.parse.quote(item), since=urllib.parse.quote(since, safe="")
        ),
    )
    qty = sum(to_num(r.get("quantity")) for r in rows)
    money = sum(to_num(r.get("money")) for r in rows)
    tx = sum(to_num(r.get("tx_count")) for r in rows)
    avg = (money / qty) if qty > 0 else 0.0
    return {"qty": qty, "money": money, "tx": tx, "avg_price": avg, "buckets": len(rows)}


def ammo_hits_today(base: str, key: str, item: str) -> float:
    today = datetime.now(timezone.utc).date().isoformat()
    rows = sb_get(base, key, f"ammo_usage_daily?date_utc=eq.{today}&ammo=eq.{urllib.parse.quote(item)}&select=hits")
    if not rows:
        return 0.0
    return to_num(rows[0].get("hits"))


def compute_signal(item: str, ob: dict, to: dict, war_hits: float) -> tuple[str, float, str]:
    imbalance = to_num(ob.get("imbalance_pct"))  # + bid heavy, - ask heavy
    spread = to_num(ob.get("spread_pct"))
    qty = to_num(to.get("qty"))
    avg_price = to_num(to.get("avg_price"))

    score = 0.0
    reasons: list[str] = []

    # orderbook pressure
    if imbalance >= 15:
        score += 2
        reasons.append(f"buy-wall kuat ({imbalance:.1f}%)")
    elif imbalance >= 5:
        score += 1
        reasons.append(f"buy pressure ({imbalance:.1f}%)")
    elif imbalance <= -15:
        score -= 2
        reasons.append(f"sell-wall kuat ({imbalance:.1f}%)")
    elif imbalance <= -5:
        score -= 1
        reasons.append(f"sell pressure ({imbalance:.1f}%)")
    else:
        reasons.append(f"orderbook seimbang ({imbalance:.1f}%)")

    # turnover activity
    if qty > 0:
        reasons.append(f"vol24h {qty:.0f}")
    else:
        reasons.append("vol24h kosong")

    # war pressure (ammo)
    if item in AMMO:
        if war_hits >= 5000:
            score += 2
            reasons.append(f"war hits tinggi ({war_hits:.0f})")
        elif war_hits >= 1000:
            score += 1
            reasons.append(f"war hits aktif ({war_hits:.0f})")
        else:
            reasons.append(f"war hits rendah ({war_hits:.0f})")

    # spread
    if spread > 0:
        reasons.append(f"spread {spread:.2f}%")

    if score >= 3:
        signal = "STRONG_BUY"
    elif score >= 1:
        signal = "BUY"
    elif score <= -3:
        signal = "STRONG_SELL"
    elif score <= -1:
        signal = "SELL"
    else:
        signal = "BALANCED"

    if avg_price > 0:
        reasons.append(f"avg {avg_price:.4f}")
    return signal, score, "; ".join(reasons)


def main() -> int:
    file_env = load_env()
    sb_base = env_get(file_env, "SUPABASE_CORE_URL", "SUPABASE_URL", "SUPABASE_BIGDATA_URL").rstrip("/")
    if sb_base and not sb_base.endswith("/rest/v1"):
        sb_base = sb_base + "/rest/v1"
    sb_key = env_get(
        file_env,
        "SUPABASE_CORE_SERVICE_KEY",
        "SUPABASE_SERVICE_KEY",
        "SUPABASE_BIGDATA_SERVICE_KEY",
    )
    sb_big = env_get(file_env, "SUPABASE_BIGDATA_URL", "SUPABASE_CORE_URL", "SUPABASE_URL").rstrip("/")
    if sb_big and not sb_big.endswith("/rest/v1"):
        sb_big = sb_big + "/rest/v1"
    sb_big_key = env_get(file_env, "SUPABASE_BIGDATA_SERVICE_KEY", "SUPABASE_CORE_SERVICE_KEY", "SUPABASE_SERVICE_KEY")
    if not sb_base or not sb_key:
        log("skip: SUPABASE_URL/SUPABASE_SERVICE_KEY belum diset")
        return 0

    now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    date_utc = datetime.now(timezone.utc).date().isoformat()
    rows: list[dict] = []

    for item in ITEMS:
        try:
            ob = latest_orderbook(sb_base, sb_key, item)
            to = turnover_24h(sb_big or sb_base, sb_big_key or sb_key, item)
            war_hits = ammo_hits_today(sb_base, sb_key, item) if item in AMMO else 0.0
            signal, score, reason = compute_signal(item, ob, to, war_hits)
            rows.append({
                "date_utc": date_utc,
                "item_code": item,
                "signal": signal,
                "score": score,
                "reason": reason[:500],
                "updated_at": now_iso,
            })
            log(f"{item}: {signal} score={score} | {reason}")
        except Exception as e:  # noqa: BLE001
            log(f"fail item={item} err={e}")

    sb_post_rows(sb_base, sb_key, "market_signal_daily", rows, "resolution=merge-duplicates,return=minimal")
    log(f"upserted={len(rows)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
