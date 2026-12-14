#!/usr/bin/env bash
# doctor.sh — read-only health and repo/runtime drift check.
#
# Usage:
#   bash scripts/doctor.sh
#   bash scripts/doctor.sh --repo /home/zxz/era-repo --runtime /opt/era
#   ERA_REPO=/path ERA_RUNTIME=/path bash scripts/doctor.sh
#
# Exit codes: 0 = clean, 1 = drift or a required service is down.
# Safe to run without sudo. It never writes or restarts anything.
set -uo pipefail

usage() {
  sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'
}

REPO_ARG=""
RUNTIME_ARG=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo)    REPO_ARG="${2:-}"; shift 2 ;;
    --runtime) RUNTIME_ARG="${2:-}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "unknown argument: $1" >&2; usage >&2; exit 2 ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CANDIDATE="$(cd "$SCRIPT_DIR/.." && pwd)"

if [[ -n "$REPO_ARG" ]]; then
  REPO="$REPO_ARG"
elif [[ -f "$CANDIDATE/server.ts" && -d "$CANDIDATE/src" ]]; then
  REPO="$CANDIDATE"
elif [[ -d /home/zxz/era-repo ]]; then
  REPO=/home/zxz/era-repo
else
  REPO="$CANDIDATE"
fi

RUNTIME="${RUNTIME_ARG:-${ERA_RUNTIME:-/opt/era}}"
[[ -n "${ERA_REPO:-}" && -z "$REPO_ARG" ]] && REPO="$ERA_REPO"

if [[ -t 1 ]]; then
  C_OK=$'\033[32m'; C_WARN=$'\033[33m'; C_BAD=$'\033[31m'
  C_DIM=$'\033[2m'; C_OFF=$'\033[0m'
else
  C_OK=""; C_WARN=""; C_BAD=""; C_DIM=""; C_OFF=""
fi

problems=0
warnings=0

section() { printf '\n%s== %s ==%s\n' "$C_DIM" "$1" "$C_OFF"; }
ok()      { printf '%s[OK]%s   %s\n'   "$C_OK"   "$C_OFF" "$*"; }
warn()    { printf '%s[WARN]%s %s\n'   "$C_WARN" "$C_OFF" "$*"; warnings=$((warnings + 1)); }
fail()    { printf '%s[FAIL]%s %s\n'   "$C_BAD"  "$C_OFF" "$*"; problems=$((problems + 1)); }
info()    { printf '       %s\n' "$*"; }

mtime_of() { stat -c %Y "$1" 2>/dev/null || echo 0; }
fmt_time() { date -u -d "@$1" '+%Y-%m-%d %H:%M:%SZ' 2>/dev/null || echo "?"; }

ON_VPS=0
if [[ -d "$RUNTIME" ]] && command -v systemctl >/dev/null 2>&1 \
   && systemctl cat era-web.service >/dev/null 2>&1; then
  ON_VPS=1
fi

section "Environment"
info "doctor:   $0"
info "repo:     $REPO"
info "runtime:  $RUNTIME"
info "host:     $(hostname 2>/dev/null || echo unknown)  ($(uname -srm 2>/dev/null || echo unknown))"
info "mode:     $([[ $ON_VPS -eq 1 ]] && echo 'VPS / production runtime detected' || echo 'no production runtime detected')"

if [[ "$REPO" == "$RUNTIME" ]]; then
  warn "repo and runtime point at the same directory; drift check will be empty"
fi

if [[ -d "$REPO/.git" ]]; then
  branch=$(git -C "$REPO" rev-parse --abbrev-ref HEAD 2>/dev/null || echo '?')
  head=$(git -C "$REPO" rev-parse --short HEAD 2>/dev/null || echo '?')
  dirty=$(git -C "$REPO" status --porcelain 2>/dev/null | wc -l | tr -d ' ')
  info "git:      $branch @ $head ($dirty changed files)"
else
  warn "git: $REPO is not a git checkout"
fi

