#!/usr/bin/env python3
"""Snapshot damage per round via battle.getById (TRPC).
Jalankan: python3 scripts/battle_damage_ingest.py
"""
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

API2 = "https://api2.warera.io/trpc"
REPO_ROOT = Path(__file__).resolve().parents[1]

def log(msg: str) -> None:
    ts = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    print(f"{ts} battle-damage: {msg}", flush=True)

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

RATE_REMAINING = -1.0
RATE_RESET_AT = 0.0

# Top Damage leaderboard: ranking damage per user/country/MU.
# api2 rate limit per token ~500 req/menit, 1 request = batch maks 50 prosedur,
# jadi tiap putaran = 1 HTTP request. Kandidat dibatasi 25 battle (live damage
# terbesar, yang paling relevan untuk leaderboard hari ini), bukan semua battle.
MAX_RANK_BATTLES = 25     # batas kandidat ranking (rate limit api2)
MAX_RANK_PAGES = 400      # putaran batch; tiap putaran 50 prosedur (?batch=1)
RANK_REFRESH_SECONDS = 600 # lewati battle yang baru di-extract


def note_rate_headers(headers: object) -> None:
    """Ikuti ratelimit-remaining / ratelimit-reset dari server (bukan tebak delay)."""
    global RATE_REMAINING, RATE_RESET_AT
    if headers is None:
        return
    try:
        remaining = headers.get("ratelimit-remaining")  # type: ignore[attr-defined]
        if remaining is not None:
            RATE_REMAINING = float(remaining)
    except (TypeError, ValueError, AttributeError):
        pass
    try:
        raw = headers.get("ratelimit-reset")  # type: ignore[attr-defined]
        if raw is not None:
            try:
                value = float(raw)
            except (TypeError, ValueError):
                value = parsedate_to_datetime(str(raw)).timestamp()
            RATE_RESET_AT = value if value > 1_000_000_000 else time.time() + value
    except (TypeError, ValueError, AttributeError, OverflowError):
        pass


def wait_for_rate_limit() -> None:
    if RATE_REMAINING == 0 and RATE_RESET_AT:
        delay = RATE_RESET_AT - time.time()
        if delay > 0:
            time.sleep(min(delay + 0.5, 90))


def trpc_batch(calls: list[tuple[str, dict]], api_key: str = "", attempt: int = 0) -> list[dict]:
    """Batch ≤50 prosedur dalam 1 POST; 429 ditunda sampai ratelimit-reset."""
    if not calls:
        return []
    proc = ",".join(name for name, _ in calls)
    body = {str(i): payload for i, (_, payload) in enumerate(calls)}
    if len(calls) > 50:
        # api2: 1 request = batch maks 50 prosedur (?batch=1); lebih banyak
        # -> 429/400. Bagi per 50, hasil digabung per urutan input.
        out: list[dict] = []
        for i in range(0, len(calls), 15):
            out.extend(trpc_batch(calls[i:i + 15], api_key, attempt))
        return out
    url = f"{API2}/{proc}?batch=1"
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "Mozilla/5.0 (compatible; WarEraCompanion/1.0)",
    }
    if api_key:
        headers["X-API-Key"] = api_key
    req = urllib.request.Request(url, data=json.dumps(body).encode("utf-8"), headers=headers, method="POST")

    while True:
        wait_for_rate_limit()
        try:
            with urllib.request.urlopen(req, timeout=45) as res:
                note_rate_headers(res.headers)
                raw = json.loads(res.read().decode("utf-8"))
            break
        except urllib.error.HTTPError as err:
            note_rate_headers(err.headers)
            transient = err.code == 429 or err.code in (500, 502, 503, 504, 520, 521, 522, 524)
            if not transient or attempt >= 4:
                raise
            delay = 0.6 * (attempt + 1)
            if err.code == 429 and RATE_RESET_AT:
                delay = max(delay, RATE_RESET_AT - time.time())
            time.sleep(min(max(delay, 0) + 0.5, 90))
            attempt += 1
            continue

    if not isinstance(raw, list):
        return []
    out: list[dict] = []
    for entry in raw:
        result = entry.get("result", {}) if isinstance(entry, dict) else None
        data = result.get("data") if isinstance(result, dict) else None
        out.append(data if isinstance(data, dict) else {})
    return out


