// functions/api/_shared/api2.ts
// Panggilan langsung ke API resmi WarEra (api2.warera.io, tRPC)
// 100% API Resmi — TANPA PERANTARA KOMUNITAS (realmarijn.nl).

const API2 = 'https://api2.warera.io';
const API_BASES = [API2];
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
    const headers: Record<string, string> = { 
      'Content-Type': 'application/json', 
      Accept: 'application/json', 
      'User-Agent': GAME_UA 
    };
    if (key) headers['X-API-Key'] = key;

    const response = await fetch(`${API2}/trpc/${procedure}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(input ?? {}),
      signal: controller.signal,
    });

    clearTimeout(timer);

    if (!response.ok) {
      console.log(`[api2] ${procedure} -> HTTP ${response.status} (${Date.now() - t0}ms, key:${key ? 'y' : 'n'})`);
      return null;
    }

    const json: any = await response.json();
    if (json && json.result) {
      console.log(`[api2] ${procedure} -> OK (${Date.now() - t0}ms, key:${key ? 'y' : 'n'})`);
      return { result: json.result };
    }

    return null;
  } catch (e: any) {
    clearTimeout(timer);
    console.log(`[api2] ${procedure} -> ERR ${e?.message || e} (${Date.now() - t0}ms)`);
    return null;
  }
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
  const out: any[] = calls.map(() => null);
  if (calls.length === 0) return out;

  for (let i = 0; i < calls.length; i += 50) {
    const chunk = calls.slice(i, i + 50);
    const proc = chunk.map((c) => c.procedure).join(',');
    const body: Record<string, unknown> = {};
    chunk.forEach((c, k) => {
      body[String(k)] = c.input ?? {};
    });

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = { 
        'Content-Type': 'application/json', 
        Accept: 'application/json', 
        'User-Agent': GAME_UA 
      };
      if (key) headers['X-API-Key'] = key;

      const res = await fetch(`${API2}/trpc/${proc}?batch=1`, {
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
      }
    } catch {
      clearTimeout(timer);
    }
  }
  return out;
}

// Kompatibilitas mundur: Sekarang langsung memanggil callApi2 TANPA proxy komunitas
export async function callApi2OrCommunity(
  procedure: string,
  input: unknown,
  keyOrEnv?: Record<string, any> | string | undefined | null,
  timeoutMs = 8000,
): Promise<any | null> {
  const key = typeof keyOrEnv === 'string' ? keyOrEnv : getOwnerToken(keyOrEnv);
  return callApi2(procedure, input, key, timeoutMs);
}
