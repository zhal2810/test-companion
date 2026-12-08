// functions/api/players/[procedure].ts
// Cloudflare Pages Function: proxy ke API resmi WarEra (api2.warera.io).
// Strategi autentikasi:
//   1. X-API-Key dari klien (user token) — didahulukan.
//   2. OWNER_API_TOKEN dari env server — fallback jika klien tidak bawa key.
//   3. Tanpa key (prosedur publik) — jika kedua di atas tidak ada.
// TIDAK ada fallback ke community (realmarijn.nl). 100% Official API.

import { batchApi2, callApi2, getOwnerToken } from '../_shared/api2';

// ─── Konstanta ────────────────────────────────────────────────────────────────

const ALLOWED_ORIGINS = [
  'https://www.warera-companion.web.id',
  'http://localhost:5173',
  'http://localhost:3000',
];

// Prosedur yang WAJIB punya token (private endpoint) — 401 tanpa key.
// Jangan coba-coba tanpa key agar tidak spam 401.
const PRIVATE_PROCEDURES = new Set([
  'transaction.getPaginatedTransactions',
  'inventoryAccount.getInventoryAccounts',
  'userAccount.getAccount',
]);

// ─── Helper CORS ──────────────────────────────────────────────────────────────

function getCorsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') || '';
  const allowOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key',
  };
}

// ─── Helper: parse input dari GET / POST ─────────────────────────────────────

function parseQueryStringInput(url: URL): Record<string, unknown> {
  const raw = Object.fromEntries(url.searchParams.entries());
  const result: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    const trimmed = v.trim();
    // Batch GET mengirim input per prosedur sebagai JSON pada key "0", "1", ...
    if (/^\d+$/.test(k) && (trimmed.startsWith('{') || trimmed.startsWith('['))) {
      try {
        result[k] = JSON.parse(trimmed);
        continue;
      } catch {
        // Biarkan sebagai string bila bukan JSON valid.
      }
    }
    if (trimmed === 'true' || trimmed === 'false') {
      result[k] = trimmed === 'true';
    } else {
      const n = Number(trimmed);
      result[k] = Number.isNaN(n) || trimmed === '' ? trimmed : n;
    }
  }
  return result;
}

async function parseBodyInput(request: Request): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await request.json();
    if (body && typeof body === 'object' && !Array.isArray(body)) {
      const b = body as Record<string, unknown>;
      return (b.input && typeof b.input === 'object') ? b.input as Record<string, unknown> : b;
    }
  } catch {
    // Body kosong atau bukan JSON — abaikan, kembalikan objek kosong.
  }
  return {};
}

// ─── Helper: validasi procedure name ─────────────────────────────────────────

function validateProcedure(procedure: string): boolean {
  // Format valid: "namespace.methodName", atau beberapa nama dipisah koma untuk batch tRPC.
  return procedure.split(',').every((part) =>
    /^[a-zA-Z][a-zA-Z0-9]*\.[a-zA-Z][a-zA-Z0-9]*$/.test(part));
}

// ─── Handler: OPTIONS (CORS preflight) ───────────────────────────────────────

function handleOptions(request: Request): Response {
  return new Response(null, { status: 204, headers: getCorsHeaders(request) });
}

// ─── Handler: panggil API dengan strategi key ─────────────────────────────────

