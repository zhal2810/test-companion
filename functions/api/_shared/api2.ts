// functions/api/_shared/api2.ts
// Delegates to upstream (DB cache). Egress only when ALLOW_API_EGRESS=true (VPS/ingest).
import { upstream, allowApiEgress } from './upstream.js';

const API2 = 'https://api2.warera.io';
export const GAME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

export async function callApi2(
  procedure: string,
  input: unknown,
  key?: string | null,
  timeoutMs = 8000,
  envOverride?: Record<string, any> | null,
): Promise<any | null> {
  const env: any = { ...(process.env as any), ...(envOverride || {}) };
  if (key) env.OWNER_API_TOKEN = key;
  const egress = allowApiEgress(env);
  const res = await upstream(procedure, input, env, {
    egress,
    timeoutMs,
    useToken: !!key,
    ttlSec: 120,
  });
  if (res.data && res.data.result) return res.data;
  if (res.data) return res.data;
  return null;
}

export function getOwnerToken(env: Record<string, any> | undefined | null): string | null {
  const t =
    env?.OWNER_API_TOKEN ||
    (typeof process !== 'undefined' ? process.env?.OWNER_API_TOKEN : '');
  return t ? String(t) : null;
}

export interface BatchCall {
  procedure: string;
  input: unknown;
}

export async function batchApi2(
  calls: BatchCall[],
  key?: string | null,
  timeoutMs = 15000,
): Promise<any[]> {
  // upstream does not do real batch to api2 in this mode; fallback to sequential via callApi2
  const out: any[] = [];
  for (const c of calls) {
    out.push(await callApi2(c.procedure, c.input, key, timeoutMs));
  }
  return out;
}

export async function callApi2OrCommunity(
  procedure: string,
  input: unknown,
  keyOrEnv?: Record<string, any> | string | undefined | null,
  timeoutMs = 8000,
): Promise<any | null> {
  const key = typeof keyOrEnv === 'string' ? keyOrEnv : getOwnerToken(keyOrEnv);
  const envOverride = typeof keyOrEnv === 'object' && keyOrEnv ? (keyOrEnv as Record<string, any>) : null;
  return callApi2(procedure, input, key, timeoutMs, envOverride);
}
