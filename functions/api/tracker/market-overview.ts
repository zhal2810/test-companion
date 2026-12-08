// functions/api/tracker/market-overview.ts
// Cloudflare Pages Function: ringkasan pasar SEMUA item dalam 1 request.
// Menggantikan N x candles + N x offers + N x prices di MarketIntel list.
//
// GET /api/tracker/market-overview
// -> { items: [{ itemCode, price, change24h, change7d, volume24h, spark }], fetchedAt }
// price dari itemTrading.getPrices; change/volume/spark dari bursa_candles (1H).
// volume24h = omzet (money) dari candle, BUKAN quantity — jangan dikali price lagi.
import { callCommunity } from '../_shared/community';
import { batchApi2, callApi2OrCommunity, getOwnerToken } from '../_shared/api2';
import { getSupabaseCreds, sbSelect } from '../_shared/supabase';
import { isValidItemCode, REMOVED_ITEM_CODES } from '../_shared/candles';

const ALLOWED_ORIGINS = [
  'https://www.warera-companion.web.id',
  'http://localhost:5173',
  'http://localhost:3000',
];

const CACHE_TTL_SECONDS = 120;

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

// % rolling: candle terakhir vs candle ~windowSeconds lalu.
function rollingChange(sorted: { t: number; close: number }[], windowSeconds: number): number | null {  if (sorted.length < 2) return null;
  const last = sorted[sorted.length - 1];
  if (!(last.close > 0)) return null;
  const cutoff = last.t - windowSeconds;
  let idx = sorted.findIndex((c) => c.t >= cutoff);
  if (idx === -1) idx = 0;
  if (sorted[idx] && sorted[idx].t === last.t && idx > 0) idx -= 1;
  const base = sorted[idx] ?? sorted[0];
  if (!(base.close > 0) || base.t === last.t) return null;
  return ((last.close - base.close) / base.close) * 100;
}

export const onRequestOptions: PagesFunction = async ({ request }) =>
  new Response(null, { status: 204, headers: getCorsHeaders(request) });

