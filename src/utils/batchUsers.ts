// src/utils/batchUsers.ts
// Resolve username+avatar BANYAK user sekaligus via api2 tRPC batch langsung
// (1 request / 50 user, CORS *, tanpa key) — bukan N request satu-satu.
// Hasil di-cache 7 hari di localStorage (maks 3000 entri).

export interface BatchUserInfo {
  username: string;
  avatarUrl: string;
  country: string;
}

const LS_KEY = 'warera_user_cache';
const TTL_MS = 7 * 86400000;
const MAX_ENTRIES = 3000;

function readLS(): Record<string, { username: string; avatarUrl: string; country: string; ts: number }> {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

function writeLS(patch: Record<string, BatchUserInfo>): void {
  try {
    const cur = readLS();
    const now = Date.now();
    for (const [k, v] of Object.entries(patch)) cur[k] = { ...v, ts: now };
    const keys = Object.keys(cur);
    if (keys.length > MAX_ENTRIES) {
      const sorted = keys.sort((a, b) => (cur[a].ts || 0) - (cur[b].ts || 0));
      for (const k of sorted.slice(0, keys.length - MAX_ENTRIES)) delete cur[k];
    }
    localStorage.setItem(LS_KEY, JSON.stringify(cur));
  } catch { /* ignore */ }
}

const CHUNK_SIZE = 25;
const GAP_MS = 600;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function retryDelayMs(res: Response | null, attempt: number): number {
  try {
    const ra = res?.headers.get('retry-after');
    if (ra) {
      const s = Number(ra);
      if (Number.isFinite(s) && s > 0) return Math.min(s * 1000, 30000);
    }
    const reset = res?.headers.get('ratelimit-reset');
    if (reset) {
      const s = Number(reset);
      if (Number.isFinite(s) && s > 0) return Math.min(s * 1000, 30000);
    }
  } catch { /* abaikan */ }
  return Math.min(2000 * 2 ** attempt, 15000);
}

async function batchFetch(ids: string[]): Promise<Record<string, BatchUserInfo>> {
  const out: Record<string, BatchUserInfo> = {};
  if (ids.length === 0) return out;
  const procs = ids.map(() => 'user.getUserById').join(',');
  const body: Record<string, unknown> = {};
  ids.forEach((id, i) => {
    body[String(i)] = { userId: id };
  });
  // api2 dulu, api4 cadangan (host game client langsung).
  const bases = ['https://api2.warera.io', 'https://api4.warera.io'];
  for (let attempt = 0; attempt < 3; attempt++) {
    for (const base of bases) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15000);
      let res: Response | null = null;
      try {
        res = await fetch(`${base}/trpc/${procs}?batch=1`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: ctrl.signal,
        });
      } catch {
        res = null;
      } finally {
        clearTimeout(timer);
      }
      if (!res) continue;
      if (res.status === 429) {
        await sleep(retryDelayMs(res, attempt));
        continue;
      }
      if (!res.ok) continue;
      try {
        const j: any = await res.json();
        if (!Array.isArray(j)) continue;
        j.forEach((entry: any, i: number) => {
          const u = entry?.result?.data;
          if (u && u.username) {
            out[ids[i]] = {
              username: String(u.username),
              avatarUrl: String(u.avatarUrl || ''),
              country: String(u.country || ''),
            };
          }
        });
        return out;
      } catch {
        // respons rusak — coba base berikut
      }
    }
    await sleep(retryDelayMs(null, attempt));
  }
  return out;
}

// Resolve banyak user: cache LS dulu, sisanya batch SEQUENTIAL (bukan paralel
// sekaligus — itu yang bikin 429 + freeze). Gagal tidak di-cache (bisa retry).
// Cooldown 5 menit untuk id yang gagal agar effect tidak refetch tanpa henti.
const failCooldown = new Map<string, number>();
const FAIL_COOLDOWN_MS = 5 * 60 * 1000;
let lastBatchAt = 0;
let inflight: Promise<Record<string, BatchUserInfo>> | null = null;

function isTruncatedName(name: string, id: string): boolean {
  return !name || name === id.slice(0, 8);
}

export async function resolveUserNames(
  ids: string[],
  onBatch?: (batch: Record<string, BatchUserInfo>) => void,
): Promise<Record<string, BatchUserInfo>> {
  const uniq = [...new Set((ids || []).filter(Boolean))];
  if (uniq.length === 0) return {};
  if (inflight) {
    try {
      await inflight;
    } catch { /* lanjut */ }
  }
  const p = (async (): Promise<Record<string, BatchUserInfo>> => {
    const ls = readLS();
    const now = Date.now();
    const merged: Record<string, BatchUserInfo> = {};
    const toFetch = uniq.filter((id) => {
      const c = ls[id];
      // Entri cache basi / truncated-ID tidak dipakai (sembuhkan cache keracunan).
      if (c && now - (c.ts || 0) < TTL_MS && c.username && !isTruncatedName(c.username, id)) {
        merged[id] = { username: c.username, avatarUrl: c.avatarUrl || '', country: (c as any).country || '' };
        return false;
      }
      const f = failCooldown.get(id) || 0;
      if (now - f < FAIL_COOLDOWN_MS) return false;
      return true;
    });
    if (onBatch && Object.keys(merged).length > 0) onBatch({ ...merged });
    for (let i = 0; i < toFetch.length; i += CHUNK_SIZE) {
      const chunk = toFetch.slice(i, i + CHUNK_SIZE);
      // Jeda antar chunk (hormati rate limit).
      const wait = GAP_MS - (Date.now() - lastBatchAt);
      if (wait > 0) await sleep(wait);
      lastBatchAt = Date.now();
      try {
        const part = await batchFetch(chunk);
        Object.assign(merged, part);
        writeLS(part);
        if (onBatch && Object.keys(part).length > 0) onBatch({ ...part });
        for (const id of chunk) {
          if (!part[id]) failCooldown.set(id, Date.now());
          else failCooldown.delete(id);
        }
      } catch {
        for (const id of chunk) failCooldown.set(id, Date.now());
      }
    }
    // Fallback ID slice HANYA buat tampilan (tidak ditulis ke cache).
    for (const id of uniq) {
      if (!merged[id]) merged[id] = { username: id.slice(0, 8), avatarUrl: '', country: '' };
    }
    return merged;
  })();
  inflight = p.finally(() => {
    if (inflight === p) inflight = null;
  });
  return inflight;
}
