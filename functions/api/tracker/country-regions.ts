// functions/api/tracker/country-regions.ts
// Cloudflare Pages Function: regions milik 1 negara (drawer nav Negara).
// GET /api/tracker/country-regions?countryId=...
import { getSupabaseCreds, sbSelect } from '../_shared/supabase';

const ALLOWED_ORIGINS = [
  'https://test-companion.pages.dev',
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
  const countryId = (url.searchParams.get('countryId') || '').trim();
  if (!countryId) {
    return Response.json({ success: false, error: 'countryId wajib diisi' }, { status: 400, headers });
  }
  const creds = getSupabaseCreds((context as any)?.env || {});
  if (!creds) {
    return Response.json(
      { success: false, error: 'Supabase belum dikonfigurasi (SUPABASE_URL / SUPABASE_SERVICE_KEY)' },
      { status: 500, headers },
    );
  }

  try {
    const regions = await sbSelect(
      creds,
      'regions',
      `country_id=eq.${encodeURIComponent(countryId)}&select=region_id,code,name,development,base_development,deposit_type,deposit_bonus_percent,current_population,lvl_base,lvl_bunker,lvl_pacification_center,has_active_battle&order=development.desc&limit=200`,
    ).catch(() => []);
    return Response.json(
      { success: true, data: { countryId, regions } },
      { headers: { 'Content-Type': 'application/json', ...headers, 'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}, s-maxage=${CACHE_TTL_SECONDS}` } },
    );
  } catch (err: any) {
    console.error('[CF Tracker Country Regions Error]', err);
    return Response.json({ success: false, error: 'Gagal mengambil region negara' }, { status: 502, headers });
  }
};
