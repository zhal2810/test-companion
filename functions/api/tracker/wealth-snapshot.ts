// functions/api/tracker/wealth-snapshot.ts
// Cloudflare Pages Function: simpan 1 row wealth/hari per user (upsert by tanggal UTC).
// POST /api/tracker/wealth-snapshot { userId, wealth: {total,money,companies,items,equipments,weapons} }
import { getSupabaseCreds, sbUpsert } from '../_shared/supabase';

const ALLOWED_ORIGINS = [
  'https://www.warera-companion.web.id',
  'http://localhost:5173',
  'http://localhost:3000',
];

function getCorsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') || '';
  const allowOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-API-Key',
  };
}

export const onRequestOptions: PagesFunction = async ({ request }) =>
  new Response(null, { status: 204, headers: getCorsHeaders(request) });

export const onRequestPost: PagesFunction = async (context) => {
  const { request } = context;
  const headers = getCorsHeaders(request);
  const creds = getSupabaseCreds((context as any)?.env || {});
  if (!creds) {
    return Response.json(
      { success: false, error: 'Supabase belum dikonfigurasi (SUPABASE_URL / SUPABASE_SERVICE_KEY)' },
      { status: 500, headers },
    );
  }

  try {
    const body: any = await request.json().catch(() => ({}));
    const userId = String(body?.userId || '').trim();
    const w = body?.wealth || {};
    if (!userId) {
      return Response.json({ success: false, error: 'userId wajib diisi' }, { status: 400, headers });
    }
    const num = (v: any): number | null => {
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    };
    if (num(w.total) === null && num(w.money) === null) {
      return Response.json({ success: false, error: 'wealth kosong' }, { status: 400, headers });
    }
    const dayStart = new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z';
    await sbUpsert(creds, 'wealth_snapshots', [{
      user_id: userId,
      captured_at: dayStart,
      total: num(w.total), money: num(w.money), companies: num(w.companies),
      items: num(w.items), equipments: num(w.equipments), weapons: num(w.weapons),
    }], 'user_id,captured_at');
    // Retensi 30 hari per user.
    const cutoff = new Date(Date.now() - 30 * 86400000).toISOString();
    await fetch(
      `${creds.url}/rest/v1/wealth_snapshots?user_id=eq.${encodeURIComponent(userId)}&captured_at=lt.${encodeURIComponent(cutoff)}`,
      { method: 'DELETE', headers: { apikey: creds.key, Authorization: `Bearer ${creds.key}` } },
    ).catch(() => null);
    return Response.json(
      { success: true, data: { userId, capturedAt: dayStart } },
      { headers: { 'Content-Type': 'application/json', ...headers } },
    );
  } catch (err: any) {
    console.error('[CF Tracker Wealth Snapshot Error]', err);
    return Response.json({ success: false, error: 'Gagal menyimpan snapshot wealth' }, { status: 502, headers });
  }
};
