// functions/api/tracker/trading-ingest.ts
// Cloudflare Pages Function: ingest transaksi trading (bursa produk) per negara
// sejak tanggal awal (default 1 Okt 2026) ke tabel trading_tx — kumulatif,
// tanpa bucket mingguan/harian. P&L dihitung belakangan murni dari tabel.
//
// GET /api/tracker/trading-ingest?countryId=&from=2026-10-01&cursor=&pages=25
// Sisi: is_buy bila buyerCountryId == negara; is_sell bila sellerCountryId ==
// negara ATAU seller terdaftar di peta seller_country milik sendiri.
// Seller tak dikenal di-resolve via user.getUserLite (budget) — sisanya
// dilewati chunk ini (ketemu lagi di run berikut via mapping yang tumbuh).
import { callCommunity } from '../_shared/community';
import { callApi2OrCommunity } from '../_shared/api2';
import { getSupabaseCreds, sbSelect, sbUpsert, sbUpsertNew } from '../_shared/supabase';

const ALLOWED_ORIGINS = [
  'https://www.warera-companion.web.id',
  'http://localhost:5173',
  'http://localhost:3000',
];

const DEFAULT_COUNTRY_ID = '6813b6d546e731854c7ac829'; // Indonesia
const DEFAULT_FROM = '2026-10-01';
const DEFAULT_PAGES = 25;
const MAX_PAGES = 40;
const RESOLVE_BUDGET = 15;
const USER_CACHE_TTL_SECONDS = 60 * 60 * 24;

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

function userCacheUrl(uid: string): URL {
  const safe = uid.replace(/[^a-zA-Z0-9_-]/g, '_');
  return new URL(`https://cache.internal/__tracker_user_cache/${safe}`);
}

export const onRequestOptions: PagesFunction = async ({ request }) =>
  new Response(null, { status: 204, headers: getCorsHeaders(request) });

