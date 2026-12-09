// functions/api/tracker/country-refresh.ts
// Cloudflare Pages Function: tarik detail negara live dari API game lalu simpan
// ke tabel `countries` (Supabase CORE). Dipanggil background oleh halaman detail
// negara supaya data DB ikut segar tanpa menunggu cron harian.
// GET /api/tracker/country-refresh?countryId=...
import { getSupabaseCreds, getTableCreds, sbUpsert } from '../_shared/supabase';

const WARERA_API2 = 'https://api2.warera.io/trpc';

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

const num = (v: any): number | null => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export const onRequestGet: PagesFunction = async (context) => {
  const { request } = context;
  const headers = getCorsHeaders(request);
  const url = new URL(request.url);
  const countryId = (url.searchParams.get('countryId') || '').trim();
  if (!countryId) {
    return Response.json({ success: false, error: 'countryId wajib diisi' }, { status: 400, headers });
  }
  const env = (context as any)?.env || {};
  if (!getSupabaseCreds(env)) {
    return Response.json({ success: false, error: 'Supabase belum dikonfigurasi' }, { status: 500, headers });
  }

  try {
    const res = await fetch(`${WARERA_API2}/country.getCountryById`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ countryId }),
    });
    if (!res.ok) {
      return Response.json({ success: false, error: `API game ${res.status}` }, { status: 502, headers });
    }
    const json: any = await res.json();
    const c = json?.result?.data || json?.data;
    if (!c) {
      return Response.json({ success: false, error: 'Negara tidak ditemukan' }, { status: 404, headers });
    }

    const nowIso = new Date().toISOString();
    const rankings = c.rankings || {};
    const wealth = num(rankings?.countryWealth?.value) ?? num(c.money);
    const activePop = num(rankings?.countryActivePopulation?.value);
    const row = {
      country_id: countryId,
      name: String(c.name || ''),
      code: c.code ?? null,
      money: num(c.money) ?? 0,
      gov_type: c.govType ?? '-',
      current_population: Math.trunc(num(c.currentPopulation) ?? 0),
      active_population: Math.trunc(activePop ?? 0),
      core_development: num(c.coreDevelopment) ?? 0,
      average_development: num(c.averageDevelopment) ?? 0,
      current_development: num(c.currentDevelopment) ?? 0,
      income_tax: num(c.income?.employeeIncomeTax) ?? num(c.taxes?.income) ?? 0,
      market_tax: num(c.taxes?.market) ?? 0,
      manager_tax: num(c.income?.managerIncomeTax) ?? num(c.taxes?.manager) ?? 0,
      total_income: num(c.income?.total) ?? 0,
      tax_income: num(c.taxes?.income) ?? 0,
      tax_market: num(c.taxes?.market) ?? 0,
      tax_selfwork: num(c.taxes?.selfwork) ?? num(c.taxes?.selfWork) ?? 0,
      country_wealth: wealth,
      country_wealth_rank: num(rankings?.countryWealth?.rank),
      damage_value: num(rankings?.countryDamages?.value) ?? 0,
      damage_rank: num(rankings?.countryDamages?.rank) ?? 0,
      active_pop_value: Math.trunc(activePop ?? 0),
      active_pop_rank: num(rankings?.countryActivePopulation?.rank) ?? 0,
      defensive_pacts: Array.isArray(c.defensivePacts) ? c.defensivePacts.map(String) : [],
      alliance_id: c.allianceId ? String(c.allianceId) : null,
      ruling_party: c.rulingParty ? String(c.rulingParty) : null,
      updated_at: nowIso,
      captured_at: nowIso,
    };

    const creds = getTableCreds(env, 'countries') || getSupabaseCreds(env);
    if (!creds) {
      return Response.json({ success: false, error: 'Kredensial Supabase tidak tersedia' }, { status: 500, headers });
    }
    await sbUpsert(creds, 'countries', [row], 'country_id');

    return Response.json(
      { success: true, data: { countryId, savedAt: nowIso } },
      { headers: { ...headers, 'Cache-Control': 'no-store' } },
    );
  } catch (err: any) {
    console.error('[CF Country Refresh Error]', err?.message || err);
    return Response.json({ success: false, error: 'Gagal refresh negara' }, { status: 502, headers });
  }
};