async function callWithKeyStrategy(
  procedure: string,
  input: Record<string, unknown>,
  callerKey: string,
  ownerKey: string,
): Promise<{ result: unknown } | null> {
  const isPrivate = PRIVATE_PROCEDURES.has(procedure);
  // OWNER_API_TOKEN dipakai sebagai token umum untuk semua prosedur (termasuk publik).
  const effectiveKey = callerKey || ownerKey;

  if (isPrivate && !effectiveKey) {
    console.warn(`[AUTH_REFUSED] [players] ${procedure} — private endpoint, no key`);
    return null;
  }

  console.log(`[API_REQUEST] [players] ${procedure} key:${callerKey ? 'user' : effectiveKey ? 'owner' : 'none'}`);
  // Retry sekali bila API resmi menolak/timeout (502 sesaat).
  const result = await callApi2(procedure, input, effectiveKey || null)
    ?? await callApi2(procedure, input, effectiveKey || null, 12000);
  if (result) return result;

  // Jika key user ditolak, coba owner key sebagai fallback internal.
  if (callerKey && ownerKey && ownerKey !== callerKey) {
    console.log(`[API_REQUEST] [players] ${procedure} retry dgn owner key`);
    const retried = await callApi2(procedure, input, ownerKey, 12000);
    if (retried) return retried;
  }

  return null;
}

// ─── Main Handler ─────────────────────────────────────────────────────────────

export const onRequest: PagesFunction = async (context) => {
  const { request, params } = context;
  const env = (context as any)?.env || {};
  const procedure = params.procedure as string;
  const url = new URL(request.url);
  const headers = getCorsHeaders(request);

  if (request.method === 'OPTIONS') return handleOptions(request);

  // [VALIDATION_ERR] — Tolak procedure name yang tidak valid.
  if (!validateProcedure(procedure)) {
    console.warn(`[VALIDATION_ERR] [players] procedure tidak valid: "${procedure}"`);
    return Response.json(
      { success: false, error: `Nama prosedur tidak valid: ${procedure}`, code: 400 },
      { status: 400, headers },
    );
  }

  const input = request.method === 'GET'
    ? parseQueryStringInput(url)
    : await parseBodyInput(request);

  const callerKey = request.headers.get('X-API-Key') || '';
  const ownerKey = getOwnerToken(env) || '';

  if (procedure.includes(',')) {
    const names = procedure.split(',');
    const effectiveKey = callerKey || ownerKey;
    if (names.some((name) => PRIVATE_PROCEDURES.has(name)) && !effectiveKey) {
      console.warn('[AUTH_REFUSED] [players] batch mengandung prosedur privat tanpa key');
      return Response.json(
        { success: false, error: 'Endpoint ini memerlukan token API. Hubungkan akun terlebih dahulu.', code: 401 },
        { status: 401, headers },
      );
    }
    const calls = names.map((name, index) => ({
      procedure: name,
      input: (input[String(index)] ?? {}) as Record<string, unknown>,
    }));
    console.log(`[API_REQUEST] [players] batch ${names.length} prosedur key:${callerKey ? 'user' : effectiveKey ? 'owner' : 'none'}`);
    try {
      const results = await batchApi2(calls, effectiveKey || null, 15000);
      return Response.json({ success: true, results }, { status: 200, headers });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[SYS_ERROR] [players] batch exception: ${msg}`);
      return Response.json({ success: false, error: 'Gagal memanggil batch WarEra', code: 500 }, { status: 500, headers });
    }
  }

  try {
    const result = await callWithKeyStrategy(procedure, input, callerKey, ownerKey);

    if (result) {
      return Response.json(result, { status: 200, headers });
    }

    // Prosedur privat tanpa key → 401 (bukan 502) supaya klien tahu harus login.
    if (PRIVATE_PROCEDURES.has(procedure) && !callerKey && !ownerKey) {
      console.warn(`[AUTH_REFUSED] [players] ${procedure} — kembalikan 401 ke klien`);
      return Response.json(
        { success: false, error: 'Endpoint ini memerlukan token API. Hubungkan akun terlebih dahulu.', code: 401 },
        { status: 401, headers },
      );
    }

    console.error(`[SYS_ERROR] [players] ${procedure} — semua strategi gagal`);
    return Response.json(
      { success: false, error: `Gagal memanggil prosedur WarEra: ${procedure}`, code: 502 },
      { status: 502, headers },
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[SYS_ERROR] [players] ${procedure} — exception: ${msg}`);
    return Response.json(
      { success: false, error: 'Kesalahan internal server', code: 500 },
      { status: 500, headers },
    );
  }
};