export const onRequestGet: PagesFunction = async (context) => {
  const { request } = context;
  const waitUntil = (context as any)?.waitUntil;
  const headers = getCorsHeaders(request);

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
    const cacheKey = new URL(base);
    cacheKey.pathname = '/__tracker_market_overview/all';
    if (!new URL(request.url).searchParams.has('_')) {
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

    // 2 batch request ala game client: [prices] lalu [topOrders semua item].
    // Fallback per-call bila batch gagal total.
    const batchKey = getOwnerToken((context as any)?.env || {});
    let priceJson = (await batchApi2([{ procedure: 'itemTrading.getPrices', input: {} }], batchKey, 10000))[0];
    if (!priceJson) {
      try {
        priceJson = await callCommunity('itemTrading.getPrices', {}, 8000);
      } catch {
        priceJson = null;
      }
    }
    const priceMap: Record<string, any> = priceJson?.result?.data ?? {};
    const codes = Object.keys(priceMap)
      .filter((code) => isValidItemCode(code) && !REMOVED_ITEM_CODES.has(code))
      .sort();
    const priceOf = (code: string): number => {
      const v = priceMap[code] ?? priceMap[code.toLowerCase()];
      return typeof v === 'number' ? v : toNum((v as any)?.price ?? (v as any)?.avg ?? (v as any)?.value);
    };
    // Pool concurrency: timer timeout jalan saat request benar-benar dieksekusi.
    // (Bukan 31 paralel sekaligus — hemat subrequest & koneksi CF.)
    async function pool<T, R>(arr: T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
      const out = new Array<R>(arr.length);
      let i = 0;
      const workers = Array.from(
        { length: Math.max(1, Math.min(size, arr.length)) },
        async () => {
          while (i < arr.length) {
            const k = i++;
            try {
              out[k] = await fn(arr[k]);
            } catch {
              out[k] = undefined as unknown as R;
            }
          }
        },
      );
      await Promise.all(workers);
      return out;
    }
    // topOrders paralel terbatas (limit 50 cukup buat kartu; book penuh di item-detail).
    const tops: any[] = await pool(codes, 6, (code) =>
      callApi2OrCommunity('tradingOrder.getTopOrders', { itemCode: code, limit: 50 }, batchKey, 8000).catch(() => null),
    );
    const failedTops = tops.filter((t) => !t).length;
    if (failedTops > 0) console.error(`[market-overview] topOrders gagal ${failedTops}/${codes.length}`);

    // 1 query candles SEMUA item (in.(...)), kelompokkan di server.
    // (30 query -> 1: hemat subrequest CF, obat utama pending.)
    const since = new Date(Date.now() - 7 * 86400000).toISOString();
    let candleRows: any[] = [];
    try {
      candleRows = await sbSelect(
        creds,
        'bursa_candles',
        `item_code=in.(${codes.join(',')})&tf=eq.1h&bucket_start=gte.${encodeURIComponent(since)}&select=item_code,bucket_start,close,volume&order=bucket_start.asc&limit=6000`,
      ).catch(() => []);
    } catch (e: any) {
      console.error('[market-overview] candles gagal:', e?.message || e);
      candleRows = [];
    }
    const candlesByItem = new Map<string, any[]>();
    for (const r of Array.isArray(candleRows) ? candleRows : []) {
      const k = String((r as any)?.item_code || '');
      if (!k) continue;
      const arr = candlesByItem.get(k);
      if (arr) arr.push(r);
      else candlesByItem.set(k, [r]);
    }
    const summarizeOrders = (orders: any[]) => {
      let qty = 0;
      let value = 0;
      for (const order of Array.isArray(orders) ? orders : []) {
        const price = toNum(order?.price);
        const quantity = toNum(order?.quantity);
        if (!(price > 0) || !(quantity > 0)) continue;
        qty += quantity;
        value += price * quantity;
      }
      return { count: Array.isArray(orders) ? orders.length : 0, qty, value };
    };
    const items = codes.map((code, idx) => {
      const price = priceOf(code);
      const topJson = tops[idx] || null;
      const empty = (extra = {}) => ({
        itemCode: code, price, change24h: null, change7d: null, volume24h: 0,
        spark: [] as number[], topBuy: null as null | { price: number; qty: number },
        topSell: null as null | { price: number; qty: number },
        bookBuy: [] as { price: number; quantity: number }[],
        bookSell: [] as { price: number; quantity: number }[],
        buyOrderCount: 0, buyQty: 0, buyValue: 0,
        sellOrderCount: 0, sellQty: 0, sellValue: 0,
        ...extra,
      });
      const rows = candlesByItem.get(code) || candlesByItem.get(code.toLowerCase()) || [];
      const topData = topJson?.result?.data;
      const rawBuy = Array.isArray(topData?.buyOrders) ? topData.buyOrders : [];
      const rawSell = Array.isArray(topData?.sellOrders) ? topData.sellOrders : [];
      const bookBuy = aggregateLevels(rawBuy);
      const bookSell = aggregateLevels(rawSell);
      const buySummary = summarizeOrders(rawBuy);
      const sellSummary = summarizeOrders(rawSell);
      const best = (levels: { price: number; quantity: number }[], desc: boolean) => {
        if (levels.length === 0) return null;
        const s = [...levels].sort((a, b) => (desc ? b.price - a.price : a.price - b.price));
        return { price: s[0].price, qty: s[0].quantity };
      };
      const orderExtra = {
        topBuy: best(bookBuy, true),
        topSell: best(bookSell, false),
        bookBuy,
        bookSell,
        buyOrderCount: buySummary.count,
        buyQty: buySummary.qty,
        buyValue: buySummary.value,
        sellOrderCount: sellSummary.count,
        sellQty: sellSummary.qty,
        sellValue: sellSummary.value,
      };
      const sorted = (Array.isArray(rows) ? rows : [])
        .map((r: any) => ({
          t: Math.floor(new Date(r.bucket_start).getTime() / 1000),
          close: toNum(r.close),
          volume: toNum(r.volume),
        }))
        .filter((c) => c.t > 0 && c.close > 0);
      if (sorted.length === 0) {
        return empty(orderExtra);
      }
      const lastT = sorted[sorted.length - 1].t;
      let volume24h = 0;
      for (const c of sorted) if (c.t >= lastT - 24 * 3600) volume24h += c.volume;
      return {
        itemCode: code,
        price,
        change24h: rollingChange(sorted, 24 * 3600),
        change7d: rollingChange(sorted, 7 * 24 * 3600),
        volume24h,
        spark: sorted.slice(-24).map((c) => c.close),
        ...orderExtra,
      };
    });

    // Jangan cache hasil yang banyak gagal: TTL pendek bila >3 topOrders null.
    const cacheTtl = failedTops > 3 ? 10 : CACHE_TTL_SECONDS;
    const payload = { success: true, data: { count: items.length, items, fetchedAt: new Date().toISOString() } };
    try {
      const p = cache.put(
        cacheKey,
        new Response(JSON.stringify(payload), {
          headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}, s-maxage=${cacheTtl}` },
        }),
      );
      if (waitUntil) waitUntil(p);
      else await p;
    } catch {
      // abaikan
    }
    return Response.json(payload, { headers: { 'Content-Type': 'application/json', ...headers } });
  } catch (err: any) {
    console.error('[CF Market Overview Error]', err);
    return Response.json({ success: false, error: 'Gagal mengambil overview pasar' }, { status: 502, headers });
  }
};
