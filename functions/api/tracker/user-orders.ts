// functions/api/tracker/user-orders.ts
// Cloudflare Pages Function: antrian order TERBUKA per user (live, tanpa disimpan).
// GET /api/tracker/user-orders?userId=
// -> { buys, sells, buyTotal, sellTotal, count }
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
  const userId = (url.searchParams.get('userId') || '').trim();
  if (!userId) {
    return Response.json({ success: false, error: 'userId wajib diisi' }, { status: 400, headers });
  }

  try {
    const cache = caches.default;
    const base = new URL(request.url);
    base.search = '';
    const slug = `userorders:${userId}`.replace(/[^a-zA-Z0-9:_-]/g, '_');
    const cacheKey = new URL(base);
    cacheKey.pathname = `/__tracker_userorders/${slug}`;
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

    const json = await callCommunity('tradingOrder.getPublicOrdersByOwner', { userId }, 8000);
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
      // Atribusi: mu = order MU, country = order negara, kosong = pribadi.
      mu: String(o?.mu || ''),
      country: String(o?.country || ''),
    });
    const buys = (Array.isArray(data.buyOrders) ? data.buyOrders : []).map((o: any) => mapOrder(o, 'buy'));
    const sells = (Array.isArray(data.sellOrders) ? data.sellOrders : []).map((o: any) => mapOrder(o, 'sell'));
    const sum = (list: { total: number }[]) => list.reduce((s, x) => s + x.total, 0);

    const payload = {
      success: true,
      data: {
        userId,
        buys,
        sells,
        buyTotal: toNumber(data.totalBuyMoneyInvested) || sum(buys),
        sellTotal: toNumber(data.totalSellMoneyExpected) || sum(sells),
        count: buys.length + sells.length,
        fetchedAt: new Date().toISOString(),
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
    console.error('[CF User Orders Error]', err);
    return Response.json({ success: false, error: 'Gagal mengambil antrian order' }, { status: 502, headers });
  }
};
