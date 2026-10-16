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

async function batchFetch(ids: string[]): Promise<Record<string, BatchUserInfo>> {
  const out: Record<string, BatchUserInfo> = {};
  if (ids.length === 0) return out;
  const procs = ids.map(() => 'user.getUserById').join(',');
  const body: Record<string, unknown> = {};
  ids.forEach((id, i) => {
    body[String(i)] = { userId: id };
  });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    // api2 dulu, api4 cadangan (host game client langsung).
    for (const base of ['https://api2.warera.io', 'https://api4.warera.io']) {
      try {
        const r = await fetch(`${base}/trpc/${procs}?batch=1`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: ctrl.signal,
        });
        if (!r.ok) continue;
        const j: any = await r.json();
        if (!Array.isArray(j)) continue;
        j.forEach((entry: any, i: number) => {
          const u = entry?.result?.data;
          if (u) {
            out[ids[i]] = {
              username: String(u.username || ids[i].slice(0, 8)),
              avatarUrl: String(u.avatarUrl || ''),
              country: String(u.country || ''),
            };
          }
        });
        break;
      } catch {
        // coba base berikut
      }
    }
    // Fallback ID untuk yang tidak ketemu.
    for (const id of ids) {
      if (!out[id]) out[id] = { username: id.slice(0, 8), avatarUrl: '', country: '' };
    }
  } finally {
    clearTimeout(timer);
  }
  return out;
}

function fallback(ids: string[]): Record<string, BatchUserInfo> {
  const out: Record<string, BatchUserInfo> = {};
  for (const id of ids) out[id] = { username: id.slice(0, 8), avatarUrl: '', country: '' };
  return out;
}

// Resolve banyak user: cache LS dulu, sisanya batch 50 (progressive via onBatch).
export async function resolveUserNames(
  ids: string[],
  onBatch?: (batch: Record<string, BatchUserInfo>) => void,
): Promise<Record<string, BatchUserInfo>> {
  const uniq = [...new Set((ids || []).filter(Boolean))];
  if (uniq.length === 0) return {};
  const ls = readLS();
  const now = Date.now();
  const merged: Record<string, BatchUserInfo> = {};
  const toFetch = uniq.filter((id) => {
    const c = ls[id];
    if (c && now - (c.ts || 0) < TTL_MS && c.username) {
      merged[id] = { username: c.username, avatarUrl: c.avatarUrl || '', country: (c as any).country || '' };
      return false;
    }
    return true;
  });
  if (onBatch && Object.keys(merged).length > 0) onBatch({ ...merged });
  for (let i = 0; i < toFetch.length; i += 200) {
    const group = toFetch.slice(i, i + 200);
    const chunks: string[][] = [];
    for (let k = 0; k < group.length; k += 50) chunks.push(group.slice(k, k + 50));
    try {
      const settled = await Promise.all(
        chunks.map((ch) => batchFetch(ch).catch(() => fallback(ch))),
      );
      const batch: Record<string, BatchUserInfo> = {};
      for (const part of settled) Object.assign(batch, part);
      Object.assign(merged, batch);
      writeLS(batch);
      if (onBatch) onBatch({ ...batch });
    } catch { /* lanjut grup berikut */ }
  }
  return merged;
}
