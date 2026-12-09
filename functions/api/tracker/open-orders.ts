// functions/api/tracker/open-orders.ts
// Cloudflare Pages Function: order terbuka (antrian) per negara — live,
// tanpa disimpan (berubah tiap menit). Melengkapi FIFO: antri -> stok -> laku.
//
// GET /api/tracker/open-orders?countryId=
import { callCommunity } from '../_shared/community';

const ALLOWED_ORIGINS = [
  'https://www.warera-companion.web.id',
  'http://localhost:5173',
  'http://localhost:3000',
];

const DEFAULT_COUNTRY_ID = '6813b6d546e731854c7ac829'; // Indonesia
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

function toNumber(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export const onRequestOptions: PagesFunction = async ({ request }) =>
  new Response(null, { status: 204, headers: getCorsHeaders(request) });

export const onRequestGet: PagesFunction = async (context) => {
  const { request } = context;
  const waitUntil = (context as any)?.waitUntil;
  const headers = getCorsHeaders(request);
  const url = new URL(request.url);
  const countryId = url.searchParams.get('countryId') || DEFAULT_COUNTRY_ID;

  try {
    const cache = caches.default;
    const base = new URL(request.url);
    base.search = '';
    const slug = `openorders:${countryId}`.replace(/[^a-zA-Z0-9:_-]/g, '_');
    const cacheKey = new URL(base);
    cacheKey.pathname = `/__tracker_openorders/${slug}`;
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

    const json = await callCommunity('tradingOrder.getPublicOrdersByOwner', { countryId }, 8000);
    const data = json?.result?.data;
    if (!data) {
      return Response.json({ success: false, error: 'Community API unavailable' }, { status: 502, headers });
    }
    const mapOrder = (o: any, side: 'buy' | 'sell') => ({
      id: String(o?._id || ''),
      itemCode: String(o?.itemCode || ''),
      quantity: toNumber(o?.quantity),
      price: toNumber(o?.price),
      total: toNumber(o?.quantity) * toNumber(o?.price),
      side,
      at: o?.offerAt || null,
    });
    const buys = (Array.isArray(data.buyOrders) ? data.buyOrders : []).map((o: any) => mapOrder(o, 'buy'));
    const sells = (Array.isArray(data.sellOrders) ? data.sellOrders : []).map((o: any) => mapOrder(o, 'sell'));
    const sum = (list: { total: number }[]) => list.reduce((s, x) => s + x.total, 0);

    const payload = {
      success: true,
      data: {
        countryId,
        fetchedAt: new Date().toISOString(),
        buyLocked: sum(buys),
        buyCount: buys.length,
        sellExpected: sum(sells),
        sellCount: sells.length,
        buys: buys.slice(0, 50),
        sells: sells.slice(0, 50),
      },
    };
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
    console.error('[CF Open Orders Error]', err);
    return Response.json({ success: false, error: 'Gagal mengambil antrian order' }, { status: 502, headers });
  }
};
