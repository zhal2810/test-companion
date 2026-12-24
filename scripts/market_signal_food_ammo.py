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
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pg_client import pg_request

API2 = "https://api2.warera.io/trpc"
ITEMS = ["cookedFish", "steak", "bread", "lightAmmo", "ammo", "heavyAmmo"]
AMMO = {"lightAmmo", "ammo", "heavyAmmo"}

def log(msg: str) -> None:
    ts = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    print(f"{ts} market-signal: {msg}", flush=True)

def to_num(v: object) -> float:
    try:
        return float(v) if v is not None else 0.0
    except (TypeError, ValueError):
        return 0.0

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
    now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    date_utc = datetime.now(timezone.utc).date().isoformat()
    rows: list[dict] = []

    for item in ITEMS:
        try:
            ob = latest_orderbook(sb_base, sb_key, item)
            to = turnover_24h(sb_base, sb_key, item)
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

    pg_request("POST", "market_signal_daily", rows, prefer="resolution=merge-duplicates,return=minimal")
    log(f"upserted={len(rows)}")
    return 0

if __name__ == "__main__":
    raise SystemExit(main())