// functions/api/_shared/api2.ts
// Panggilan langsung ke API game (api2.warera.io, tRPC) — TANPA perantara komunitas.
// Single call: POST /trpc/{procedure} body = input mentah.
// Respons dinormalisasi ke bentuk community ({ result: { data } }) agar
// downstream (json?.result?.data) jalan tanpa perubahan.
// Key: X-API-Key user (prioritas) atau OWNER_API_TOKEN server (fallback).
// Gagal -> null (pemanggil fallback ke community proxy).

const API2 = 'https://api2.warera.io';
// api4 = host yang dipakai game client langsung (ilder community: tanpa key
// untuk prosedur publik, transaksi tetap butuh key). Dipakai berlapis.
const API4 = 'https://api4.warera.io';
const API_BASES = [API2, API4];
// UA browser: fetch server-side tanpa UA diblokir 403 dari sebagian IP.
export const GAME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

export async function callApi2(
  procedure: string,
  input: unknown,
  key?: string | null,
  timeoutMs = 8000,
): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const t0 = Date.now();
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': GAME_UA };
    if (key) headers['X-API-Key'] = key;
    for (const base of API_BASES) {
      try {
        const response = await fetch(`${base}/trpc/${procedure}`, {
          method: 'POST',
          headers,
          body: JSON.stringify(input ?? {}),
          signal: controller.signal,
        });
        if (!response.ok) {
          console.log(`[api2] ${procedure} ${base} -> HTTP ${response.status} (${Date.now() - t0}ms, key:${key ? 'y' : 'n'})`);
          continue;
        }
        const json: any = await response.json();
        if (json && json.result) {
          clearTimeout(timer);
          console.log(`[api2] ${procedure} ${base} -> OK (${Date.now() - t0}ms, key:${key ? 'y' : 'n'})`);
          return { result: json.result };
        }
        console.log(`[api2] ${procedure} ${base} -> HTTP 200 tanpa result (${Date.now() - t0}ms): ${JSON.stringify(json).slice(0, 300)}`);
      } catch (e: any) {
        console.log(`[api2] ${procedure} ${base} -> ERR ${e?.message || e} (${Date.now() - t0}ms)`);
        // coba base berikut
      }
    }
    clearTimeout(timer);
    console.log(`[api2] ${procedure} -> null (gagal semua base, ${Date.now() - t0}ms, key:${key ? 'y' : 'n'})`);
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Ambil owner token dari env (CF Pages env / process.env). TIDAK PERNAH
// dikirim ke browser — hanya ditempel server-side ke header X-API-Key.
export function getOwnerToken(env: Record<string, any> | undefined | null): string | null {
  const t =
    env?.OWNER_API_TOKEN ||
    (typeof process !== 'undefined' ? process.env?.OWNER_API_TOKEN : '');
  return t ? String(t) : null;
}

// Batch campuran (prosedur BERBEDA dalam 1 HTTP request, ala game client):
// [{procedure, input}, ...] -> [{ result } | null, ...] (sejajar index).
// 1 request per 50 sub-call. Gagal -> null per sub-call (pemanggil fallback).
export interface BatchCall {
  procedure: string;
  input: unknown;
}

export async function batchApi2(
  calls: BatchCall[],
  key?: string | null,
  timeoutMs = 15000,
): Promise<any[]> {
  const out: any[] = calls.map(() => null);
  if (calls.length === 0) return out;
  for (let i = 0; i < calls.length; i += 50) {
    const chunk = calls.slice(i, i + 50);
    const proc = chunk.map((c) => c.procedure).join(',');
    const body: Record<string, unknown> = {};
    chunk.forEach((c, k) => {
      body[String(k)] = c.input ?? {};
    });
    for (const base of API_BASES) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': GAME_UA };
        if (key) headers['X-API-Key'] = key;
        const res = await fetch(`${base}/trpc/${proc}?batch=1`, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: ctrl.signal,
        });
        clearTimeout(timer);
        if (!res.ok) continue;
        const json: any = await res.json();
        if (Array.isArray(json)) {
          json.forEach((entry: any, k: number) => {
            if (entry && entry.result) out[i + k] = { result: entry.result };
          });
          break;
        }
      } catch {
        // coba base berikut
      } finally {
        clearTimeout(timer);
      }
    }
  }
  return out;
}
// Pola migrasi standar: api2 langsung dulu (pakai key bila ada),
// gagal -> community proxy. keyOrEnv = key user (prioritas) atau
// env CF / process.env (diambil OWNER_API_TOKEN-nya).
import { callCommunity } from './community';

export async function callApi2OrCommunity(
  procedure: string,
  input: unknown,
  keyOrEnv?: Record<string, any> | string | undefined | null,
  timeoutMs = 8000,
): Promise<any | null> {
  const key = typeof keyOrEnv === 'string' ? keyOrEnv : getOwnerToken(keyOrEnv);
  try {
    const direct = await callApi2(procedure, input, key, timeoutMs);
    if (direct) return direct;
  } catch {
    // lanjut fallback
  }
  try {
    return await callCommunity(procedure, input, timeoutMs);
  } catch {
    return null;
  }
}