def trpc_post(procedure: str, payload: dict, api_key: str = "") -> dict:
    out = trpc_batch([(procedure, payload)], api_key)
    return out[0] if out else {}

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

def sb_request(base: str, key: str, method: str, path: str, *, payload: object = None, prefer: str = "") -> object:
    url = f"{base}/{path}"
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(url, data=data, headers=sb_headers(key, prefer), method=method)
    with urllib.request.urlopen(req, timeout=60) as res:
        raw = res.read().decode("utf-8").strip()
    if not raw:
        return []
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return []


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

def to_int(v: object, default: int = 0) -> int:
    try:
        if v is None:
            return default
        return int(float(v))
    except (TypeError, ValueError):
        return default

def pick_side_damage(side_obj: object) -> tuple[float, int]:
    if not isinstance(side_obj, dict):
        return 0.0, 0
    damage = side_obj.get("damage") or side_obj.get("damages") or side_obj.get("totalDamage") or side_obj.get("damageDealt") or side_obj.get("value")
    stats = side_obj.get("stats")
    if damage is None and isinstance(stats, dict):
        damage = stats.get("damage") or stats.get("damages") or stats.get("totalDamage")
    points = side_obj.get("points")
    if damage is None and isinstance(points, dict):
        damage = points.get("damage") or points.get("total")
    hits = side_obj.get("hits") or side_obj.get("hitCount") or side_obj.get("totalHits")
    if hits is None and isinstance(stats, dict):
        hits = stats.get("hits") or stats.get("hitCount")
    return to_num(damage), to_int(hits, 0)

def extract_round_rows(battle: dict, snapshot_at: str) -> list[dict]:
    battle_id = str(battle.get("_id") or battle.get("id") or "").strip()
    if not battle_id:
        return []

    candidates: list[tuple[int | None, dict]] = []

    def add_rounds(obj: object) -> None:
        if isinstance(obj, list):
            for i, r in enumerate(obj, start=1):
                if isinstance(r, dict):
                    candidates.append((i, r))
        elif isinstance(obj, dict):
            looks_like_round = any(k in obj for k in ("attacker", "defender", "round", "roundId", "side"))
            if looks_like_round:
                candidates.append((None, obj))
            else:
                for k, r in obj.items():
                    if isinstance(r, dict):
                        rn = to_int(k, -1)
                        candidates.append((rn if rn >= 0 else None, r))

    add_rounds(battle.get("rounds"))
    add_rounds(battle.get("roundsHistory"))
    add_rounds(battle.get("roundHistory"))

    if not candidates and (isinstance(battle.get("attacker"), dict) or isinstance(battle.get("defender"), dict)):
        round_hint = battle.get("currentRound")
        round_id_hint = to_int(round_hint, -1)
        if round_id_hint < 0:
            round_id_hint = to_int(battle.get("round") or battle.get("currentRoundNumber"), -1)
        candidates.append((round_id_hint if round_id_hint >= 0 else 0, {
            "attacker": battle.get("attacker"),
            "defender": battle.get("defender"),
            "round": round_id_hint if round_id_hint >= 0 else 0,
        }))

    current = battle.get("currentRound")
    if isinstance(current, dict):
        candidates.append((None, current))

    out: list[dict] = []
    seen: set[tuple[str, int, str]] = set()
    for idx, r in candidates:
        round_id = to_int(r.get("round") or r.get("roundId") or r.get("roundNumber") or r.get("index") or r.get("no"), -1)
        if round_id < 0:
            round_id = to_int(r.get("_id") or r.get("id"), -1)
        if round_id < 0 and idx is not None:
            round_id = idx
        if round_id < 0:
            round_id = 0
        for side in ("attacker", "defender"):
            side_obj = r.get(side)
            if side_obj is None and isinstance(r.get("sides"), dict):
                side_obj = r["sides"].get(side)
            damage_total, hit_count = pick_side_damage(side_obj)
            # roundsHistory pakai field datar: attackerDamages / defenderDamages
            flat = r.get(f"{side}Damages")
            if flat is None:
                flat = r.get(f"{side}damages")
            if flat is not None:
                damage_total = to_num(flat)
            key = (battle_id, round_id, side)
            if key in seen:
                continue
            seen.add(key)
            out.append({
                "battle_id": battle_id,
                "round_id": round_id,
                "side": side,
                "damage_total": damage_total,
                "hit_count": hit_count,
                "snapshot_at": snapshot_at,
            })
    return out

