// functions/api/tracker/item-detail.ts
// Cloudflare Pages Function: SEMUA data detail 1 item dalam 1 request.
// Menggantikan 5 fetch PriceChartModal (candles, topOrders, stats/item,
// offers limit=20, offers limit=1).
//
// GET /api/tracker/item-detail?itemCode=oil
// -> { itemCode, price, volume24h, candles, topOrders:{buyOrders,sellOrders},
//      orderbook:{buy,sell}, trades, fetchedAt }
import { callCommunity } from '../_shared/community';
import { batchApi2, callApi2OrCommunity, getOwnerToken } from '../_shared/api2';
import { getSupabaseCreds, sbSelect } from '../_shared/supabase';
import { isValidItemCode } from '../_shared/candles';
import { batchGetUsers } from '../_shared/batchUsers';

const ALLOWED_ORIGINS = [
  'https://www.warera-companion.web.id',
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

const userCache = new Map<string, { username: string; avatarUrl: string; country: string }>();
const USER_CACHE_TTL_SECONDS = 60 * 60 * 24; // 24 jam

function userCacheUrl(uid: string): URL {
  const safe = uid.replace(/[^a-zA-Z0-9_-]/g, '_');
  return new URL(`https://cache.internal/__itemdetail_user/${safe}`);
}

async function readUserCache(cache: Cache, uid: string): Promise<{ username: string; avatarUrl: string; country: string } | null> {
  try {
    const hit = await cache.match(userCacheUrl(uid));
    if (hit) return (await hit.json()) as { username: string; avatarUrl: string; country: string };
  } catch { /* miss */ }
  return null;
}

function writeUserCache(
  cache: Cache,
  waitUntil: ((p: Promise<unknown>) => void) | undefined,
  uid: string,
  info: { username: string; avatarUrl: string; country?: string },
): void {
  try {
    const p = cache.put(
      userCacheUrl(uid),
      new Response(JSON.stringify(info), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${USER_CACHE_TTL_SECONDS}, s-maxage=${USER_CACHE_TTL_SECONDS}` },
      }),
    );
    if (waitUntil) waitUntil(p);
    else void p.catch(() => {});
  } catch { /* abaikan */ }
}

async function fetchUserLite(uid: string, timeoutMs = 6000): Promise<{ username: string; avatarUrl: string; country: string } | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      // api2 dulu, api4 cadangan (host game client langsung).
      for (const base of ['https://warera.realmarijn.nl', 'https://api2.warera.io', 'https://api4.warera.io']) {
        try {
          const isCommunity = base.includes('realmarijn');
          const res = await fetch(
            isCommunity ? `${base}/api/proxy/user.getUserLite` : `${base}/trpc/user.getUserLite`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
              },
              body: JSON.stringify({ userId: uid }),
              signal: ctrl.signal,
            },
          );
          if (!res.ok) continue;
          const json: any = await res.json();
          const u = isCommunity
            ? json?.ok && json?.data ? json.data.result?.data : null
            : json?.result?.data;
          if (u?.username) {
            clearTimeout(timer);
            return { username: String(u.username), avatarUrl: u?.avatarUrl ? String(u.avatarUrl) : '', country: String(u?.country || '') };
          }
        } catch {
          // coba base berikut
        }
      }
      clearTimeout(timer);
    } catch {
      // retry sekali
    } finally {
      clearTimeout(timer);
    }
    await new Promise((r) => setTimeout(r, 800));
  }
  return null;
}

async function resolveUser(
  cache: Cache,
  waitUntil: ((p: Promise<unknown>) => void) | undefined,
  userId: string,
): Promise<{ username: string; avatarUrl: string; country: string }> {
  if (!userId) return { username: 'Unknown', avatarUrl: '', country: '' };
  const hit = userCache.get(userId);
  if (hit) return hit;
  const persisted = await readUserCache(cache, userId);
  if (persisted?.username) {
    userCache.set(userId, persisted);
    return persisted;
  }
  const info = (await fetchUserLite(userId)) || { username: userId.slice(0, 8), avatarUrl: '', country: '' };
  userCache.set(userId, info);
  if (info.avatarUrl || !info.username.endsWith('...')) writeUserCache(cache, waitUntil, userId, info);
  return info;
}

// Resolve berlapis: cache memori -> cache persisten -> batch api2
// (1 request/50 user) -> sisa getUserLite ber-batch kecil.
async function enrichUsers(
  cache: Cache,
  waitUntil: ((p: Promise<unknown>) => void) | undefined,
  ids: string[],
): Promise<void> {
  const uniq = [...new Set(ids.filter(Boolean))].filter((id) => !userCache.has(id));
  if (uniq.length === 0) return;
  const uncached: string[] = [];
  for (const id of uniq) {
    const p = await readUserCache(cache, id);
    if (p?.username) userCache.set(id, p);
    else uncached.push(id);
  }
  if (uncached.length === 0) return;
  try {
    const m = await batchGetUsers(uncached);
    for (const [id, info] of m) {
      const entry = { username: info.username, avatarUrl: info.avatarUrl, country: info.country || '' };
      userCache.set(id, entry);
      writeUserCache(cache, waitUntil, id, entry);
    }
  } catch { /* lanjut fallback bawah */ }
  // CATATAN: tanpa fallback per-user (lambat bila batch gagal) — client
  // melengkapi username via browser (IP rumah lolos, cache LS).
  const rest = uncached.filter((id) => !userCache.has(id));
  if (rest.length > 0) {
    const fb = (id: string) => ({ username: id.slice(0, 8), avatarUrl: '', country: '' });
    for (const id of rest) userCache.set(id, fb(id));
  }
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
  // tf week -> 1H x 7 hari (dipakai view day+week); month -> 1H x 30 hari.
  // Semua view kini memakai candle 1h; hanya rentang yang berbeda.
  const tfMonth = (url.searchParams.get('tf') || 'week').toLowerCase() === 'month';
  const candleTf = '1h' as const;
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
    // Slug memuat range (week/month) — keduanya kini memakai tf 1h, tanpa
    // range di cache key, cache week & month saling tabrakan.
    const rangeLabel = tfMonth ? 'month' : 'week';
    const slug = `itemdetail:${itemCode}:${rangeLabel}`.replace(/[^a-zA-Z0-9:_-]/g, '_');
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

    const PAGE_ENV = (context as any)?.env || {}; // owner token (transaksi ber-key)
    // 1 batch request utk 3 prosedur (ala game client), fallback per-call.
    const batchKey = getOwnerToken(PAGE_ENV);
    const [batchRes, candleRows] = await Promise.all([
      batchApi2(
        [
          { procedure: 'itemTrading.getPrices', input: {} },
          { procedure: 'tradingOrder.getTopOrders', input: { itemCode, limit: 100 } },
          { procedure: 'transaction.getPaginatedTransactions', input: { itemCode, limit: 20, transactionType: 'trading' } },
        ],
        batchKey,
        15000,
      ),
      sbSelect(
        creds,
        'bursa_candles',
        `item_code=eq.${itemCode}&tf=eq.${candleTf}&bucket_start=gte.${encodeURIComponent(new Date(Date.now() - candleDays * 86400000).toISOString())}&select=bucket_start,open,high,low,close,volume,tx_count&order=bucket_start.asc&limit=1000`,
      ).catch(() => []),
    ]);
    let [priceJson, topJson, txJson] = batchRes as any[];
    if (!priceJson) priceJson = await callCommunity('itemTrading.getPrices', {}, 6000);
    if (!topJson) topJson = await callCommunity('tradingOrder.getTopOrders', { itemCode, limit: 100 }, 6000);
    if (!txJson) {
      txJson = await callApi2OrCommunity('transaction.getPaginatedTransactions', { itemCode, limit: 20, transactionType: 'trading' }, PAGE_ENV, 6000);
    }

    const priceMap: Record<string, any> = priceJson?.result?.data ?? {};
    const rawPrice = priceMap[itemCode] ?? priceMap[itemCode.toLowerCase()];
    const price = typeof rawPrice === 'number' ? rawPrice : toNum((rawPrice as any)?.price ?? (rawPrice as any)?.avg ?? 0);

    const topData = topJson?.result?.data;
    const buyOrders = Array.isArray(topData?.buyOrders) ? topData.buyOrders : [];
    const sellOrders = Array.isArray(topData?.sellOrders) ? topData.sellOrders : [];

    const txItems = Array.isArray(txJson?.result?.data?.items) ? txJson.result.data.items : [];

    await enrichUsers(cache, waitUntil, [
      // Hanya yang tampil + depth awal yang di-resolve server-side (cepat).
      // Sisanya dilengkapi client-side via browser (IP rumah lolos blokir).
      ...buyOrders.slice(0, 15).map((o: any) => String(o?.user || '')),
      ...sellOrders.slice(0, 15).map((o: any) => String(o?.user || '')),
      ...txItems.flatMap((t: any) => [String(t?.buyerId || ''), String(t?.sellerId || '')]),
    ]);

    const withUser = (o: any) => {
      const u = userCache.get(String(o?.user || ''));
      // country/mu bawaan order = ATRIBUSI (milik siapa order ini) — jangan ditimpa.
      // Negara trader disimpan terpisah di traderCountry.
      return { ...o, username: u?.username || String(o?.user || '').slice(0, 8) || 'Unknown', avatarUrl: u?.avatarUrl || '', traderCountry: u?.country || '' };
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
    console.error('[CF Item Detail Error]', err);
    return Response.json({ success: false, error: 'Gagal mengambil detail item' }, { status: 502, headers });
  }
};
