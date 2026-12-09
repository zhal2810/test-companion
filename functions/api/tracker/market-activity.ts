import { getMarketActivityData } from '../_shared/marketActivity';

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
  const range = url.searchParams.get('range') === '7d' ? '7d' : '24h';

  try {
    const data = await getMarketActivityData((context as any)?.env || {}, range);
    if (!data) {
      return Response.json({ success: false, error: 'Database creds missing' }, { status: 500, headers });
    }
    return Response.json(
      { success: true, data },
      { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60', ...headers } },
    );
  } catch (err: any) {
    console.error('[Market Activity Error]', err);
    return Response.json({ success: false, error: err?.message || 'Gagal memuat aktivitas pasar' }, { status: 502, headers });
  }
};