export const onRequestGet: PagesFunction = async (context) => {
  const { request } = context;
  const waitUntil = (context as any)?.waitUntil;
  const headers = getCorsHeaders(request);
  const url = new URL(request.url);
  const countryId = url.searchParams.get('countryId') || DEFAULT_COUNTRY_ID;
  const fromParam = url.searchParams.get('from') || DEFAULT_FROM;
  const fromMs = /^\d{4}-\d{2}-\d{2}$/.test(fromParam)
    ? new Date(`${fromParam}T00:00:00.000Z`).getTime()
    : new Date(`${DEFAULT_FROM}T00:00:00.000Z`).getTime();
  const pages = Math.max(1, Math.min(MAX_PAGES, Number(url.searchParams.get('pages')) || DEFAULT_PAGES));
  let cursor: string | null = url.searchParams.get('cursor') || null;
  const forceFull = url.searchParams.has('_');

  const creds = getSupabaseCreds((context as any)?.env || {});
  const PAGE_ENV = (context as any)?.env || {}; // owner token (transaksi ber-key)
  if (!creds) {
    return Response.json(
      { success: false, error: 'Supabase belum dikonfigurasi (SUPABASE_URL / SUPABASE_SERVICE_KEY)' },
      { status: 500, headers },
    );
  }

  try {
    const cache = caches.default;
    const nowIso = new Date().toISOString();

    // Delta-stop: berhenti di data terbaru tersimpan (kecuali force).
    let stopMs = fromMs;
    if (!forceFull) {
      try {
        const latest: any[] = await sbSelect(
          creds,
          'trading_tx',
          `country_id=eq.${countryId}&select=created_at&order=created_at.desc&limit=1`,
        );
        const lt = latest[0]?.created_at ? new Date(latest[0].created_at).getTime() : 0;
        if (lt > stopMs) stopMs = lt - 60000;
      } catch {
        // tabel belum ada -> backfill penuh
      }
    }

    // Peta seller milik sendiri (tumbuh bersama tax ingest — dipakai ulang).
    const mapRows: any[] = await sbSelect(
      creds,
      'seller_country',
      `select=seller_id,country_id,username`,
    ).catch(() => []);
    const sellerCountry = new Map<string, string>();
    const sellerNames = new Map<string, string>();
    for (const r of mapRows) {
      sellerCountry.set(String(r.seller_id), String(r.country_id));
      if (String(r.country_id) === countryId) sellerNames.set(String(r.seller_id), String(r.username || ''));
    }

    let done = false;
    let scanned = 0;
    const raws: { tx: any; t: number; money: number; qty: number }[] = [];
    for (let page = 0; page < pages; page++) {
      const input: Record<string, any> = { countryId, transactionType: 'trading', limit: 100 };
      if (cursor) input.cursor = cursor;
      let json: any = null;
      try {
        json = await callApi2OrCommunity('transaction.getPaginatedTransactions', input, PAGE_ENV, 8000);
      } catch {
        json = null;
      }
      if (!json) break;
      const data = json?.result?.data;
      const items = Array.isArray(data?.items) ? data.items : [];
      if (items.length === 0) {
        if (!data?.nextCursor) done = true;
        else cursor = data.nextCursor;
        if (done) break;
        continue;
      }
      let stopChunk = false;
      for (const tx of items) {
        const t = new Date(tx?.createdAt || 0).getTime();
        if (!Number.isFinite(t)) continue;
        if (t < stopMs) {
          done = true;
          stopChunk = true;
          break;
        }
        scanned++;
        raws.push({
          tx,
          t,
          money: toNumber(tx?.money),
          qty: toNumber(tx?.quantity),
        });
      }
      if (stopChunk) break;
      cursor = data?.nextCursor || null;
      if (!cursor) {
        done = true;
        break;
      }
    }

    // Resolve seller yang negaranya belum dikenal (budget; sisanya next run).
    const needResolve = [...new Set(
      raws
        .map((r) => String(r.tx?.sellerId || ''))
        .filter((sid) => sid && !sellerCountry.has(sid)),
    )].slice(0, RESOLVE_BUDGET);
    for (const sid of needResolve) {
      try {
        const json = await callCommunity('user.getUserLite', { userId: sid }, 5000);
        const u = json?.result?.data;
        const entry = u?.country || u?.username
          ? { country: String(u?.country || ''), username: String(u?.username || '') }
          : null;
        if (entry) {
          const p = cache.put(
            userCacheUrl(sid),
            new Response(JSON.stringify({ username: entry.username, avatarUrl: u?.avatarUrl || '' }), {
              headers: {
                'Content-Type': 'application/json',
                'Cache-Control': `public, max-age=${USER_CACHE_TTL_SECONDS}, s-maxage=${USER_CACHE_TTL_SECONDS}`,
              },
            }),
          );
          if (waitUntil) waitUntil(p);
          else await p;
        }
        if (entry && entry.country) {
          sellerCountry.set(sid, entry.country);
          if (entry.country === countryId) sellerNames.set(sid, entry.username);
          await sbUpsert(
            creds,
            'seller_country',
            [{
              seller_id: sid,
              country_id: entry.country,
              username: entry.username,
              source: 'api',
              verified_at: nowIso,
              updated_at: nowIso,
            }],
            'seller_id',
          ).catch(() => null);
        }
      } catch {
        // lanjut seller berikutnya
      }
    }

    // Partisi sisi relatif terhadap negara yang di-track.
    const rows: Record<string, any>[] = [];
    let skipped = 0;
    for (const r of raws) {
      const buyerC = String(r.tx?.buyerCountryId || '');
      const sellerC = String(r.tx?.sellerCountryId || '') || sellerCountry.get(String(r.tx?.sellerId || '')) || '';
      const isBuy = buyerC === countryId;
      const isSell = sellerC === countryId;
      if (!isBuy && !isSell) {
        skipped++;
        continue;
      }
      rows.push({
        tx_id: String(r.tx?._id || ''),
        country_id: countryId,
        item_code: String(r.tx?.itemCode || ''),
        money: r.money,
        quantity: r.qty,
        unit_price: r.qty > 0 ? r.money / r.qty : 0,
        buyer_id: String(r.tx?.buyerId || ''),
        seller_id: String(r.tx?.sellerId || ''),
        buyer_country_id: buyerC,
        seller_country_id: sellerC,
        is_buy: isBuy,
        is_sell: isSell,
        created_at: new Date(r.t).toISOString(),
        inserted_at: nowIso,
      });
    }

    const inserted = await sbUpsertNew(creds, 'trading_tx', rows, 'tx_id').catch(() => []);

    return Response.json(
      {
        success: true,
        data: {
          countryId,
          from: fromParam,
          done,
          nextCursor: done ? null : cursor,
          scanned,
          newRows: (inserted || []).length,
          skipped,
          resolved: needResolve.length,
          fetchedAt: nowIso,
        },
      },
      { headers },
    );
  } catch (err: any) {
    console.error('[CF Trading Ingest Error]', err);
    return Response.json({ success: false, error: 'Gagal ingest trading' }, { status: 502, headers });
  }
};
