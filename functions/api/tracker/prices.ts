// functions/api/tracker/prices.ts
// Cloudflare Pages Function: peta harga pasar + daftar item Bursa.
// Pengganti /api/market/pulse-snapshot (WarEra Pulse) — sumber tunggal:
// itemTrading.getPrices via API komunitas. Respons { prices: {...} } agar
// kompatibel dengan konsumen lama (MarketIntel, TransactionLedger, priceHelper).
import { callCommunity } from '../_shared/community';

const ALLOWED_ORIGINS = [
  'https://www.warera-companion.web.id',
  'http://localhost:5173',
  'http://localhost:3000',
];

const CACHE_TTL_SECONDS = 60;

function getCorsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') || '';
  const allowOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-API-Key',
  };
}

export const onRequestOptions: PagesFunction = async ({ request }) =>
  new Response(null, { status: 204, headers: getCorsHeaders(request) });

export const onRequestGet: PagesFunction = async (context) => {
  const { request } = context;
  const waitUntil = (context as any)?.waitUntil;
  const headers = getCorsHeaders(request);

  try {
    const cache = caches.default;
    const url = new URL(request.url);
    const cacheKey = new URL(url);
    cacheKey.search = '';
    cacheKey.pathname = '/__tracker_prices/all';
    if (!url.searchParams.has('_')) {
      try {
        const hit = await cache.match(cacheKey);
        if (hit) {
          return Response.json(await hit.json(), {
            headers: { 'Content-Type': 'application/json', ...headers },
          });
        }
      } catch {
        // miss
      }
    }

    const json = await callCommunity('itemTrading.getPrices', {}, 6000);
    const data = json?.result?.data;
    if (!data || typeof data !== 'object') {
      return Response.json({ success: false, error: 'Community API unavailable' }, { status: 502, headers });
    }

    const payload = { success: true, data: { prices: data, fetchedAt: new Date().toISOString() } };
    try {
      const p = cache.put(
        cacheKey,
        new Response(JSON.stringify(payload), {
          headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}, s-maxage=${CACHE_TTL_SECONDS}` },
        }),
      );
      if (waitUntil) waitUntil(p);
      else await p;
    } catch {
      // abaikan
    }
    return Response.json(payload, { headers: { 'Content-Type': 'application/json', ...headers } });
  } catch (err: any) {
    console.error('[CF Tracker Prices Error]', err);
    return Response.json({ success: false, error: 'Gagal mengambil harga pasar' }, { status: 502, headers });
  }
};