def fetch_damage_rankings(
    battle_ids: list[str],
    live_by_battle: dict[str, dict],
    date_utc: str,
    snapshot_at: str,
    sb_base: str,
    sb_key: str,
    api_key: str,
) -> tuple[int, int]:
    """Snapshot ranking damage (user/country/mu) untuk Top Damage hari ini.

    Sumber battle ID = active_battles_cache (sama dengan round damage), bukan
    battles_meta yang bisa stale. Ranking battleRanking.getRanking bersifat
    kumulatif per battle; untuk battle aktif hasilnya dilabeli tanggal UTC
    hari ini agar view harian tetap bisa mengagregasi.
    """
    def live_damage(bid: str) -> float:
        lr = live_by_battle.get(bid) or {}
        return to_num(lr.get("attacker_damages")) + to_num(lr.get("defender_damages"))

    candidates: list[str] = []
    for bid in sorted(battle_ids, key=live_damage, reverse=True):
        if not bid:
            continue
        if len(candidates) >= MAX_RANK_BATTLES:
            break
        try:
            prev = sb_request(
                sb_base, sb_key, "GET",
                f"battle_damage?battle_id=eq.{urllib.parse.quote(bid)}"
                "&select=captured_at&order=captured_at.desc&limit=1",
            )
            if isinstance(prev, list) and prev and prev[0].get("captured_at"):
                ts = str(prev[0]["captured_at"]).replace("Z", "+00:00")
                age = (datetime.now(timezone.utc) - datetime.fromisoformat(ts)).total_seconds()
                if age < RANK_REFRESH_SECONDS:
                    continue
        except Exception:
            pass
        candidates.append(bid)
    if not candidates:
        return 0, 0

    tracks: dict[tuple[str, str, str], dict] = {}
    for bid in candidates:
        for rtype in ("user", "country", "mu"):
            for side in ("attacker", "defender"):
                tracks[(bid, rtype, side)] = {"cursor": "", "seen": set(), "done": False}

    user_rows: dict[tuple[str, str, str], dict] = {}
    agg_rows: dict[tuple[str, str, str, str], dict] = {}
    # Loop per track sampai nextCursor habis (MAX_RANK_PAGES = putaran batch,
    # bukan halaman: tiap putaran bisa memuat banyak halaman lewat trpc_batch).
    for _ in range(MAX_RANK_PAGES):
        pending = [(k, tr) for k, tr in tracks.items() if not tr["done"]]
        if not pending:
            break
        calls: list[tuple[str, dict]] = []
        for (bid, rtype, side), tr in pending:
            payload = {
                "battleId": bid,
                "dataType": "damage",
                "type": rtype,
                "side": side,
                "limit": 100,
            }
            if tr["cursor"]:
                payload["cursor"] = tr["cursor"]
            calls.append(("battleRanking.getRanking", payload))
        try:
            results = trpc_batch(calls, api_key)
        except Exception as e:
            log(f"warn: ranking batch gagal: {e}")
            break

        for ((bid, rtype, side), tr), data in zip(pending, results):
            if not isinstance(data, dict):
                tr["done"] = True
                continue
            items = data.get("items") or []
            total = to_int(data.get("itemCount"), len(items))
            for r in items:
                if not isinstance(r, dict):
                    continue
                field = "user" if rtype == "user" else "country" if rtype == "country" else "mu"
                gid = str(r.get(field) or r.get("group_id") or "").strip()
                if not gid:
                    # baris tanpa id grup tidak bisa dikelompokkan -> skip,
                    # tapi tetap di-log supaya bisa dicek kalau tidak normal.
                    log(f"warn: ranking {rtype} tanpa id di battle {bid} sisi {side}")
                    continue
                common = {
                    "battle_id": bid,
                    "side": side,
                    "damage": to_num(r.get("value")),
                    "rank": to_int(r.get("rank"), 0) if r.get("rank") is not None else None,
                    "total_participants": total or None,
                    "battle_date": date_utc,
                    "captured_at": snapshot_at,
                }
                if rtype == "user":
                    # PK battle_damage = (battle_id, user_id, side).
                    user_rows[(bid, gid, side)] = {"user_id": gid, **common}
                else:
                    # PK battle_damage_agg = (battle_id, group_type, group_id, side).
                    agg_rows[(bid, rtype, gid, side)] = {"group_type": rtype, "group_id": gid, **common}
            nxt = data.get("nextCursor")
            if not isinstance(nxt, str) or not nxt or nxt in tr["seen"] or not items:
                tr["done"] = True
            else:
                tr["seen"].add(nxt)
                tr["cursor"] = nxt

    # Fetch loot untuk setiap (battle, user) dari api2 battleLootSummary.getByBattleAndUser
    if user_rows and api_key:
        try:
            loot_calls = [
                ("battleLootSummary.getByBattleAndUser", {"battleId": bid, "userId": uid})
                for bid, uid, side in sorted(user_rows.keys())
            ]
            for i in range(0, len(loot_calls), 20):
                batch_calls = loot_calls[i:i + 20]
                try:
                    loot_results = trpc_batch(batch_calls, api_key)
                    for (bid, uid, side), loot_data in zip(
                        sorted(user_rows.keys())[i:i + 20],
                        loot_results,
                    ):
                        if not isinstance(loot_data, dict):
                            continue
                        # Parse loot response: {items: [...], case1Count, poolLoot, ...}
                        loot_summary = {"items": []}
                        pool_loot = loot_data.get("poolLoot")
                        if isinstance(pool_loot, list):
                            for item in pool_loot:
                                if isinstance(item, dict):
                                    loot_summary["items"].append({
                                        "code": str(item.get("itemCode") or item.get("code") or ""),
                                        "name": str(item.get("itemName") or item.get("name") or ""),
                                        "qty": to_int(item.get("quantity") or item.get("qty"), 1),
                                        "side": side,
                                    })
                        if loot_summary["items"]:
                            user_rows[(bid, uid, side)]["loot_summary"] = loot_summary
                except Exception as e:
                    log(f"warn: loot batch {i // 20 + 1} gagal: {e}")
        except Exception as e:
            log(f"warn: loot fetch gagal: {e}")

    for table, rows in (
        ("battle_damage", list(user_rows.values())),
        ("battle_damage_agg", list(agg_rows.values())),
    ):
        for i in range(0, len(rows), 100):
            sb_post_rows(sb_base, sb_key, table, rows[i:i + 100], "resolution=merge-duplicates,return=minimal")
    return len(candidates), len(user_rows) + len(agg_rows)

