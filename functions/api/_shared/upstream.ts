// functions/api/_shared/upstream.ts
// Single chokepoint for WarEra api2: cache in DB, egress only when allowed.
import { dbDelete, dbInsert, dbSelect, dbUpsert } from './db.js';
import crypto from 'node:crypto';

export interface UpstreamOptions {
  /** Worker/ingest internal: allowed to hit api2 if enabled */
  egress?: boolean;
  /** TTL seconds for cache (default 120) */
  ttlSec?: number;
  /** Timeout for api2 fetch */
  timeoutMs?: number;
  /** Use owner token (X-API-Key) */
  useToken?: boolean;
}

export interface UpstreamEnv {
  OWNER_API_TOKEN?: string;
  ALLOW_API_EGRESS?: string;
  [k: string]: any;
}

function envFlagTrue(v: any): boolean {
  if (v == null) return false;
  const s = String(v).trim().toLowerCase();
  return s === '1' || s === 'true' || s === 'yes' || s === 'on';
}

export function allowApiEgress(env?: UpstreamEnv | null): boolean {
  const val = env?.ALLOW_API_EGRESS ?? (typeof process !== 'undefined' ? process.env?.ALLOW_API_EGRESS : undefined);
  return envFlagTrue(val);
}

export function getOwnerTokenEnv(env?: UpstreamEnv | null): string | null {
  const t =
    env?.OWNER_API_TOKEN ||
    (typeof process !== 'undefined' ? process.env?.OWNER_API_TOKEN : '');
  return t ? String(t) : null;
}

function stableStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  const keys = Object.keys(v as Record<string, unknown>).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify((v as Record<string, unknown>)[k])}`).join(',')}}`;
}

export function stableParamsHash(params: unknown): string {
  const s = typeof params === 'string' ? params : stableStringify(params ?? {});
  return crypto.createHash('sha1').update(s).digest('hex').slice(0, 20);
}

function cacheKey(proc: string, params: unknown): string {
  return `${proc}:${stableParamsHash(params)}`;
}

function responseHash(body: unknown): string {
  const s = typeof body === 'string' ? body : stableStringify(body ?? null);
  return crypto.createHash('sha1').update(s).digest('hex');
}

const API2 = 'https://api2.warera.io';
export const GAME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

type DbCreds = { url: string; key: string; env?: Record<string, any> };

export function getPostgrestCreds(env?: Record<string, any> | null): DbCreds | null {
  // Same fallback chain as server.ts (DB_CORE_URL/DB_CORE_KEY): production
  // .env may only set the SUPABASE_CORE_*/SUPABASE_BIGDATA_* names, and a
  // missing key here silently disables all cache reads/writes.
  const procEnv: Record<string, any> =
    typeof process !== 'undefined' ? ((process as any).env ?? {}) : {};
  const pick = (...vals: any[]): string => {
    for (const v of vals) if (v != null && String(v) !== '') return String(v);
    return '';
  };
  const url = pick(
    env?.SUPABASE_URL, procEnv.SUPABASE_URL,
    env?.SUPABASE_CORE_URL, procEnv.SUPABASE_CORE_URL,
    env?.SUPABASE_BIGDATA_URL, procEnv.SUPABASE_BIGDATA_URL,
  );
  const key = pick(
    env?.SUPABASE_SERVICE_KEY, procEnv.SUPABASE_SERVICE_KEY,
    env?.SUPABASE_CORE_SERVICE_KEY, procEnv.SUPABASE_CORE_SERVICE_KEY,
    env?.SUPABASE_BIGDATA_SERVICE_KEY, procEnv.SUPABASE_BIGDATA_SERVICE_KEY,
  );
  if (!url || !key) return null;
  return { url: url.replace(/\/$/, ''), key };
}

async function readCache(
  creds: DbCreds,
  proc: string,
  params: unknown,
  key: string,
): Promise<{ body: any; status: number | null; expiresAt: number | null } | null> {
  // P1c: prefer ingest_raw_latest, fallback ke upstream_cache lama.
  try {
    const ph = stableParamsHash(params);
    const rows = await dbSelect(
      creds,
      'ingest_raw_latest',
      `procedure=eq.${encodeURIComponent(proc)}&params_hash=eq.${encodeURIComponent(ph)}&select=response,http_status,expires_at&limit=1`,
    );
    if (Array.isArray(rows) && rows.length > 0) {
      const row: any = rows[0];
      return {
        body: row.response,
        status: row.http_status == null ? null : Number(row.http_status),
        expiresAt: row.expires_at ? new Date(row.expires_at).getTime() : null,
      };
    }
  } catch {
    // tabel baru mungkin belum ada
  }

  try {
    const rows = await dbSelect(creds, 'upstream_cache', `cache_key=eq.${encodeURIComponent(key)}&select=body,status,expires_at&limit=1`);
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const row: any = rows[0];
    return {
      body: row.body,
      status: row.status == null ? null : Number(row.status),
      expiresAt: row.expires_at ? new Date(row.expires_at).getTime() : null,
    };
  } catch {
    return null;
  }
}

function isFresh(cached: { expiresAt: number | null } | null): boolean {
  return !!cached && cached.expiresAt != null && cached.expiresAt > Date.now();
}

