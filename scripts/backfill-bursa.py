"""Backfill bursa_candles per item via dev-server ingest.

Pemakaian:
  python3 scripts/backfill-bursa.py ammo bread fish
  python3 scripts/backfill-bursa.py --all --only-stale
  python3 scripts/backfill-bursa.py --all --depth-hours 48 --settle 0

Butuh dev server lokal jalan (PORT 3000 default, bisa override DEV_BASE).
"""
import csv  # noqa: F401
import json
import os
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pg_client import pg_request

DEV_BASE = os.environ.get("DEV_BASE", "http://localhost:3000")


def ts(s):
    return datetime.fromisoformat(str(s).replace("Z", "+00:00")).timestamp()


def dev_ingest(item, pages, cursor=None, stop_before=None):
    q = {"itemCode": item, "pages": str(pages)}
    if cursor:
        q["cursor"] = cursor
    if stop_before:
        q["stopBefore"] = stop_before
    url = DEV_BASE + "/api/tracker/bursa-ingest?" + urllib.parse.urlencode(q)
    req = urllib.request.Request(url, headers={"Accept": "application/json"})
    res = json.loads(urllib.request.urlopen(req, timeout=300).read().decode())
    return res.get("data", {})


def process_item(item, gap_threshold_s=5400, max_loops=6):
    fronts = pg_request("GET", f"bursa_frontier?item_code=eq.{item}&select=newest_seen_at")
    buckets = pg_request(
        "GET",
        f"bursa_candles?item_code=eq.{item}&tf=eq.1h&select=bucket_start&order=bucket_start.desc&limit=1"
    )
    newest = fronts[0]["newest_seen_at"] if fronts else None
    latest_bucket = buckets[0]["bucket_start"] if buckets else None

    if not newest:
        d = dev_ingest(item, 30)
        return f"{item}: no-frontier -> ingest newTx={d.get('newTx')} touched={d.get('bucketsTouched')} warn={d.get('writeError')}"

    gap = ts(newest) - (ts(latest_bucket) if latest_bucket else 0)
    if latest_bucket and gap <= gap_threshold_s:
        d = dev_ingest(item, 10)
        return (
            f"{item}: gap kecil ({gap / 3600:.1f} jam) -> topup "
            f"newTx={d.get('newTx')} touched={d.get('bucketsTouched')} warn={d.get('writeError')}"
        )

    # Rewind frontier ke jam bucket terakhir, lalu isi maju sampai penanda awal.
    rewind_iso = latest_bucket if latest_bucket else newest
    pg_request("PATCH", f"bursa_frontier?item_code=eq.{item}", {"newest_seen_at": rewind_iso})
    total_new, total_touched, warns = 0, 0, set()
    for _ in range(max_loops):
        d = dev_ingest(item, 30)
        total_new += d.get("newTx", 0) or 0
        total_touched += d.get("bucketsTouched", 0) or 0
        if d.get("writeError"):
            warns.add(str(d["writeError"])[:120])
        oldest = d.get("oldestSeen")
        if d.get("done") or not d.get("nextCursor") or (d.get("newTx", 0) or 0) == 0:
            break
        if oldest and ts(oldest) <= ts(rewind_iso):
            break
    # Top-up terakhir (delta normal) agar frontier sampai posisi terkini.
    d = dev_ingest(item, 10)
    fronts2 = pg_request("GET", f"bursa_frontier?item_code=eq.{item}&select=newest_seen_at")
    buckets2 = pg_request(
        "GET",
        f"bursa_candles?item_code=eq.{item}&tf=eq.1h&select=bucket_start&order=bucket_start.desc&limit=1"
    )
    return (
        f"{item}: GAP {gap / 3600:.1f} jam -> backfill newTx={total_new} "
        f"touched={total_touched} warns={sorted(warns) or '-'} | "
        f"bucket={buckets2[0]['bucket_start'] if buckets2 else '-'} "
        f"frontier={fronts2[0]['newest_seen_at'] if fronts2 else '-'}"
    )