if command -v node >/dev/null 2>&1; then
  node_v=$(node -v 2>/dev/null)
  node_major=${node_v#v}; node_major=${node_major%%.*}
  if [[ "$node_major" =~ ^[0-9]+$ ]] && (( node_major < 26 )); then
    warn "node: $node_v (package.json requires >=26)"
  else
    ok "node: $node_v"
  fi
else
  fail "node: not found"
fi
if command -v npm >/dev/null 2>&1; then
  info "npm:      $(npm -v 2>/dev/null)"
else
  warn "npm: not found"
fi

section "Services"
if [[ $ON_VPS -eq 1 ]]; then
  for unit in era-web postgrest-era postgresql nginx; do
    state=$(systemctl is-active "$unit" 2>/dev/null || true)
    if [[ "$state" == "active" ]]; then
      ok "$unit: active"
    elif systemctl cat "$unit" >/dev/null 2>&1; then
      fail "$unit: ${state:-unknown}"
    else
      warn "$unit: not installed"
    fi
  done
  if systemctl is-failed --quiet era-web 2>/dev/null; then
    info "recent era-web log:"
    journalctl -u era-web -n 5 --no-pager 2>/dev/null | sed 's/^/       /'
  fi
else
  info "skipped (no era-web systemd unit on this host)"
fi

section "Health"
if command -v curl >/dev/null 2>&1; then
  body=$(curl -fsS --max-time 3 http://127.0.0.1:3000/api/health 2>/dev/null)
  rc=$?
  if [[ $rc -eq 0 && -n "$body" ]]; then
    ok "http://127.0.0.1:3000/api/health"
    info "${body:0:160}"
  elif [[ $ON_VPS -eq 1 ]]; then
    fail "http://127.0.0.1:3000/api/health unreachable"
  else
    warn "http://127.0.0.1:3000/api/health unreachable (local server not running?)"
  fi
else
  warn "curl not installed; health check skipped"
fi

section "Ports"
if command -v ss >/dev/null 2>&1; then
  ports=$(ss -ltn 2>/dev/null | awk 'NR>1 {print $4}' | grep -E ':(3000|3001|3002|5432)$' | sort -u || true)
  if [[ -n "$ports" ]]; then
    while IFS= read -r p; do info "listening: $p"; done <<< "$ports"
  else
    info "none of 3000/3001/3002/5432 is listening"
  fi
else
  info "ss not available; port check skipped"
fi

# ── drift helpers ────────────────────────────────────────────────────────────

drift_total=0
drift_same=0
drift_diff=0
drift_only=0

compare_tree() {
  local label="$1" rel="$2" filter="${3:-*}"
  local a="$REPO/$rel" b="$RUNTIME/$rel"
  local total=0 same=0 diff=0 only=0
  local name fa fb

  printf '  %s:\n' "$label"
  if [[ ! -d "$a" && ! -d "$b" ]]; then
    info "not present on either side"
    return
  fi

  local -a names=()
  if [[ "$filter" == "scripts" ]]; then
    while IFS= read -r name; do names+=("$name"); done < <(
      { [[ -d "$a" ]] && find "$a" -maxdepth 1 -type f \( -name '*.sh' -o -name '*.mjs' \) -printf '%f\n'
        [[ -d "$b" ]] && find "$b" -maxdepth 1 -type f \( -name '*.sh' -o -name '*.mjs' \) -printf '%f\n'
      } | sort -u
    )
  else
    while IFS= read -r name; do names+=("$name"); done < <(
      { [[ -d "$a" ]] && find "$a" -maxdepth 1 -type f -printf '%f\n'
        [[ -d "$b" ]] && find "$b" -maxdepth 1 -type f -printf '%f\n'
      } | sort -u
    )
  fi

  for name in "${names[@]}"; do
    fa="$a/$name"; fb="$b/$name"
    total=$((total + 1))
    if [[ -f "$fa" && -f "$fb" ]]; then
      if cmp -s "$fa" "$fb"; then
        same=$((same + 1))
      else
        diff=$((diff + 1))
        printf '%s[DIFF]%s      %s/%s\n' "$C_WARN" "$C_OFF" "$rel" "$name"
      fi
    elif [[ -f "$fa" ]]; then
      only=$((only + 1))
      printf '%s[ONLY-REPO]%s %s/%s\n' "$C_WARN" "$C_OFF" "$rel" "$name"
    else
      only=$((only + 1))
      printf '%s[ONLY-VPS]%s  %s/%s\n' "$C_WARN" "$C_OFF" "$rel" "$name"
    fi
  done

  info "summary: $total files, $same identical, $diff different, $only one-sided"
  drift_total=$((drift_total + total))
  drift_same=$((drift_same + same))
  drift_diff=$((drift_diff + diff))
  drift_only=$((drift_only + only))
}

section "Repo vs runtime copies"
if [[ -d "$RUNTIME" && "$REPO" != "$RUNTIME" ]]; then
  compare_tree "cron runners" "scripts/cron"
  compare_tree "systemd unit sources" "deploy/systemd"
  compare_tree "top-level scripts (.sh/.mjs)" "scripts" "scripts"
  compare_tree "migration SQL" "migration"
else
  info "skipped (runtime not found or same as repo)"
fi

section "Installed systemd units vs runtime source"
if [[ $ON_VPS -eq 1 && -d "$RUNTIME/deploy/systemd" ]]; then
  unit_src="$RUNTIME/deploy/systemd"
  unit_total=0; unit_missing=0; unit_diff=0
  for f in "$unit_src"/era-*.service "$unit_src"/era-*.timer; do
    [[ -f "$f" ]] || continue
    name=$(basename "$f")
    inst="/etc/systemd/system/$name"
    unit_total=$((unit_total + 1))
    if [[ ! -f "$inst" ]]; then
      unit_missing=$((unit_missing + 1))
      printf '%s[NOT-INSTALLED]%s %s\n' "$C_WARN" "$C_OFF" "$name"
    elif ! cmp -s "$f" "$inst"; then
      unit_diff=$((unit_diff + 1))
      printf '%s[DIFF]%s          %s (installed copy differs)\n' "$C_WARN" "$C_OFF" "$name"
    fi
  done
  if (( unit_missing == 0 && unit_diff == 0 )); then
    ok "$unit_total runtime units are installed and identical"
  else
    warn "$unit_missing not installed, $unit_diff differ (rerun install-timers.sh after syncing)"
    problems=$((problems + unit_missing + unit_diff))
  fi

  timer_count=$(systemctl list-timers 'era-*' --all --no-pager 2>/dev/null | grep -c 'era-.*\.timer' || true)
  info "active era-* timers: ${timer_count:-0}"
else
  info "skipped (not a VPS runtime)"
fi

section "Build artifacts"
if [[ -f "$REPO/server.ts" && -f "$RUNTIME/dist/server.cjs" ]]; then
  ts_m=$(mtime_of "$REPO/server.ts")
  cjs_m=$(mtime_of "$RUNTIME/dist/server.cjs")
  info "server.ts:        $(fmt_time "$ts_m")  (repo)"
  info "dist/server.cjs:  $(fmt_time "$cjs_m")  (runtime)"
  if (( ts_m > cjs_m )); then
    warn "server.ts is newer than the deployed bundle; run scripts/deploy-server.sh"
    problems=$((problems + 1))
  else
    ok "server bundle is at least as new as server.ts"
  fi
else
  info "server.ts or runtime bundle missing; skipped"
fi

# Compare the bundle each side actually serves (from index.html), not every
# leftover index-*.js in assets/. Old hashed files are kept for cache safety.
if [[ -f "$REPO/dist/index.html" && -f "$RUNTIME/dist/index.html" ]]; then
  repo_js=$(grep -o 'assets/index-[A-Za-z0-9_-]*\.js' "$REPO/dist/index.html" | head -1 | sed 's#assets/##')
  rt_js=$(grep -o 'assets/index-[A-Za-z0-9_-]*\.js' "$RUNTIME/dist/index.html" | head -1 | sed 's#assets/##')
  info "frontend (repo):    ${repo_js:-none}"
  info "frontend (runtime): ${rt_js:-none}"
  if [[ -n "$repo_js" && -n "$rt_js" && "$repo_js" != "$rt_js" ]]; then
    warn "deployed frontend differs from the repo build (copy dist assets to /opt/era/dist)"
    problems=$((problems + 1))
  elif [[ -n "$rt_js" && ! -f "$RUNTIME/dist/assets/$rt_js" ]]; then
    warn "runtime index.html references $rt_js but the file is missing in dist/assets"
    problems=$((problems + 1))
  elif [[ -n "$repo_js" ]]; then
    ok "frontend asset names match"
  fi
else
  info "frontend dist missing on one side; skipped"
fi

section "Config & secrets"
if [[ -d "$RUNTIME" ]]; then
  if [[ -f "$RUNTIME/.env" ]]; then
    perms=$(stat -c '%a' "$RUNTIME/.env" 2>/dev/null || echo '?')
    if [[ "$perms" == "600" || "$perms" == "400" ]]; then
      ok "runtime .env present (mode $perms)"
    else
      warn "runtime .env mode is $perms (expected 600)"
    fi
    if grep -qE '^NODE_ENV=production[[:space:]]*$' "$RUNTIME/.env" 2>/dev/null; then
      ok "NODE_ENV=production in runtime .env"
    else
      warn "NODE_ENV=production not found in runtime .env"
    fi
    if grep -qE '^SUPABASE_(URL|CORE_URL)=' "$RUNTIME/.env" 2>/dev/null; then
      ok "PostgREST URL configured in runtime .env"
    else
      warn "no SUPABASE_URL/SUPABASE_CORE_URL in runtime .env"
    fi
  else
    warn "runtime .env not found at $RUNTIME/.env"
  fi

  for f in .postgrest-service-key .ingest-token; do
    if [[ -f "$RUNTIME/$f" ]]; then
      info "$f present (mode $(stat -c '%a' "$RUNTIME/$f" 2>/dev/null || echo '?'))"
    else
      info "$f not present"
    fi
  done
else
  info "skipped (runtime directory not found)"
fi

if [[ $ON_VPS -eq 1 ]]; then
  if [[ -f /etc/postgrest/era.conf ]]; then ok "/etc/postgrest/era.conf present"; else warn "/etc/postgrest/era.conf missing"; fi
  for site in era era-internal; do
    if [[ -f "/etc/nginx/sites-available/$site" ]]; then ok "nginx site '$site' present"; else warn "nginx site '$site' missing"; fi
  done
else
  info "postgrest/nginx config check skipped (not a VPS runtime)"
fi

section "Result"
info "drift: $drift_total compared, $drift_same identical, $drift_diff different, $drift_only one-sided"
if (( problems == 0 )); then
  printf '%s[OK]%s no blocking problems (%s warnings)\n' "$C_OK" "$C_OFF" "$warnings"
  exit 0
fi
printf '%s[FAIL]%s %s blocking problem(s), %s warning(s)\n' "$C_BAD" "$C_OFF" "$problems" "$warnings"
info "See docs/DEPLOY-VPS.md and docs/LOCAL-VS-VPS.md."
exit 1
