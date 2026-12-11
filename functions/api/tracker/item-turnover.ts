import { getOwnerToken } from '../_shared/api2';
import { isValidItemCode } from '../_shared/candles';
import { fetchItemTurnover } from '../_shared/itemTurnover';
import { getTableCreds } from '../_shared/supabase';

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
  const itemCode = (url.searchParams.get('itemCode') || '').trim();
  const hours = Number(url.searchParams.get('hours') || 24);
  const maxPages = Number(url.searchParams.get('pages') || 30);
  const backfillUsers = url.searchParams.get('backfillUsers') === '1';
  const rolling = url.searchParams.get('rolling') === '1';
  const readOnly = url.searchParams.get('mode') === 'read' || url.searchParams.get('readOnly') === '1';
  const windows = (url.searchParams.get('windows') || '')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n >= 1 && n <= hours);

  if (!isValidItemCode(itemCode)) {
    return Response.json({ success: false, error: 'itemCode tidak valid' }, { status: 400, headers });
  }

  try {
    const env = (context as any)?.env || {};
    const data = await fetchItemTurnover({
      itemCode,
      hours,
      maxPages,
      backfillUsers,
      rolling,
      readOnly,
      windows,
      key: getOwnerToken(env),
      creds: getTableCreds(env, 'item_turnover'),
      countryCreds: getTableCreds(env, 'countries'),
    });
    return Response.json(
      { success: true, data },
      { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=30', ...headers } },
    );
  } catch (err: any) {
    console.error('[CF Item Turnover Error]', err);
    return Response.json(
      { success: false, error: err?.message || 'Gagal mengambil turnover item' },
      { status: 502, headers },
    );
  }
};
