// supabase/functions/contract-baseline/index.ts
// Worker baseline kontrak untuk SEMUA battle aktif.
// Dipanggil cron Supabase tiap 15 detik lewat domain supabase.co, bukan pages.dev
// (pg_net gagal resolve domain Pages dari dalam project).
//
// Deploy:
//   supabase functions deploy contract-baseline --no-verify-jwt
//
// GET/POST /functions/v1/contract-baseline?force=1 -> jalankan worker sekarang.

import {
  runContractBaselineWorker,
  type BatchCall,
  type ContractStore,
} from '../_shared/contractBaseline.ts';

const JSON_HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

const SUPABASE_URL = (Deno.env.get('SUPABASE_URL') || '').replace(/\/$/, '');
const SERVICE_KEY =
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || Deno.env.get('SUPABASE_ANON_KEY') || '';
const OWNER_TOKEN = Deno.env.get('OWNER_API_TOKEN') || '';
const API2 = 'https://api2.warera.io';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36';

async function batchApi2(calls: BatchCall[], timeoutMs = 20000): Promise<any[]> {
  const out: any[] = calls.map(() => null);
  if (!calls.length) return out;

  for (let i = 0; i < calls.length; i += 50) {
    const chunk = calls.slice(i, i + 50);
    const proc = chunk.map((c) => c.procedure).join(',');
    const body: Record<string, unknown> = {};
    chunk.forEach((c, k) => {
      body[String(k)] = c.input ?? {};
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': UA,
      };
      if (OWNER_TOKEN) headers['X-API-Key'] = OWNER_TOKEN;

      const res = await fetch(`${API2}/trpc/${proc}?batch=1`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!res.ok) continue;
      const payload: any = await res.json();
      if (Array.isArray(payload)) {
        payload.forEach((entry: any, k: number) => {
          if (entry && entry.result) out[i + k] = { result: entry.result };
        });
      }
    } catch {
      // satu chunk gagal tidak mematikan worker
    } finally {
      clearTimeout(timer);
    }
  }
  return out;
}

function makeStore(): ContractStore {
  if (!SUPABASE_URL || !SERVICE_KEY) {
    throw new Error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY belum tersedia');
  }

  const request = async (table: string, query: string, init: RequestInit = {}): Promise<any> => {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${query}`, {
      ...init,
      headers: {
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
        'Content-Type': 'application/json',
        ...(init.headers || {}),
      },
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Supabase ${res.status}: ${text.slice(0, 200)}`);
    }
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  };

  return {
    select: (table, query) => request(table, query),
    upsert: (table, rows, onConflict) =>
      request(table, `on_conflict=${onConflict}`, {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify(rows),
      }),
    remove: (table, query) => request(table, query, { method: 'DELETE' }),
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: JSON_HEADERS });
  }

  try {
    const forced = new URL(req.url).searchParams.get('force') === '1';
    const result = await runContractBaselineWorker(
      { batch: batchApi2, store: makeStore(), nowIso: () => new Date().toISOString() },
      { skipRecentMs: forced ? 0 : 10_000 },
    );
    return json(result);
  } catch (err: any) {
    console.error('[contract-baseline] error', err);
    return json({ success: false, error: err?.message || 'Worker gagal' }, 500);
  }
});
