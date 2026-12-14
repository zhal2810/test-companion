// functions/api/tracker/usage.ts
// GET /api/tracker/usage?item=heavyAmmo&limit=7
import { getTableCreds, dbSelect } from '../_shared/db';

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
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}

export const onRequestOptions: PagesFunction = async ({ request }) =>
  new Response(null, { status: 204, headers: getCorsHeaders(request) });

export const onRequestGet: PagesFunction = async (context) => {
  const { request } = context;
  const headers = getCorsHeaders(request);
  const url = new URL(request.url);
  const item = (url.searchParams.get('item') || '').trim();
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 7) || 7, 1), 30);
  const env = (context as any).env || {};
  const creds = getTableCreds(env, 'ammo_usage_daily');
  if (!creds) {
    return Response.json({ success: false, error: 'Database belum dikonfigurasi' }, { status: 500, headers });
  }
  try {
    let path = `ammo_usage_daily?order=date_utc.desc&limit=${item ? limit : 20}`;
    if (item) {
      path = `ammo_usage_daily?ammo=eq.${encodeURIComponent(item)}&order=date_utc.desc&limit=${limit}`;
    }
    const [table, query] = path.split('?');
    const rows = await dbSelect(creds, table, query || '').catch(() => []);
    return Response.json({ success: true, data: Array.isArray(rows) ? rows : [] }, { headers });
  } catch (e: any) {
    return Response.json({ success: false, error: e?.message || String(e) }, { status: 500, headers });
  }
};