async function writeCache(
  creds: DbCreds,
  key: string,
  proc: string,
  params: unknown,
  body: any,
  status: number | null,
  ttlSec: number,
  errorMsg?: string | null,
): Promise<void> {
  const now = new Date();
  const expires = new Date(now.getTime() + ttlSec * 1000);
  const ph = stableParamsHash(params);
  const rh = body == null ? null : responseHash(body);

  // Legacy cache (kompatibilitas).
  try {
    await dbUpsert(
      creds,
      'upstream_cache',
      [
        {
          cache_key: key,
          procedure: proc,
          params: params ?? {},
          body: body ?? null,
          status: status,
          fetched_at: now.toISOString(),
          expires_at: expires.toISOString(),
          error_msg: errorMsg ?? null,
        },
      ],
      'cache_key',
    );
  } catch (e) {
    console.warn('[upstream] writeCache legacy failed:', (e as any)?.message || e);
  }

  // Raw latest + event log (P1c). Gagal jangan memutus flow.
  try {
    let prevHash: string | null = null;
    try {
      const prev = await dbSelect(
        creds,
        'ingest_raw_latest',
        `procedure=eq.${encodeURIComponent(proc)}&params_hash=eq.${encodeURIComponent(ph)}&select=response_hash&limit=1`,
      );
      if (Array.isArray(prev) && prev[0]?.response_hash) prevHash = String(prev[0].response_hash);
    } catch { /* table may not exist yet */ }

    await dbUpsert(
      creds,
      'ingest_raw_latest',
      [
        {
          procedure: proc,
          params_hash: ph,
          params: params ?? {},
          response: body ?? null,
          response_hash: rh,
          http_status: status,
          observed_at: now.toISOString(),
          fetched_at: now.toISOString(),
          expires_at: expires.toISOString(),
          error_msg: errorMsg ?? null,
        },
      ],
      'procedure,params_hash',
    );

    if (rh && rh !== prevHash) {
      try {
        await dbInsert(creds, 'ingest_raw_events', [
          {
            procedure: proc,
            params_hash: ph,
            params: params ?? {},
            response: body ?? null,
            response_hash: rh,
            http_status: status,
            observed_at: now.toISOString(),
            fetched_at: now.toISOString(),
          },
        ]);
      } catch {
        // events optional until migration applied
      }
    }
  } catch {
    // raw layer optional until migration applied
  }
}

async function fetchApi2(
  proc: string,
  params: unknown,
  token: string | null,
  timeoutMs: number,
): Promise<{ ok: boolean; status: number | null; body: any }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const t0 = Date.now();
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': GAME_UA,
    };
    if (token) headers['X-API-Key'] = token;
    const res = await fetch(`${API2}/trpc/${proc}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(params ?? {}),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      console.log(`[upstream/api2] ${proc} -> HTTP ${res.status} (${Date.now() - t0}ms)`);
      return { ok: false, status: res.status, body: null };
    }
    const json: any = await res.json().catch(() => null);
    if (json && json.result) {
      console.log(`[upstream/api2] ${proc} -> OK (${Date.now() - t0}ms)`);
      return { ok: true, status: 200, body: { result: json.result } };
    }
    return { ok: true, status: 200, body: json };
  } catch (e: any) {
    clearTimeout(timer);
    console.log(`[upstream/api2] ${proc} -> ERR ${e?.message || e} (${Date.now() - t0}ms)`);
    return { ok: false, status: null, body: null };
  }
}

/**
 * Main upstream fetcher:
 * - Always tries cache first (if creds available).
 * - If egress allowed and forced, fetch api2 and update cache.
 * - If not allowed, return cached data (even if old) or null.
 */
export async function upstream(
  proc: string,
  params: unknown,
  env?: UpstreamEnv | null,
  opts?: UpstreamOptions,
): Promise<{ data: any; fromCache: boolean; error?: string }> {
  // Egress aktif bila ALLOW_API_EGRESS=true dan caller tidak meminta
  // eksplisit kering: default true supaya `/api/players` bisa fetch api2 di VPS.
  const egress = (opts?.egress !== false) && allowApiEgress(env);
  const ttlSec = opts?.ttlSec ?? 120;
  const timeoutMs = opts?.timeoutMs ?? 8000;
  const key = cacheKey(proc, params);
  const creds = getPostgrestCreds(env);

  // 1) cache read — fresh cache wins even for egress callers (respect TTL per tier)
  if (creds) {
    const cached = await readCache(creds, proc, params, key);
    if (cached && cached.body != null) {
      if (!egress || isFresh(cached)) {
        return { data: cached.body, fromCache: true };
      }
      // egress requested and stale: fall through to refetch, keeping stale as fallback on error
    }
  }

  // 2) fetch from api2 if egress allowed
  if (egress) {
    const token = opts?.useToken === false ? null : getOwnerTokenEnv(env);
    const res = await fetchApi2(proc, params, token, timeoutMs);
    if (res.ok) {
      if (creds) await writeCache(creds, key, proc, params, res.body, res.status, ttlSec);
      return { data: res.body, fromCache: false };
    } else {
      // On error, try return stale cache
      if (creds) {
        const stale = await readCache(creds, proc, params, key);
        if (stale && stale.body != null) {
          return { data: stale.body, fromCache: true, error: `api2_error_${res.status || 'net'}` };
        }
      }
      return { data: null, fromCache: false, error: `api2_error_${res.status || 'net'}` };
    }
  }

  // 3) no egress: return cache if any
  if (creds) {
    const cached = await readCache(creds, proc, params, key);
    if (cached && cached.body != null) {
      return { data: cached.body, fromCache: true };
    }
  }
  return { data: null, fromCache: false, error: 'no_cache_no_egress' };
}

export default { upstream, allowApiEgress, getOwnerTokenEnv, stableParamsHash, cacheKey };