def build_agg_from_users(
    user_rows: dict[tuple[str, str, str], dict],
    group_by_user: dict[str, dict[str, str]],
    battle_date: str,
    captured_at: str,
) -> dict[tuple[str, str, str, str], dict]:
    """Battle_damage_agg (country/mu) juga dihitung dari baris user (battle_damage).

    Tanpa ini, agg hanya dari getRanking type=country/mu yang bisa putus saat
    pagination berhenti (battle >100 pemain). Total grup = total user di battle,
    jadi leaderboard konsisten dengan per-user. group_by_user diisi pemanggil
    dari mapping user -> (country_id, mu_id) lewat battles_meta.
    """
    totals: dict[tuple[str, str, str, str], dict] = {}
    for (bid, uid, side), row in user_rows.items():
        if not bid:
            continue
        info = group_by_user.get(uid) or {}
        for group_type, gid in (("country", info.get("country")), ("mu", info.get("mu"))):
            if not gid:
                continue
            key = (bid, group_type, gid, side)
            entry = totals.get(key)
            if entry is None:
                entry = totals[key] = {
                    "battle_id": bid,
                    "group_type": group_type,
                    "group_id": gid,
                    "side": side,
                    "damage": 0.0,
                    "battle_date": battle_date,
                    "captured_at": captured_at,
                }
            entry["damage"] += float(row.get("damage") or 0)
    return totals


