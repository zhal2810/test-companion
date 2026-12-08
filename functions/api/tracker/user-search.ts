// functions/api/tracker/user-search.ts
// Cloudflare Pages Function: cari user dari tabel BIGDATA user_profiles.
// GET /api/tracker/user-search?q=dark&limit=8
import { getTableCreds, sbSelect } from '../_shared/supabase';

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
  const q = (url.searchParams.get('q') || '').trim().slice(0, 40);
  const limit = Math.max(1, Math.min(Number(url.searchParams.get('limit')) || 8, 25));

  if (q.length < 2) {
    return Response.json({ success: true, data: [] }, { headers });
  }

  // Buang karakter yang punya arti khusus di PostgREST.
  const safe = q.replace(/[(),*"\\%]/g, ' ').trim();
  if (!safe) return Response.json({ success: true, data: [] }, { headers });
  const enc = encodeURIComponent(safe);

  const creds = getTableCreds((context as any)?.env || {}, 'user_profiles');
  if (!creds) {
    return Response.json(
      { success: false, error: 'Supabase BIGDATA belum dikonfigurasi' },
      { status: 500, headers },
    );
  }

  try {
    const rows = await sbSelect(
      creds,
      'user_profiles',
      `select=user_id,username,avatar_url,country_id,level,prestige_level&or=(username.ilike.*${enc}*,user_id.ilike.${enc}*)&order=username.asc&limit=${limit}`,
    );
    const data = (rows || []).map((row: any) => ({
      userId: String(row.user_id || ''),
      username: String(row.username || ''),
      avatarUrl: String(row.avatar_url || ''),
      countryId: String(row.country_id || ''),
      level: Number(row.level) || 0,
      prestigeLevel: Number(row.prestige_level) || 0,
    }));
    return Response.json(
      { success: true, data },
      { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60', ...headers } },
    );
  } catch (err: any) {
    console.error('[CF User Search Error]', err);
    return Response.json(
      { success: false, error: err?.message || 'Gagal mencari user' },
      { status: 502, headers },
    );
  }
};
