// functions/api/tracker/trading-pnl.ts
// Cloudflare Pages Function: baca P&L trading kumulatif dari trading_tx.
// Instan (tanpa paginasi API) — ingest dilakukan terpisah via trading-ingest.
//
// GET /api/tracker/trading-pnl?countryId=&from=2026-10-01
import { callCommunity } from '../_shared/community';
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
const USER_CACHE_TTL_SECONDS = 60 * 60 * 24;

function userCacheUrl(uid: string): URL {
  const safe = uid.replace(/[^a-zA-Z0-9_-]/g, '_');
  return new URL(`https://cache.internal/__tracker_user_cache/${safe}`);
}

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
    const slug = `tradepnl:${countryId}:${weekStart}`.replace(/[^a-zA-Z0-9:_-]/g, '_');
    const cacheKey = new URL(base);
    cacheKey.pathname = `/__tracker_tradepnl/${slug}`;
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

    // PostgREST cap 1000 baris/respons -> paginasi offset sampai habis.
    const rows: any[] = [];
    for (let off = 0; off < 50000; off += 1000) {
      const page: any[] = await sbSelect(
        creds,
        'trading_tx',
        `country_id=eq.${countryId}&created_at=gte.${from}&created_at=lt.${to}&select=item_code,money,is_buy,is_sell,created_at&order=created_at.asc&limit=1000&offset=${off}`,
      ).catch(() => []);
      rows.push(...page);
      if (page.length < 1000) break;
    }

    let totalBuy = 0;
    let totalSell = 0;
    let buyCount = 0;
    let sellCount = 0;
    const byItem = new Map<string, { buy: number; sell: number; tx: number }>();
    for (const r of rows) {
      const money = toNumber(r.money);
      const code = String(r.item_code || '');
      if (r.is_buy) {
        totalBuy += money;
        buyCount++;
      }
      if (r.is_sell) {
        totalSell += money;
        sellCount++;
      }
      if (code) {
        let e = byItem.get(code);
        if (!e) {
          e = { buy: 0, sell: 0, tx: 0 };
          byItem.set(code, e);
        }
        if (r.is_buy) e.buy += money;
        if (r.is_sell) e.sell += money;
        e.tx++;
      }
    }

    const items = [...byItem.entries()]
      .map(([itemCode, e]) => ({ itemCode, ...e, net: e.sell - e.buy }))
      .sort((a, b) => b.buy + b.sell - (a.buy + a.sell));

    const recent: any[] = await sbSelect(
      creds,
      'trading_tx',
      `country_id=eq.${countryId}&created_at=gte.${from}&created_at=lt.${to}&select=item_code,money,quantity,unit_price,is_buy,is_sell,buyer_id,seller_id,created_at&order=created_at.desc&limit=30`,
    ).catch(() => []);

    // Nama lawan (cache dulu semua; resolve maksimal 12 yang miss).
    const partyIds = [...new Set(
      recent.flatMap((r: any) => [r.is_buy ? String(r.seller_id || '') : String(r.buyer_id || '')]).filter(Boolean),
    )].slice(0, 25);
    const partyNames = new Map<string, string>();
    const partyMiss: string[] = [];
    try {
      const cache = caches.default;
      for (const pid of partyIds) {
        try {
          const hit = await cache.match(userCacheUrl(pid));
          if (hit) {
            const j = (await hit.json()) as { username?: string };
            if (j?.username) {
              partyNames.set(pid, j.username);
              continue;
            }
          }
        } catch { /* miss */ }
        partyMiss.push(pid);
      }
    } catch { /* tanpa cache */ }
    for (const pid of partyMiss.slice(0, 12)) {
      try {
        const json = await callCommunity('user.getUserLite', { userId: pid }, 5000);
        const u = json?.result?.data;
        if (u?.username) {
          partyNames.set(pid, String(u.username));
          try {
            await caches.default.put(
              userCacheUrl(pid),
              new Response(JSON.stringify({ username: String(u.username), avatarUrl: u?.avatarUrl || '' }), {
                headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${USER_CACHE_TTL_SECONDS}, s-maxage=${USER_CACHE_TTL_SECONDS}` },
              }),
            );
          } catch { /* abaikan */ }
        }
      } catch { /* abaikan */ }
    }

    const payload = {
      success: true,
      data: {
        countryId,
        from: weekStart,
        to: weekEndDate.toISOString().slice(0, 10),
        fetchedAt: new Date().toISOString(),
        totalBuy,
        buyCount,
        totalSell,
        sellCount,
        net: totalSell - totalBuy,
        txCount: rows.length,
        items,
        recent: recent.map((r: any) => {
          const pid = r.is_buy ? String(r.seller_id || '') : String(r.buyer_id || '');
          return {
            itemCode: r.item_code,
            money: toNumber(r.money),
            quantity: toNumber(r.quantity),
            unitPrice: toNumber(r.unit_price),
            side: r.is_sell && r.is_buy ? 'both' : r.is_sell ? 'sell' : 'buy',
            counterpartyId: pid,
            counterpartyName: partyNames.get(pid) || '',
            at: r.created_at,
          };
        }),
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
    console.error('[CF Trading PnL Error]', err);
    return Response.json({ success: false, error: 'Gagal mengambil P&L trading' }, { status: 502, headers });
  }
};
