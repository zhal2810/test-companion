#!/usr/bin/env python3
"""Alert ingest: error ingest_runs / stale raw & dim.

Dijalankan oleh era-ingest-monitor.timer (15 menit). Read-only terhadap DB;
cuma menulis state file untuk dedupe alert dan POST ke webhook Discord bila ada
masalah. Webhook diambil dari ENV DISCORD_ALERT_WEBHOOK_URL (fallback
DISCORD_SIGNAL_WEBHOOK_URL); tidak ada secret di repo.
"""
from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
STATE_DEFAULT = "/opt/era/state/ingest-monitor-state.json"
WINDOW_MIN = 30
ALERT_REPEAT_H = 6
# Hanya tabel yang memang diharapkan segar; tabel lain (dim_ranking,
# dim_battle_hit, dim_tournament_team) sengaja mengikuti jadwal lain.
DIM_TTL = {
    "dim_live_battle": 3600,
    "dim_company_estimate": 21600,
    "dim_market_order": 21600,
}
STALE_FACTOR = 3  # toleransi: alert kalau fetched_at > 3x TTL
# Tournament sengaja tidak dikejar (tournamentTeam tetap disabled).
SKIP_PROC_PREFIXES = ("tournament.",)


def log(msg: str) -> None:
    ts = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    print(f"{ts} ingest-monitor: {msg}", flush=True)


def load_env(path: Path) -> dict[str, str]:
    env: dict[str, str] = {}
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


def sb_get(base: str, key: str, path: str) -> object:
    url = f"{base}/{path}"
    req = urllib.request.Request(
        url,
        headers={"apikey": key, "Authorization": f"Bearer {key}", "Accept": "application/json"},
        method="GET",
    )
    with urllib.request.urlopen(req, timeout=20) as res:
        raw = res.read().decode("utf-8").strip()
    return json.loads(raw) if raw else []


def parse_ts(value: object) -> datetime | None:
    if not isinstance(value, str) or not value:
        return None
    try:
        # Python 3.10 fromisoformat hanya terima fraksi 3/6 digit; API sering kirim .71
        norm = re.sub(r"\.(\d{1,5})(?=[+-]|$)", lambda m: "." + m.group(1).ljust(6, "0"), value.replace("Z", "+00:00"))
        dt = datetime.fromisoformat(norm)
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def latest_ts(base: str, key: str, path: str, column: str) -> datetime | None:
    rows = sb_get(base, key, path) or []
    return parse_ts(rows[0].get(column)) if isinstance(rows, list) and rows and isinstance(rows[0], dict) else None


def read_state(path: Path) -> dict:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, json.JSONDecodeError):
        return {}


def write_state(path: Path, state: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(state), encoding="utf-8")
    tmp.replace(path)


