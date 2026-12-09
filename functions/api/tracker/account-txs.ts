// functions/api/tracker/account-txs.ts
// Cloudflare Pages Function: baca riwayat transaksi akun dari Supabase
// (tabel account_tx) — dikembalikan dalam bentuk mentah seperti API
// (createdAt, buyerId, sellerId, ...) agar categorize()/ownership()/FIFO
// di AkunPanel jalan tanpa perubahan.
//
// GET /api/tracker/account-txs?userId=&from=2026-10-01&limit=5000
import { getSupabaseCreds, sbSelect } from '../_shared/supabase';

const ALLOWED_ORIGINS = [
  'https://www.warera-companion.web.id',
  'http://localhost:5173',
  'http://localhost:3000',
];

const DEFAULT_FROM = '2026-10-01';
const MAX_LIMIT = 20000;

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
  const userId = String(url.searchParams.get('userId') || '').trim();
  const fromParam = url.searchParams.get('from') || DEFAULT_FROM;
  const from = /^\d{4}-\d{2}-\d{2}$/.test(fromParam) ? fromParam : DEFAULT_FROM;
  const limit = Math.max(1, Math.min(MAX_LIMIT, Number(url.searchParams.get('limit')) || 5000));

  if (!userId) {
    return Response.json({ success: false, error: 'userId wajib diisi' }, { status: 400, headers });
  }

  const creds = getSupabaseCreds((context as any)?.env || {});
  if (!creds) {
    return Response.json(
      { success: false, error: 'Supabase belum dikonfigurasi (SUPABASE_URL / SUPABASE_SERVICE_KEY)' },
      { status: 500, headers },
    );
  }

  try {
    const txs: any[] = [];
    for (let off = 0; off < limit; off += 1000) {
      const page: any[] = await sbSelect(
        creds,
        'account_tx',
        `user_id=eq.${encodeURIComponent(userId)}&created_at=gte.${from}T00:00:00.000Z&select=tx_id,transaction_type,item_code,money,quantity,unit_price,buyer_id,seller_id,buyer_country_id,seller_country_id,buyer_mu_id,seller_mu_id,buyer_party_id,seller_party_id,created_at&order=created_at.desc&limit=1000&offset=${off}`,
      ).catch(() => []);
      for (const r of page) {
        txs.push({
          _id: String(r.tx_id || ''),
          transactionType: String(r.transaction_type || ''),
          itemCode: String(r.item_code || ''),
          money: Number(r.money) || 0,
          quantity: Number(r.quantity) || 0,
          buyerId: String(r.buyer_id || ''),
          sellerId: String(r.seller_id || ''),
          buyerCountryId: String(r.buyer_country_id || ''),
          sellerCountryId: String(r.seller_country_id || ''),
          buyerMuId: String(r.buyer_mu_id || ''),
          sellerMuId: String(r.seller_mu_id || ''),
          buyerPartyId: String(r.buyer_party_id || ''),
          sellerPartyId: String(r.seller_party_id || ''),
          createdAt: String(r.created_at || ''),
        });
      }
      if (page.length < 1000) break;
      if (txs.length >= limit) break;
    }
    return Response.json(
      { success: true, data: { userId, from, count: txs.length, txs, fetchedAt: new Date().toISOString() } },
      { headers: { 'Content-Type': 'application/json', ...headers } },
    );
  } catch (err: any) {
    console.error('[CF Account TXs Error]', err);
    return Response.json({ success: false, error: 'Gagal mengambil transaksi akun' }, { status: 502, headers });
  }
};
