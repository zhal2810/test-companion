// functions/api/tracker/item-detail.ts
// Cloudflare Pages Function: SEMUA data detail 1 item dalam 1 request.
// Menggantikan 5 fetch PriceChartModal (candles, topOrders, stats/item,
// offers limit=20, offers limit=1).
//
// GET /api/tracker/item-detail?itemCode=oil
// -> { itemCode, price, volume24h, candles, topOrders:{buyOrders,sellOrders},
//      orderbook:{buy,sell}, trades, fetchedAt }
import { callCommunity } from '../_shared/community';
import { getSupabaseCreds, sbSelect } from '../_shared/supabase';
import { isValidItemCode } from '../_shared/candles';

const ALLOWED_ORIGINS = [
  'https://test-companion.pages.dev',
  'http://localhost:5173',
  'http://localhost:3000',
];

const CACHE_TTL_SECONDS = 30;

function getCorsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') || '';
  const allowOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-API-Key',
  };
}

function toNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

const userCache = new Map<string, { username: string; avatarUrl: string }>();

async function resolveUser(userId: string): Promise<{ username: string; avatarUrl: string }> {
  if (!userId) return { username: 'Unknown', avatarUrl: '' };
  const hit = userCache.get(userId);
  if (hit) return hit;
  try {
    const json = await callCommunity('user.getUserLite', { userId }, 4000);
    const u = json?.result?.data;
    const info = {
      username: u?.username ? String(u.username) : userId.slice(0, 8),
      avatarUrl: u?.avatarUrl ? String(u.avatarUrl) : '',
    };
    userCache.set(userId, info);
    return info;
  } catch {
    const fb = { username: userId.slice(0, 8), avatarUrl: '' };
    userCache.set(userId, fb);
    return fb;
  }
}

async function enrichUsers(ids: string[]): Promise<void> {
  const uniq = [...new Set(ids.filter(Boolean))].filter((id) => !userCache.has(id));
  await Promise.all(uniq.map((id) => resolveUser(id)));
}

function aggregateLevels(orders: any[]): { price: number; quantity: number }[] {
  const map = new Map<number, number>();
  for (const o of orders || []) {
    const price = toNum(o?.price);
    const qty = toNum(o?.quantity);
    if (!(price > 0) || !Number.isFinite(qty)) continue;
    map.set(price, (map.get(price) || 0) + qty);
  }
  return [...map.entries()]
    .map(([price, quantity]) => ({ price, quantity }))
    .sort((a, b) => a.price - b.price);
}

export const onRequestOptions: PagesFunction = async ({ request }) =>
  new Response(null, { status: 204, headers: getCorsHeaders(request) });

