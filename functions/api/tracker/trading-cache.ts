// Cloudflare Pages Function: cache riwayat trading on-demand (trading_search_cache).
// GET  /api/tracker/trading-cache?search_key=<key>  → { success, data: rows }
// POST /api/tracker/trading-cache { rows: [...] }   → { success, count }
// Logika DB berbagi dengan server.ts lewat functions/api/_shared/tradingCache.ts.
import {
  getTradingCache,
  saveTradingCache,
  TradingCacheUnavailableError,
} from '../_shared/tradingCache';

const ALLOWED_ORIGINS = [
  'https://www.warera-companion.web.id',
  'http://localhost:5173',
  'http://localhost:3000',
];

function getCorsHeaders(request: Request, methods: string): Record<string, string> {
  const origin = request.headers.get('origin') || '';
  const allowOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': methods,
    'Access-Control-Allow-Headers': 'Content-Type, X-API-Key',
  };
}

export const onRequestOptions: PagesFunction = async ({ request }) =>
  new Response(null, {
    status: 204,
    headers: getCorsHeaders(request, 'GET, POST, OPTIONS'),
  });

export const onRequestGet: PagesFunction = async (context) => {
  const headers = getCorsHeaders(context.request, 'GET, OPTIONS');
  const searchKey = new URL(context.request.url).searchParams.get('search_key') || '';
  if (!searchKey.trim()) {
    return Response.json(
      { success: false, error: 'search_key wajib diisi' },
      { status: 400, headers },
    );
  }
  try {
    const rows = await getTradingCache(searchKey, (context as any)?.env);
    return Response.json({ success: true, data: rows }, { headers });
  } catch (e: any) {
    const status = e instanceof TradingCacheUnavailableError ? 503 : 502;
    return Response.json(
      { success: false, error: e?.message || 'Gagal membaca cache trading' },
      { status, headers },
    );
  }
};

export const onRequestPost: PagesFunction = async (context) => {
  const headers = getCorsHeaders(context.request, 'POST, OPTIONS');
  try {
    const body: any = await context.request.json().catch(() => ({}));
    const rows = Array.isArray(body?.rows) ? body.rows : [];
    const count = await saveTradingCache(rows, (context as any)?.env);
    return Response.json({ success: true, count }, { headers });
  } catch (e: any) {
    const status = e instanceof TradingCacheUnavailableError ? 503 : 502;
    return Response.json(
      { success: false, error: e?.message || 'Gagal menyimpan cache trading' },
      { status, headers },
    );
  }
};
