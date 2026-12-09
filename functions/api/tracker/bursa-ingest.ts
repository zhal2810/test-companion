// functions/api/tracker/bursa-ingest.ts
// Cloudflare Pages Function: ingest transaksi Bursa (trading) per item,
// langsung dilipat jadi candle (bursa_candles). Mentah tidak disimpan.
//
// GET /api/tracker/bursa-ingest -> { items: [...] } (daftar item dari getPrices)
// GET /api/tracker/bursa-ingest?itemCode=fish&pages=10 -> chunk ingest:
//   paginasi newest-first, early-stop di frontier tersimpan (overlap 60 dtk,
//   dedupe alami via merge per-bucket). Frontend/cron poll per item sampai done.
import { callCommunity } from '../_shared/community';
import { callApi2OrCommunity } from '../_shared/api2';
import { getSupabaseCreds, sbSelect, sbUpsert, sbUpsertNew } from '../_shared/supabase';
import {
  BURSA_ITEMS_FALLBACK,
  CandleRow,
  CandleTF,
  CandleTx,
  bucketStartMs,
  isValidItemCode,
  mergeTxIntoRow,
} from '../_shared/candles';

const ALLOWED_ORIGINS = [
  'https://www.warera-companion.web.id',
  'http://localhost:5173',
  'http://localhost:3000',
];

