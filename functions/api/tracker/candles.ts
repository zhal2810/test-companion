// functions/api/tracker/candles.ts
// Cloudflare Pages Function: candle Bursa buatan sendiri (pengganti Pulse).
//
// GET /api/tracker/candles?itemCode=fish&tf=week  -> 1H x 7 hari (168)
// GET /api/tracker/candles?itemCode=fish&tf=month -> 1H x 30 hari (720)
// Respons { candles: [{time, open, high, low, close, volume}] } — IDENTIK
// format Pulse sehingga chart existing jalan tanpa diubah.
import { getSupabaseCreds, sbSelect } from '../_shared/supabase';
import { isValidItemCode, tfSpec } from '../_shared/candles';

const ALLOWED_ORIGINS = [
  'https://www.warera-companion.web.id',
  'http://localhost:5173',
  'http://localhost:3000',
];

const CACHE_TTL_SECONDS = 300; // 5 menit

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
  const url = new URL(request.url);
  const itemCode = (url.searchParams.get('itemCode') || '').trim();
  // Range request (week|month) dipakai untuk cache key & echo payload — tf DB
  // selalu '1h' sekarang, jadi slug cache harus berbasis range, bukan tf.
  const range = (url.searchParams.get('tf') || 'week').toLowerCase() === 'month' ? 'month' : 'week';
  const { tf, days } = tfSpec(range);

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
    const slug = `candles:${itemCode}:${range}`.replace(/[^a-zA-Z0-9:_-]/g, '_');
    const cacheKey = new URL(base);
    cacheKey.pathname = `/__tracker_candles/${slug}`;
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

    const since = new Date(Date.now() - days * 86400000).toISOString();
    const rows: any[] = await sbSelect(
      creds,
      'bursa_candles',
      `item_code=eq.${itemCode}&tf=eq.${tf}&bucket_start=gte.${encodeURIComponent(since)}&select=bucket_start,open,high,low,close,volume,tx_count&order=bucket_start.asc&limit=1000`,
    ).catch(() => []);

    const candles = rows
      .map((r: any) => ({
        time: Math.floor(new Date(r.bucket_start).getTime() / 1000),
        open: Number(r.open) || 0,
        high: Number(r.high) || 0,
        low: Number(r.low) || 0,
        close: Number(r.close) || 0,
        volume: Number(r.volume) || 0,
      }))
      .filter((c) => c.time > 0 && c.close > 0);

    const payload = {
      success: candles.length > 0,
      data: { itemCode, tf: range, count: candles.length, candles },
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
    console.error('[CF Tracker Candles Error]', err);
    return Response.json({ success: false, error: 'Gagal mengambil candle' }, { status: 502, headers });
  }
};
