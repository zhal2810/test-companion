// functions/api/players/[procedure].ts
// Cloudflare Pages Function: proxy ke API WarEra.
// Utama: api2.warera.io LANGSUNG (key user via X-API-Key, fallback
// OWNER_API_TOKEN server agar gov tanpa token tetap bisa). Gagal ->
// community proxy warera.realmarijn.nl (cadangan, tanpa key).
import { callCommunity } from '../_shared/community';
import { callApi2, getOwnerToken } from '../_shared/api2';

const ALLOWED_ORIGINS = [
  'https://test-companion.pages.dev',
  'http://localhost:5173',
  'http://localhost:3000',
];

function getCorsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') || '';
  const allowOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key',
  };
}

export const onRequest: PagesFunction = async (context) => {
  const { request, params } = context;
  const procedure = params.procedure as string;
  const url = new URL(request.url);

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: getCorsHeaders(request) });
  }

  console.log(`[CF Proxy players] ${request.method} procedure: ${procedure}`);

  let rawInput: Record<string, any> = {};
  if (request.method === 'GET') {
    rawInput = Object.fromEntries(url.searchParams.entries());
  } else {
    try {
      const body = await request.json().catch(() => ({}));
      rawInput = (body as any)?.input ?? body ?? {};
    } catch { rawInput = {}; }
  }

  const input: Record<string, any> = { ...rawInput };
  for (const key in input) {
    if (typeof input[key] === 'string' && input[key].trim() !== '') {
      const v = input[key].trim().toLowerCase();
      if (v === 'true' || v === 'false') {
        input[key] = v === 'true';
      } else {
        const num = Number(input[key]);
        if (!Number.isNaN(num)) input[key] = num;
      }
    }
  }

  try {
    // Key user didahulukan; kalau pengunjung tidak bawa, pakai owner token.
    const callerKey = request.headers.get('X-API-Key') || '';
    const ownerKey = getOwnerToken((context as any)?.env || {}) || '';
    const key = callerKey || ownerKey;
    console.log(`[CF Proxy players] ${procedure} key: ${callerKey ? 'user' : key ? 'owner' : 'NONE'}`);
    let direct = await callApi2(procedure, input, key);
    // Key user ditolak auth (401/403) -> coba owner key sebelum community.
    if (!direct && callerKey && ownerKey && ownerKey !== callerKey) {
      console.log(`[CF Proxy players] ${procedure} retry dgn owner key`);
      direct = await callApi2(procedure, input, ownerKey, 12000);
    }
    if (direct) {
      return Response.json(direct, { status: 200, headers: getCorsHeaders(request) });
    }
    const json = await callCommunity(procedure, input);
    if (json) {
      return Response.json(json, { status: 200, headers: getCorsHeaders(request) });
    }
    return Response.json(
      { error: `Failed to call WarEra API via community (${procedure})` },
      { status: 502, headers: getCorsHeaders(request) },
    );
  } catch (err: any) {
    console.error(`[CF Proxy Error] ${procedure}:`, err);
    return Response.json(
      { error: 'Failed to call WarEra API' },
      { status: 502, headers: getCorsHeaders(request) }
    );
  }
};