def resolve_user_groups(
    sb_base: str,
    sb_key: str,
    rows: list[dict],
) -> dict[str, dict[str, str]]:
    """user -> {country, mu} dari battles_meta per sisi peserta battle."""
    if not rows:
        return {}
    out: dict[str, dict[str, str]] = {}
    try:
        meta = sb_request(
            sb_base, sb_key, "GET",
            "battles_meta?select=battle_id,attacker_country,defender_country,attacker_mu,defender_mu&limit=200000",
        ) or []
    except Exception:
        meta = []
    meta_by_battle = {
        str(r.get("battle_id")): r for r in meta if isinstance(r, dict) and r.get("battle_id")
    }
    # (battle,user) -> side dari battle_damage
    side_of: dict[tuple[str, str], str] = {}
    for r in rows:
        bid = str(r.get("battle_id") or "")
        uid = str(r.get("user_id") or "")
        if bid and uid:
            side_of[(bid, uid)] = str(r.get("side") or "")
    for (bid, uid), side in side_of.items():
        m = meta_by_battle.get(bid) or {}
        if not (m.get("attacker_country") or m.get("defender_country")):
            continue
        cur = out.setdefault(uid, {"country": "", "mu": ""})
        if side == "defender":
            if m.get("defender_country"):
                cur["country"] = str(m.get("defender_country"))
            if m.get("defender_mu"):
                cur["mu"] = str(m.get("defender_mu"))
        else:
            if m.get("attacker_country"):
                cur["country"] = str(m.get("attacker_country"))
            if m.get("attacker_mu"):
                cur["mu"] = str(m.get("attacker_mu"))
    return out