const DEFAULT_PAGES = 10;
const MAX_PAGES = 30;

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
  const headers = getCorsHeaders(request);
  const url = new URL(request.url);
  const itemCode = (url.searchParams.get('itemCode') || '').trim();
  const pages = Math.max(1, Math.min(MAX_PAGES, Number(url.searchParams.get('pages')) || DEFAULT_PAGES));

  const creds = getSupabaseCreds((context as any)?.env || {});
  const PAGE_ENV = (context as any)?.env || {}; // owner token (transaksi ber-key)
  if (!creds) {
    return Response.json(
      { success: false, error: 'Supabase belum dikonfigurasi (SUPABASE_URL / SUPABASE_SERVICE_KEY)' },
      { status: 500, headers },
    );
  }

  try {
    // Tanpa itemCode: kembalikan daftar item Bursa (live dari getPrices).
    if (!itemCode) {
      let items = BURSA_ITEMS_FALLBACK;
      try {
        const pj = await callCommunity('itemTrading.getPrices', {}, 6000);
        const data = pj?.result?.data ?? {};
        const keys = Object.keys(data).filter(isValidItemCode);
        if (keys.length > 0) items = keys.sort();
      } catch {
        // fallback statis
      }
      if (items.length > 0) {
        await sbUpsertNew(
          creds,
          'bursa_frontier',
          items.map((item_code) => ({ item_code })),
          'item_code',
        ).catch(() => null);
      }
      return Response.json({ success: true, data: { items } }, { headers });
    }

    if (!isValidItemCode(itemCode)) {
      return Response.json({ success: false, error: 'itemCode tidak valid' }, { status: 400, headers });
    }

    const nowIso = new Date().toISOString();
    let frontier: any = null;
    try {
      const rows: any[] = await sbSelect(
        creds,
        'bursa_frontier',
        `item_code=eq.${itemCode}&select=newest_seen_at,updated_at`,
      );
      frontier = rows[0] || null;
    } catch {
      frontier = null;
    }
    const stopAt = frontier?.newest_seen_at
      ? new Date(frontier.newest_seen_at).getTime()
      : 0;
    // Cursor eksplisit = lanjutan backfill mundur: abaikan frontier (semua
    // data di posisi cursor memang lebih tua dari frontier). Tanpa cursor =
    // mode delta: berhenti saat menyentuh zona sudah tersimpan.

    // Kumpulkan tx chunk ini.
    const txs: CandleTx[] = [];
    const resumeCursor = url.searchParams.get('cursor') || null;
    let cursor: string | null = resumeCursor;
    let done = false;
    let scanned = 0;
    let oldestSeen: string | null = null;
    for (let page = 0; page < pages; page++) {
      const input: Record<string, any> = { itemCode, transactionType: 'trading', limit: 100 };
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
        oldestSeen = oldestSeen && new Date(oldestSeen).getTime() < t ? oldestSeen : new Date(t).toISOString();
        if (!resumeCursor && stopAt && t <= stopAt) {
          stopChunk = true;
          break;
        }
        scanned++;
        const money = Number(tx?.money) || 0;
        const qty = Number(tx?.quantity) || 0;
        if (!(money > 0) || !(qty > 0)) continue;
        txs.push({ t, price: money / qty, money });
      }
      if (stopChunk) break;
      cursor = data?.nextCursor || null;
      if (!cursor) {
        done = true;
        break;
      }
    }

    // Lipat ke bucket 1h + 12h (baca existing sekaligus, merge, upsert).
    const tfs: CandleTF[] = ['1h', '12h'];
    let bucketsTouched = 0;
    let writeError: string | null = null;
    if (txs.length > 0) {
      const minT = Math.min(...txs.map((x) => x.t));
      const rangeStart = new Date(Math.min(minT, Date.now() - 32 * 86400000)).toISOString();
      const existing: CandleRow[] = [];
      for (const tf of tfs) {
        const rows: any[] = await sbSelect(
          creds,
          'bursa_candles',
          `item_code=eq.${itemCode}&tf=eq.${tf}&bucket_start=gte.${encodeURIComponent(rangeStart)}&select=item_code,tf,bucket_start,open,high,low,close,volume,tx_count,open_time,close_time&order=bucket_start.asc&limit=2000`,
        ).catch(() => []);
        for (const r of rows) existing.push(r as CandleRow);
      }
      const byKey = new Map<string, CandleRow>();
      // Normalisasi bucket_start DB ke ISO (.000Z): PostgREST mengembalikan
      // timestamptz sebagai "+00:00" sedangkan key hitungan memakai .toISOString().
      // Tanpa ini merge TIDAK PERNAH kena row existing -> batch upsert berisi
      // duplikat instant yang sama -> "ON CONFLICT DO UPDATE cannot affect row
      // a second time" -> write gagal total tapi dibungkam catch (bug Okt 2026).
      for (const r of existing) {
        byKey.set(`${r.tf}|${new Date(r.bucket_start).toISOString()}`, r);
      }
      for (const tx of txs) {
        for (const tf of tfs) {
          const bStart = new Date(bucketStartMs(tx.t, tf)).toISOString();
          const key = `${tf}|${bStart}`;
          const merged = mergeTxIntoRow(itemCode, tf, bStart, byKey.get(key) || null, tx, nowIso);
          byKey.set(key, merged);
        }
      }
      const toUpsert = [...byKey.values()];
      // Hanya upsert yang tersentuh chunk ini (bandingkan sederhana: semua
      // yang waktunya >= tx tertua chunk — deviasi kecil dapat diterima).
      const touched = toUpsert.filter(
        (r) => new Date(r.bucket_start).getTime() >= bucketStartMs(minT, r.tf as CandleTF),
      );
      if (touched.length > 0) {
        // JANGAN bungkam error write: kegagalan di sini harus terlihat di respons
        // (dulu .catch(()=>null) bikin endpoint lapor sukses padahal candle tak tersimpan).
        try {
          await sbUpsert(creds, 'bursa_candles', touched, 'item_code,tf,bucket_start');
          bucketsTouched = touched.length;
        } catch (e: any) {
          bucketsTouched = 0;
          writeError = e?.message || String(e);
        }
      }
      const newest = Math.max(...txs.map((x) => x.t));
      await sbUpsert(
        creds,
        'bursa_frontier',
        [{ item_code: itemCode, newest_seen_at: new Date(newest).toISOString(), updated_at: nowIso }],
        'item_code',
      ).catch(() => null);
    } else if (done) {
      // Item tanpa histori sama sekali — tandai frontier now agar tidak di-scan ulang penuh.
      await sbUpsert(
        creds,
        'bursa_frontier',
        [{ item_code: itemCode, newest_seen_at: nowIso, updated_at: nowIso }],
        'item_code',
      ).catch(() => null);
    }

    return Response.json(
      {
        success: true,
        data: {
          itemCode,
          done,
          nextCursor: done ? null : cursor,
          scanned,
          newTx: txs.length,
          bucketsTouched,
          oldestSeen,
          fetchedAt: nowIso,
          ...(writeError ? { writeError } : {}),
        },
      },
      { headers },
    );
  } catch (err: any) {
    console.error('[CF Bursa Ingest Error]', err);
    return Response.json({ success: false, error: 'Gagal ingest bursa' }, { status: 502, headers });
  }
};