export const onRequestGet: PagesFunction = async (context) => {
  const { request } = context;
  const waitUntil = (context as any)?.waitUntil;
  const headers = getCorsHeaders(request);
  const url = new URL(request.url);
  const itemCode = (url.searchParams.get('itemCode') || '').trim();
  // tf week -> 1H x 7 hari (dipakai view day+week); month -> 12H x 30 hari.
  const tfMonth = (url.searchParams.get('tf') || 'week').toLowerCase() === 'month';
  const candleTf = tfMonth ? '12h' : '1h';
  const candleDays = tfMonth ? 30 : 7;

  if (!isValidItemCode(itemCode)) {
    return Response.json({ success: false, error: 'itemCode tidak valid' }, { status: 400, headers });
  }

  const creds = getSupabaseCreds((context as any)?.env || {});
  if (!creds) {
    return Response.json(
      { success: false, error: 'Supabase belum dikonfigurasi (SUPABASE_URL / SUPABASE_SERVICE_KEY)' },
      { status: 500, headers },
    );
  }

  try {
    const cache = caches.default;
    const base = new URL(request.url);
    base.search = '';
    const slug = `itemdetail:${itemCode}`.replace(/[^a-zA-Z0-9:_-]/g, '_');
    const cacheKey = new URL(base);
    cacheKey.pathname = `/__tracker_itemdetail/${slug}`;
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

    const [priceJson, topJson, txJson, candleRows] = await Promise.all([
      callCommunity('itemTrading.getPrices', {}, 6000),
      callCommunity('tradingOrder.getTopOrders', { itemCode, limit: 100 }, 6000),
      callCommunity('transaction.getPaginatedTransactions', { itemCode, limit: 20, transactionType: 'trading' }, 6000),
      sbSelect(
        creds,
        'bursa_candles',
        `item_code=eq.${itemCode}&tf=eq.${candleTf}&bucket_start=gte.${encodeURIComponent(new Date(Date.now() - candleDays * 86400000).toISOString())}&select=bucket_start,open,high,low,close,volume,tx_count&order=bucket_start.asc&limit=500`,
      ).catch(() => []),
    ]);

    const priceMap: Record<string, any> = priceJson?.result?.data ?? {};
    const rawPrice = priceMap[itemCode] ?? priceMap[itemCode.toLowerCase()];
    const price = typeof rawPrice === 'number' ? rawPrice : toNum((rawPrice as any)?.price ?? (rawPrice as any)?.avg ?? 0);

    const topData = topJson?.result?.data;
    const buyOrders = Array.isArray(topData?.buyOrders) ? topData.buyOrders : [];
    const sellOrders = Array.isArray(topData?.sellOrders) ? topData.sellOrders : [];

    const txItems = Array.isArray(txJson?.result?.data?.items) ? txJson.result.data.items : [];

    await enrichUsers([
      ...buyOrders.map((o: any) => String(o?.user || '')),
      ...sellOrders.map((o: any) => String(o?.user || '')),
      ...txItems.flatMap((t: any) => [String(t?.buyerId || ''), String(t?.sellerId || '')]),
    ]);

    const withUser = (o: any) => {
      const u = userCache.get(String(o?.user || ''));
      return { ...o, username: u?.username || String(o?.user || '').slice(0, 8) || 'Unknown', avatarUrl: u?.avatarUrl || '' };
    };
    const enrichedBuy = buyOrders.map(withUser);
    const enrichedSell = sellOrders.map(withUser);
    const trades = txItems.map((tx: any) => {
      const buyerId = String(tx?.buyerId || '');
      const sellerId = String(tx?.sellerId || '');
      const buyer = userCache.get(buyerId);
      const seller = userCache.get(sellerId);
      const money = toNum(tx?.money);
      const quantity = toNum(tx?.quantity);
      return {
        _id: tx?._id || tx?.id,
        id: tx?._id || tx?.id,
        itemCode: tx?.itemCode || itemCode,
        quantity,
        money,
        price: quantity > 0 ? money / quantity : 0,
        createdAt: tx?.createdAt,
        transactionType: tx?.transactionType || 'trading',
        type: 'buy',
        buyerId,
        sellerId,
        username: buyer?.username || 'Unknown',
        avatarUrl: buyer?.avatarUrl || '',
        usernameSeller: seller?.username || '',
        avatarUrlSeller: seller?.avatarUrl || '',
      };
    });

    const candles = (Array.isArray(candleRows) ? candleRows : [])
      .map((r: any) => ({
        time: Math.floor(new Date(r.bucket_start).getTime() / 1000),
        open: toNum(r.open),
        high: toNum(r.high),
        low: toNum(r.low),
        close: toNum(r.close),
        volume: toNum(r.volume),
      }))
      .filter((c) => c.time > 0 && c.close > 0);

    let volume24h = 0;
    if (candles.length > 0) {
      const lastT = candles[candles.length - 1].time;
      for (const c of candles) if (c.time >= lastT - 24 * 3600) volume24h += c.volume;
    }

    const payload = {
      success: true,
      data: {
        itemCode,
        price,
        volume24h,
        candles,
        topOrders: { buyOrders: enrichedBuy, sellOrders: enrichedSell },
        orderbook: { buy: aggregateLevels(enrichedBuy), sell: aggregateLevels(enrichedSell) },
        trades,
        fetchedAt: new Date().toISOString(),
      },
    };
    try {
      const p = cache.put(
        cacheKey,
        new Response(JSON.stringify(payload), {
          headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}` },
        }),
      );
      if (waitUntil) waitUntil(p);
      else await p;
    } catch {
      // abaikan
    }
    return Response.json(payload, { headers: { 'Content-Type': 'application/json', ...headers } });
  } catch (err: any) {
    console.error('[CF Item Detail Error]', err);
    return Response.json({ success: false, error: 'Gagal mengambil detail item' }, { status: 502, headers });
  }
};