def main() -> int:
    file_env = load_env()
    sb_base = env_get(file_env, "SUPABASE_CORE_URL", "SUPABASE_URL", "SUPABASE_BIGDATA_URL").rstrip("/")
    if sb_base and not sb_base.endswith("/rest/v1"):
        sb_base = sb_base + "/rest/v1"
    sb_key = env_get(file_env, "SUPABASE_CORE_SERVICE_KEY", "SUPABASE_SERVICE_KEY", "SUPABASE_BIGDATA_SERVICE_KEY")
    api_key = env_get(file_env, "OWNER_API_TOKEN")

    if not sb_base or not sb_key:
        log("skip: DB credentials belum diset")
        return 0

    snapshot_at = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    date_utc = datetime.now(timezone.utc).date().isoformat()

    # ambil ID battle aktif dari cache lokal (disinkron battle_sync.py)
    battle_ids: list[str] = []
    try:
        rows = sb_request(sb_base, sb_key, "GET", "active_battles_cache?select=battle_id")
        if isinstance(rows, list):
            battle_ids = [str(r.get("battle_id") or "").strip() for r in rows if isinstance(r, dict) and r.get("battle_id")]
    except Exception as e:
        log(f"warn: gagal baca active_battles_cache: {e}")

    # ranking hanya butuh battle aktif yang datanya sudah ada; ambil yang ada
    # di battle_damage/battle_live_round supaya tidak request untuk battle
    # yang belum pernah diekstrak (404/duplikat batch).
    if battle_ids:
        try:
            seen = sb_request(
                sb_base, sb_key, "GET",
                "battle_damage?select=battle_id&limit=100000",
            )
            if isinstance(seen, list):
                known = {str(r.get("battle_id")) for r in seen if isinstance(r, dict) and r.get("battle_id")}
                if known:
                    battle_ids = [b for b in battle_ids if b in known]
        except Exception:
            pass

    # fallback: kalau cache kosong, ambil langsung dari API
    if not battle_ids:
        try:
            data = trpc_post("battle.getBattles", {"isActive": True, "limit": 100}, api_key)
            items = data.get("items") if isinstance(data, dict) else None
            if isinstance(items, list):
                battle_ids = [str(b.get("_id") or b.get("id") or "").strip() for b in items if isinstance(b, dict) and (b.get("_id") or b.get("id"))]
        except Exception as e:
            log(f"warn: fallback getBattles gagal: {e}")

    # round aktif: damage asli dari battle_live_round (getLiveBattleData via battle_sync)
    # Dipakai dua kali: urutkan kandidat ranking dan mengganti round aktif
    # pada detail_rows di bawah.
    live_by_battle: dict[str, dict] = {}
    try:
        live_rows = sb_request(
            sb_base, sb_key, "GET",
            "battle_live_round?select=battle_id,round_number,attacker_damages,defender_damages,fetched_at",
        )
        if isinstance(live_rows, list):
            for lr in live_rows:
                if isinstance(lr, dict) and lr.get("battle_id"):
                    live_by_battle[str(lr["battle_id"])] = lr
    except Exception as e:
        log(f"warn: gagal baca battle_live_round: {e}")

    detail_rows: list[dict] = []
    ok = 0
    fail = 0

    # batch getById: 18 battle = 1 request (rate limit menghitung batch sbg 1)
    for i in range(0, len(battle_ids), 50):
        chunk = battle_ids[i:i + 50]
        try:
            results = trpc_batch([("battle.getById", {"battleId": bid}) for bid in chunk], api_key)
        except Exception as e:
            fail += len(chunk)
            log(f"fail batch={i // 50 + 1} err={e}")
            continue
        for bid, detail in zip(chunk, results):
            if not isinstance(detail, dict) or not detail:
                fail += 1
                continue
            detail_rows.extend(extract_round_rows(detail, snapshot_at))
            ok += 1

    # round aktif: damage asli dari battle_live_round sudah dibaca di atas.
    try:
        hit_by_key: dict[tuple[str, int, str], int] = {}
        for row in detail_rows:
            hit_by_key[(str(row["battle_id"]), int(row["round_id"]), str(row["side"]))] = to_int(row.get("hit_count"), 0)
        for bid, lr in live_by_battle.items():
            rn = to_int(lr.get("round_number"), 0)
            for side in ("attacker", "defender"):
                detail_rows.append({
                    "battle_id": bid,
                    "round_id": rn,
                    "side": side,
                    "damage_total": to_num(lr.get(f"{side}_damages")),
                    "hit_count": hit_by_key.get((bid, rn, side), 0),
                    "snapshot_at": str(lr.get("fetched_at") or snapshot_at),
                })
    except Exception as e:
        log(f"warn: gagal gabung battle_live_round: {e}")

    # Satu baris per PK (battle_id, round_id, side). Baris live mengganti
    # baris dari getById supaya upsert tidak menerima duplicate key.
    deduped: dict[tuple[str, int, str], dict] = {}
    for row in detail_rows:
        try:
            key = (str(row["battle_id"]), int(row["round_id"]), str(row["side"]))
        except (KeyError, TypeError, ValueError):
            continue
        deduped[key] = row
    detail_rows = list(deduped.values())

    chunk_size = 100
    for i in range(0, len(detail_rows), chunk_size):
        sb_post_rows(sb_base, sb_key, "battle_round_damage", detail_rows[i:i + chunk_size], "resolution=merge-duplicates,return=minimal")

    # agregat damage per battle dari ammo_hits lokal (source of truth, no extra API)
    by_battle: dict[str, float] = {}
    try:
        offset = 0
        while True:
            rows = sb_request(sb_base, sb_key, "GET", f"ammo_hits?select=battle_id,damages&limit=1000&offset={offset}")
            if not isinstance(rows, list) or not rows:
                break
            for r in rows:
                if not isinstance(r, dict):
                    continue
                bid = str(r.get("battle_id") or "").strip()
                if not bid:
                    continue
                by_battle[bid] = by_battle.get(bid, 0.0) + to_num(r.get("damages"))
            if len(rows) < 1000:
                break
            offset += 1000
    except Exception as e:
        log(f"warn: gagal agregasi dari ammo_hits: {e}")

    agg_rows = [
        {"date_utc": date_utc, "battle_id": bid, "total_damage": total}
        for bid, total in by_battle.items()
    ]
    for i in range(0, len(agg_rows), chunk_size):
        sb_post_rows(sb_base, sb_key, "battle_daily_stats", agg_rows[i:i + chunk_size], "resolution=merge-duplicates,return=minimal")

    # Top Damage Today: tulis ranking per user/country/MU ke tabel yang dibaca
    # /api/tracker/top-damage. Gagal ranking tidak boleh menggagalkan round damage.
    rank_battles = 0
    rank_rows = 0
    try:
        # 1) ranking per-user/country/mu dari api2 -> battle_damage + agg
        rank_battles, rank_rows = fetch_damage_rankings(
            battle_ids, live_by_battle, date_utc, snapshot_at,
            sb_base, sb_key, api_key,
        )
        log(f"ranking: {rank_battles} battle, {rank_rows} baris (user+agg)")
        # 2) agg grup dari baris user DB hari ini: pagination ranking bisa berhenti.
        user_rows_all = sb_request(
            sb_base, sb_key, "GET",
            f"battle_damage?battle_date=eq.{date_utc}"
            "&select=battle_id,user_id,side,damage&limit=100000",
        )
        if not isinstance(user_rows_all, list):
            user_rows_all = []
        user_rows_all = [r for r in user_rows_all if isinstance(r, dict)]
        log(f"battle_damage hari ini: {len(user_rows_all)} baris")
        if len(user_rows_all) < 500:
            log("warn: baris battle_damage hari ini sedikit — cek ingest round damage dulu")
        group_by_user = resolve_user_groups(sb_base, sb_key, user_rows_all)
        agg_rows_from_users = build_agg_from_users(
            {
                (str(r.get("battle_id")), str(r.get("user_id")), str(r.get("side"))): {
                    "damage": float(r.get("damage") or 0),
                }
                for r in user_rows_all
            },
            group_by_user,
            date_utc,
            snapshot_at,
        )
        if agg_rows_from_users:
            agg_batch = list(agg_rows_from_users.values())
            for i in range(0, len(agg_batch), 100):
                sb_post_rows(
                    sb_base, sb_key, "battle_damage_agg", agg_batch[i:i + 100],
                    "resolution=merge-duplicates,return=minimal",
                )
            log(f"agg from users: {len(agg_batch)} baris ({len(group_by_user)} user punya country/mu)")
    except Exception as e:
        log(f"warn: gagal ranking top damage: {e}")
        # Fallback: baca battle_round_damage (sudah ditulis di line 635) untuk agg
        try:
            round_rows = sb_request(
                sb_base, sb_key, "GET",
                "battle_round_damage?select=battle_id,side,damage_total&limit=100000",
            )
            if isinstance(round_rows, list) and round_rows:
                log(f"fallback: baca {len(round_rows)} round damage untuk agg")
                # cari group (country/mu) per battle dari battles_meta
                meta_rows = sb_request(
                    sb_base, sb_key, "GET",
                    "battles_meta?select=battle_id,attacker_country,defender_country,attacker_mu,defender_mu&limit=200000",
                ) or []
                meta_map = {str(r.get("battle_id")): r for r in meta_rows if isinstance(r, dict) and r.get("battle_id")}
                
                agg_map = {}
                for rd in round_rows:
                    if not isinstance(rd, dict):
                        continue
                    bid = str(rd.get("battle_id") or "")
                    side = str(rd.get("side") or "")
                    dmg = float(rd.get("damage_total") or 0)
                    if not bid or not side or dmg == 0:
                        continue
                    meta = meta_map.get(bid) or {}
                    for gtype, gid in [("country", meta.get("attacker_country" if side == "attacker" else "defender_country")), 
                                       ("mu", meta.get("attacker_mu" if side == "attacker" else "defender_mu"))]:
                        if not gid:
                            continue
                        key = (bid, gtype, str(gid), side)
                        if key not in agg_map:
                            agg_map[key] = {"battle_id": bid, "group_type": gtype, "group_id": str(gid), "side": side, "damage": 0.0, "battle_date": date_utc, "captured_at": snapshot_at}
                        agg_map[key]["damage"] = agg_map[key].get("damage", 0) + dmg
                
                if agg_map:
                    agg_batch = list(agg_map.values())
                    for i in range(0, len(agg_batch), 100):
                        sb_post_rows(sb_base, sb_key, "battle_damage_agg", agg_batch[i:i + 100], "resolution=merge-duplicates,return=minimal")
                    log(f"agg fallback: {len(agg_batch)} baris dari round damage")
        except Exception as e2:
            log(f"warn: fallback agg juga gagal: {e2}")

    log(
        f"ok battles={ok} fail={fail} round_rows={len(detail_rows)} "
        f"agg={len(agg_rows)} rank_battles={rank_battles} rank_rows={rank_rows}"
    )
    return 0 if fail == 0 else 1

if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as err:
        log(f"error: {err}")
        raise SystemExit(1)