def process_item_deep(item, depth_hours, settle_s=0, max_loops=60):
    now = datetime.now(timezone.utc)
    target = now.replace(minute=0, second=0, microsecond=0) - timedelta(hours=depth_hours)
    target_iso = target.isoformat()
    front_path = f"bursa_frontier?item_code=eq.{item}"
    arm_body = {"newest_seen_at": target_iso, "updated_at": now.isoformat()}

    def arm():
        pg_request("PATCH", front_path, arm_body)
        if settle_s > 0:
            time.sleep(settle_s)
        pg_request("PATCH", front_path, arm_body)
        for tf in ("1h", "12h"):
            pg_request(
                "DELETE",
                f"bursa_candles?item_code=eq.{item}&tf=eq.{tf}&bucket_start=gte.{urllib.parse.quote(target_iso)}"
            )

    def frontier_newest():
        rows = pg_request("GET", f"{front_path}&select=newest_seen_at")
        return rows[0]["newest_seen_at"] if rows else None

    def stalled(d):
        if d.get("done") or d.get("nextCursor"):
            return False
        oldest = d.get("oldestSeen")
        return (not oldest) or ts(oldest) > ts(target_iso)

    arm()
    d1 = dev_ingest(item, 30, stop_before=target_iso)
    if stalled(d1):
        arm()
        d1 = dev_ingest(item, 30, stop_before=target_iso)
        if stalled(d1):
            return f"{item}: DEPTH {depth_hours}h STALL (frontier terus ketimpa) newTx={d1.get('newTx')} oldest={d1.get('oldestSeen')}"

    f1 = frontier_newest()
    calls = [d1]
    cursor = d1.get("nextCursor")
    zeros = 0
    while cursor and len(calls) <= max_loops:
        d = calls[-1]
        if d.get("done"):
            break
        if d.get("oldestSeen") and ts(d["oldestSeen"]) <= ts(target_iso):
            break
        zeros = zeros + 1 if not d.get("newTx") else 0
        if zeros >= 2:
            break
        nd = dev_ingest(item, 30, cursor=cursor, stop_before=target_iso)
        calls.append(nd)
        cursor = nd.get("nextCursor")

    last = calls[-1]
    reached = bool((last.get("oldestSeen") and ts(last["oldestSeen"]) <= ts(target_iso)) or last.get("done"))
    warns = sorted({str(c["writeError"])[:120] for c in calls if c.get("writeError")})
    total_new = sum(c.get("newTx") or 0 for c in calls)
    total_touched = sum(c.get("bucketsTouched") or 0 for c in calls)

    cur = frontier_newest()
    final = max([v for v in (f1, cur) if v], key=ts) if (f1 or cur) else None
    if final:
        pg_request("PATCH", front_path, {"newest_seen_at": final, "updated_at": datetime.now(timezone.utc).isoformat()})

    mn = pg_request(
        "GET",
        f"bursa_candles?item_code=eq.{item}&tf=eq.1h&bucket_start=gte.{urllib.parse.quote(target_iso)}&select=bucket_start&order=bucket_start.asc&limit=1"
    )
    status = "OK" if reached and not warns else ("WARN" if reached else "DALAM")
    return (
        f"{item}: DEPTH {depth_hours}h {status} calls={len(calls)} newTx={total_new} "
        f"touched={total_touched} oldest={last.get('oldestSeen')} "
        f"bucketMin={mn[0]['bucket_start'] if mn else '-'} frontier={final} "
        f"warns={warns or '-'}"
    )


ALL_ITEMS = [
    "ammo", "bread", "case1", "case2", "coca", "cocain", "concrete", "cookedFish",
    "fish", "grain", "heavyAmmo", "iron", "lead", "lightAmmo", "limestone", "livestock",
    "oil", "paper", "petroleum", "scraps", "steel", "steak", "wood",
]


def main(argv):
    use_all = "--all" in argv
    only_stale = "--only-stale" in argv
    depth, settle = 0.0, 0.0
    positional = []
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == "--depth-hours":
            depth = float(argv[i + 1])
            i += 1
        elif a == "--settle":
            settle = float(argv[i + 1])
            i += 1
        elif a not in ("--all", "--only-stale"):
            positional.append(a)
        i += 1
    items = list(ALL_ITEMS) if (use_all or not positional) else positional
    threshold = 5400 if only_stale else -1
    for it in items:
        try:
            if depth > 0:
                print(process_item_deep(it, depth, settle), flush=True)
            else:
                print(process_item(it, gap_threshold_s=threshold), flush=True)
        except Exception as e:
            print(f"{it}: ERROR {str(e)[:300]}", flush=True)


if __name__ == "__main__":
    main(sys.argv[1:])