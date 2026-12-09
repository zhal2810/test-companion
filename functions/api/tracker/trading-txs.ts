// functions/api/tracker/trading-txs.ts
// Cloudflare Pages Function: semua transaksi trading (mentah) untuk FIFO
// client-side via src/utils/fifo.ts. Stok awal = 0 (jual tanpa beli di
// window diabaikan); yang belum laku tidak dihitung profit.
//
// GET /api/tracker/trading-txs?countryId=&from=2026-10-01
import { getSupabaseCreds, sbSelect } from '../_shared/supabase';
import { currentMonday, weekRangeUTC, isValidWeekStart } from '../_shared/week';

const ALLOWED_ORIGINS = [
  'https://www.warera-companion.web.id',
  'http://localhost:5173',
  'http://localhost:3000',
];

const DEFAULT_COUNTRY_ID = '6813b6d546e731854c7ac829'; // Indonesia
const DEFAULT_FROM = '2026-10-01';
const CACHE_TTL_SECONDS = 300;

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
  const weekParam = url.searchParams.get('weekStart') || '';
  const weekStart = weekParam && isValidWeekStart(weekParam) ? weekParam : currentMonday();
  const { start: weekStartDate, end: weekEndDate } = weekRangeUTC(weekStart);
  const from = weekStartDate.toISOString();
  const to = weekEndDate.toISOString();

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
    const slug = `tradetxs:${countryId}:${weekStart}`.replace(/[^a-zA-Z0-9:_-]/g, '_');
    const cacheKey = new URL(base);
    cacheKey.pathname = `/__tracker_tradetxs/${slug}`;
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

    const txs: any[] = [];
    for (let off = 0; off < 50000; off += 1000) {
      const page: any[] = await sbSelect(
        creds,
        'trading_tx',
        `country_id=eq.${countryId}&created_at=gte.${from}&created_at=lt.${to}&select=item_code,money,quantity,is_buy,is_sell,created_at&order=created_at.asc&limit=1000&offset=${off}`,
      ).catch(() => []);
      for (const r of page) {
        const qty = toNumber(r.quantity);
        const money = toNumber(r.money);
        if (!(qty > 0) || !(money > 0)) continue;
        // Domestik (buy+sell): pecah jadi dua sisi agar FIFO benar.
        if (r.is_buy) txs.push({ item: String(r.item_code || ''), side: 'buy', qty, price: money / qty, at: r.created_at });
        if (r.is_sell) txs.push({ item: String(r.item_code || ''), side: 'sell', qty, price: money / qty, at: r.created_at });
      }
      if (page.length < 1000) break;
    }
    // Urut kronologis (FIFO butuh urutan waktu).
    txs.sort((a, b) => String(a.at).localeCompare(String(b.at)));

    const out = txs;

    const payload = { success: true, data: { countryId, from, count: out.length, txs: out, fetchedAt: new Date().toISOString() } };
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
    console.error('[CF Trading TXs Error]', err);
    return Response.json({ success: false, error: 'Gagal mengambil transaksi' }, { status: 502, headers });
  }
};
