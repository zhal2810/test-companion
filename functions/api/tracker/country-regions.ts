// functions/api/tracker/country-regions.ts
// Cloudflare Pages Function: regions milik 1 negara (drawer nav Negara).
// GET /api/tracker/country-regions?countryId=...
import { getSupabaseCreds, sbSelect } from '../_shared/supabase';

const WARERA_API2 = 'https://api2.warera.io/trpc';

// Fallback live: DB `regions` (BIGDATA) belum tentu terisi. Ambil dari API resmi
// supaya halaman negara tidak kosong.
function normalizeLiveRegion(r: any) {
  const upgrades = r?.upgradesV2?.upgrades || {};
  const num = (v: any) => (Number.isFinite(Number(v)) ? Number(v) : null);
  return {
    region_id: String(r?._id || r?.id || ''),
    code: r?.code ?? null,
    name: r?.name ?? null,
    country_id: r?.country ?? null,
    country_code: r?.countryCode ?? null,
    development: num(r?.development),
    base_development: num(r?.baseDevelopment),
    deposit_type: r?.strategicResource ?? null,
    deposit_bonus_percent: null,
    current_population: num(r?.currentPopulation) ?? 0,
    population: num(r?.population) ?? 0,
    residents: num(r?.residents) ?? 0,
    company_count: num(r?.companyCount) ?? 0,
    employee_count: num(r?.employeeCount) ?? 0,
    lvl_base: num(upgrades?.base?.level) ?? 0,
    lvl_bunker: num(upgrades?.bunker?.level) ?? 0,
    lvl_pacification_center: num(upgrades?.pacificationCenter?.level) ?? 0,
    has_active_battle: Boolean(r?.hasActiveBattle),
    main_city: r?.mainCity ?? null,
    biome: r?.biome ?? null,
    climate: r?.climate ?? null,
    resistance: num(r?.resistance),
    resistance_max: num(r?.resistanceMax),
    is_capital: Boolean(r?.isCapital),
    is_linked_to_capital: Boolean(r?.isLinkedToCapital),
    longitude: Array.isArray(r?.position) ? num(r.position[0]) : null,
    latitude: Array.isArray(r?.position) ? num(r.position[1]) : null,
    income: r?.income ?? null,
    last_ownership_change_at: r?.dates?.lastOwnershipChangeAt ?? null,
    raw: r,
  };
}

async function fetchLiveRegions(countryId: string) {
  try {
    const res = await fetch(`${WARERA_API2}/region.getRegionsObject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: '{}',
    });
    if (!res.ok) return [];
    const json: any = await res.json();
    const obj = json?.result?.data || {};
    return Object.values(obj)
      .filter((r: any) => String(r?.country || '') === countryId)
      .map(normalizeLiveRegion)
      .sort((a: any, b: any) => (Number(b.development) || 0) - (Number(a.development) || 0));
  } catch {
    return [];
  }
}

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
    let regions: any[] = await sbSelect(
      creds,
      'regions',
      `country_id=eq.${encodeURIComponent(countryId)}&select=region_id,code,name,development,base_development,deposit_type,deposit_bonus_percent,current_population,lvl_base,lvl_bunker,lvl_pacification_center,has_active_battle&order=development.desc&limit=200`,
    ).catch(() => []);
    if (!Array.isArray(regions) || regions.length === 0) {
      regions = await fetchLiveRegions(countryId);
    }
    return Response.json(
      { success: true, data: { countryId, regions } },
      { headers: { 'Content-Type': 'application/json', ...headers, 'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}, s-maxage=${CACHE_TTL_SECONDS}` } },
    );
  } catch (err: any) {
    console.error('[CF Tracker Country Regions Error]', err);
    return Response.json({ success: false, error: 'Gagal mengambil region negara' }, { status: 502, headers });
  }
};