def send_discord(webhook: str, text: str) -> bool:
    body = json.dumps({"content": text[:1900]}).encode("utf-8")
    req = urllib.request.Request(
        webhook, data=body, headers={"Content-Type": "application/json"}, method="POST"
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as res:
            return 200 <= res.status < 300
    except (urllib.error.URLError, OSError) as err:
        log(f"webhook gagal: {err}")
        return False


def main() -> int:
    file_env = load_env(Path("/opt/era/.env")) if Path("/opt/era/.env").exists() else load_env(REPO_ROOT / ".env")
    base = env_get(file_env, "SUPABASE_CORE_URL", "SUPABASE_URL", "SUPABASE_BIGDATA_URL").rstrip("/")
    if base and not base.endswith("/rest/v1"):
        base += "/rest/v1"
    key = env_get(file_env, "SUPABASE_CORE_SERVICE_KEY", "SUPABASE_SERVICE_KEY", "SUPABASE_BIGDATA_SERVICE_KEY")
    if not base or not key:
        log("skip: DB credentials belum diset")
        return 0

    now = datetime.now(timezone.utc)
    cutoff = (now - timedelta(minutes=WINDOW_MIN)).isoformat().replace("+00:00", "Z")
    issues: list[str] = []

    try:
        errors = sb_get(base, key, f"ingest_runs?select=worker,procedure,error,started_at&ok=eq.false&started_at=gte.{cutoff}&order=started_at.desc&limit=20") or []
        if errors:
            first = errors[0]
            issues.append(
                f"ingest_runs error {len(errors)} dalam {WINDOW_MIN}m "
                f"(terakhir {first.get('worker')}/{first.get('procedure')}: {str(first.get('error'))[:120]})"
            )
    except Exception as err:
        issues.append(f"gagal baca ingest_runs: {err}")

    try:
        catalog = sb_get(base, key, "ingest_endpoint_catalog?select=procedure,mode,ttl_sec&enabled=eq.true&limit=1000") or []
        for row in catalog:
            if row.get("mode") not in ("static", "paginated"):
                continue  # mode latest butuh ID_PLAN, sering sengaja tidak jalan
            proc = str(row.get("procedure") or "")
            ttl = int(row.get("ttl_sec") or 0)
            if not proc or ttl <= 0 or proc.startswith(SKIP_PROC_PREFIXES):
                continue
            last = latest_ts(base, key, f"ingest_raw_latest?select=fetched_at&procedure=eq.{urllib.parse.quote(proc)}&order=fetched_at.desc&limit=1", "fetched_at")
            if last is None:
                issues.append(f"{proc}: tidak pernah fetch")
            elif (now - last).total_seconds() > ttl * STALE_FACTOR:
                issues.append(f"{proc}: stale {(now - last).total_seconds() / 3600:.1f}j (ttl {ttl}s)")
    except Exception as err:
        issues.append(f"gagal cek stale raw: {err}")

    dim_report: dict[str, str | None] = {}
    for table, ttl in DIM_TTL.items():
        try:
            last = latest_ts(base, key, f"{table}?select=updated_at&order=updated_at.desc&limit=1", "updated_at")
            dim_report[table] = last.isoformat() if last else None
            if last is None:
                issues.append(f"{table}: tidak ada baris")
            elif (now - last).total_seconds() > ttl * STALE_FACTOR:
                issues.append(f"{table}: stale {(now - last).total_seconds() / 3600:.1f}j (ttl {ttl}s)")
        except Exception as err:
            issues.append(f"gagal cek {table}: {err}")

    state_path = Path(env_get(file_env, "INGEST_MONITOR_STATE", default=STATE_DEFAULT))
    state = read_state(state_path)
    signature = "\n".join(sorted(issues))
    last_sig = str(state.get("signature") or "")
    last_at = parse_ts(state.get("alerted_at"))
    changed = signature != last_sig
    cooled = last_at is None or (now - last_at).total_seconds() >= ALERT_REPEAT_H * 3600
    alerted = False

    if issues and (changed or cooled):
        webhook = env_get(file_env, "DISCORD_ALERT_WEBHOOK_URL")
        text = "⚠️ Ingest alert\n" + "\n".join(f"• {x}" for x in issues[:15])
        if webhook:
            alerted = send_discord(webhook, text)
        else:
            log("DISCORD_ALERT_WEBHOOK_URL belum diset; alert hanya di journal")
        log(text.replace("\n", " | "))
        state = {"signature": signature, "alerted_at": now.isoformat(), "sent": alerted}
        write_state(state_path, state)
    elif not issues and last_sig:
        write_state(state_path, {"signature": "", "alerted_at": state.get("alerted_at"), "sent": False})
        log("pulih: tidak ada issue")

    print(json.dumps({
        "ok": not issues,
        "errors": len(errors) if isinstance(errors, list) else 0,
        "issues": issues,
        "dim_freshness": dim_report,
        "alerted": alerted,
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as err:
        log(f"error: {err}")
        raise SystemExit(1)
