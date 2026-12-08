// functions/api/tracker/wealth-history.ts
// Cloudflare Pages Function: histori wealth akun (badge delta tab Akun).
// GET /api/tracker/wealth-history?userId=...
import { getSupabaseCreds, sbSelect } from '../_shared/supabase';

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

export const onRequestOptions: PagesFunction = async ({ request }) =>
  new Response(null, { status: 204, headers: getCorsHeaders(request) });

export const onRequestGet: PagesFunction = async (context) => {
  const { request } = context;
  const headers = getCorsHeaders(request);
  const url = new URL(request.url);
  const userId = (url.searchParams.get('userId') || '').trim();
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
    const rows = await sbSelect(
      creds,
      'wealth_snapshots',
      `user_id=eq.${encodeURIComponent(userId)}&select=captured_at,total,money,companies,items,equipments,weapons&order=captured_at.desc&limit=30`,
    ).catch(() => []);
    return Response.json(
      { success: true, data: { userId, snapshots: rows } },
      { headers: { 'Content-Type': 'application/json', ...headers, 'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}, s-maxage=${CACHE_TTL_SECONDS}` } },
    );
  } catch (err: any) {
    console.error('[CF Tracker Wealth History Error]', err);
    return Response.json({ success: false, error: 'Gagal mengambil histori wealth' }, { status: 502, headers });
  }
};
