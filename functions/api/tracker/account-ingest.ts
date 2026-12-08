// functions/api/tracker/account-ingest.ts
// Cloudflare Pages Function: ingest riwayat transaksi per akun (userId)
// ke tabel account_tx — semua tipe (trading, itemMarket, wage, donation,
// openCase, ...). Delta-stop dari created_at terbaru tersimpan per user,
// kecuali force (?_).
//
// GET /api/tracker/account-ingest?userId=&cursor=&pages=25
// Catatan: pemanggil harus menyertakan token user (X-API-Key) karena
// prosedur transaction.getPaginatedTransactions {userId} butuh auth user.
import { callCommunity } from '../_shared/community';
import { callApi2OrCommunity } from '../_shared/api2';
import { getSupabaseCreds, sbSelect, sbUpsertNew } from '../_shared/supabase';

const ALLOWED_ORIGINS = [
  'https://www.warera-companion.web.id',
  'http://localhost:5173',
  'http://localhost:3000',
];

const DEFAULT_PAGES = 25;
const MAX_PAGES = 40;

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
  const headers = getCorsHeaders(request);
  const url = new URL(request.url);
  const userId = String(url.searchParams.get('userId') || '').trim();
  const pages = Math.max(1, Math.min(MAX_PAGES, Number(url.searchParams.get('pages')) || DEFAULT_PAGES));
  let cursor: string | null = url.searchParams.get('cursor') || null;
  const forceFull = url.searchParams.has('_');
  // stopAt (ms epoch, opsional): setop backfill saat menyentuh tx lebih tua
  // dari ini — dipakai tab Akun sesuai tombol periode (1/7/30 hari).
  const stopAtParam = Number(url.searchParams.get('stopAt') || 0) || 0;

  if (!userId) {
    return Response.json({ success: false, error: 'userId wajib diisi' }, { status: 400, headers });
  }

  const creds = getSupabaseCreds((context as any)?.env || {});
  const PAGE_ENV = (context as any)?.env || {}; // owner token (transaksi ber-key)
  if (!creds) {
    return Response.json(
      { success: false, error: 'Supabase belum dikonfigurasi (SUPABASE_URL / SUPABASE_SERVICE_KEY)' },
      { status: 500, headers },
    );
  }

  try {
    const nowIso = new Date().toISOString();

    // Delta-stop: berhenti saat menyentuh data terbaru tersimpan (kecuali force).
    let stopMs = 0;
    if (!forceFull) {
      try {
        const latest: any[] = await sbSelect(
          creds,
          'account_tx',
          `user_id=eq.${encodeURIComponent(userId)}&select=created_at&order=created_at.desc&limit=1`,
        );
        const lt = latest[0]?.created_at ? new Date(latest[0].created_at).getTime() : 0;
        if (lt > 0) stopMs = lt - 60000;
      } catch {
        // tabel belum ada -> backfill penuh
      }
    }
    // Batas periode (jangan mundur lebih jauh dari yang diminta).
    if (stopAtParam > stopMs) stopMs = stopAtParam;

    let done = false;
    let scanned = 0;
    const raws: any[] = [];
    for (let page = 0; page < pages; page++) {
      const input: Record<string, any> = { userId, limit: 100 };
      if (cursor) input.cursor = cursor;
      let json: any = null;
      try {
        json = await callApi2OrCommunity('transaction.getPaginatedTransactions', input, PAGE_ENV, 10000);
      } catch {
        json = null;
      }
      if (!json) break;
      const data = json?.result?.data;
      // API kadang {items,nextCursor}, kadang array langsung.
      const items = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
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
        if (stopMs && t <= stopMs) {
          stopChunk = true;
          break;
        }
        scanned++;
        raws.push(tx);
      }
      // Menyentuh batas (delta tersimpan / stopAt periode) = selesai ke arah
      // yang lebih tua; tandai done agar client tidak loop halaman yang sama.
      if (stopChunk) {
        done = true;
        // Maju 1 halaman agar client yang butuh lebih tua (stopAt) bisa lanjut,
        // bukan mengulang halaman yang sama.
        cursor = data?.nextCursor || null;
        break;
      }
      cursor = data?.nextCursor || null;
      if (!cursor) {
        done = true;
        break;
      }
    }

    const rows: Record<string, any>[] = [];
    for (const tx of raws) {
      const txId = String(tx?._id || tx?.id || '');
      if (!txId) continue;
      const created = String(tx?.createdAt || tx?.offerCreatedAt || '');
      const t = new Date(created).getTime();
      if (!Number.isFinite(t)) continue;
      const money = toNumber(tx?.money ?? tx?.amount ?? tx?.price);
      const qty = toNumber(tx?.quantity);
      rows.push({
        tx_id: txId,
        user_id: userId,
        transaction_type: String(tx?.transactionType || ''),
        item_code: String(tx?.itemCode || ''),
        money,
        quantity: qty,
        unit_price: qty > 0 ? money / qty : 0,
        buyer_id: String(tx?.buyerId || ''),
        seller_id: String(tx?.sellerId || ''),
        buyer_country_id: String(tx?.buyerCountryId || ''),
        seller_country_id: String(tx?.sellerCountryId || ''),
        buyer_mu_id: String(tx?.buyerMuId || ''),
        seller_mu_id: String(tx?.sellerMuId || ''),
        buyer_party_id: String(tx?.buyerPartyId || ''),
        seller_party_id: String(tx?.sellerPartyId || ''),
        created_at: new Date(t).toISOString(),
        inserted_at: nowIso,
      });
    }

    const inserted = await sbUpsertNew(creds, 'account_tx', rows, 'tx_id').catch(() => []);

    return Response.json(
      {
        success: true,
        data: {
          userId,
          done,
          nextCursor: done ? null : cursor,
          scanned,
          newRows: (inserted || []).length,
          fetchedAt: nowIso,
        },
      },
      { headers },
    );
  } catch (err: any) {
    console.error('[CF Account Ingest Error]', err);
    return Response.json({ success: false, error: 'Gagal ingest akun' }, { status: 502, headers });
  }
};
