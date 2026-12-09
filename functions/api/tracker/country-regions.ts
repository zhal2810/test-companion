// functions/api/tracker/country-regions.ts
// Cloudflare Pages Function: regions milik 1 negara (drawer nav Negara).
// GET /api/tracker/country-regions?countryId=...
import { getSupabaseCreds, sbSelect } from '../_shared/supabase';
import { batchGetUsers } from '../_shared/batchUsers';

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

async function fetchLiveRegionMap(): Promise<Record<string, any>> {
  try {
    const res = await fetch(`${WARERA_API2}/region.getRegionsObject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: '{}',
    });
    if (!res.ok) return {};
    const json: any = await res.json();
    return json?.result?.data || {};
  } catch {
    return {};
  }
}

async function fetchLiveDiplomacy(countryId: string) {
  try {
    const res = await fetch(`${WARERA_API2}/countryDiplomacy.getByCountry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ countryId }),
    });
    if (!res.ok) return null;
    const json: any = await res.json();
    return json?.result?.data || json?.data || null;
  } catch {
    return null;
  }
}

async function fetchLiveParty(partyId: string) {
  try {
    const res = await fetch(`${WARERA_API2}/party.getById`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ partyId }),
    });
    if (!res.ok) return null;
    const json: any = await res.json();
    const data = json?.result?.data || json?.data;
    if (!data) return null;
    return {
      id: String(data._id || partyId),
      name: String(data.name || ''),
      description: data.description || null,
      avatarUrl: data.avatarUrl || null,
      leader: data.leader || null,
      region: data.region || null,
      congressList: Array.isArray(data.congressList) ? data.congressList.map(String) : [],
      congressListUpdatedAt: data.congressListUpdatedAt || null,
      memberCount: Array.isArray(data.members) ? data.members.length : null,
    };
  } catch {
    return null;
  }
}

async function fetchAllianceBonuses(allianceId: string) {
  try {
    const res = await fetch(`${WARERA_API2}/alliance.getStrategicResourceBonuses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ allianceId }),
    });
    if (!res.ok) return null;
    const json: any = await res.json();
    return json?.result?.data || null;
  } catch {
    return null;
  }
}

// Strategic resource satu negara: regionIds per resource dari API resmi,
// dipetakan ke nama region via region object. Ini yang dipakai halaman negara
// karena tabel countries tidak menyimpan daftar resource.
async function fetchLiveAlliance(allianceId: string) {
  try {
    const res = await fetch(`${WARERA_API2}/alliance.getById`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ allianceId }),
    });
    if (!res.ok) return null;
    const json: any = await res.json();
    const data = json?.result?.data;
    if (!data) return null;
    const members = Array.isArray(data.memberCountries)
      ? data.memberCountries.map((m: any) => ({
          id: String(m.country || ''),
          coreDevelopment: Number(m.coreDevelopment) || null,
          averageDevelopment: Number(m.averageDevelopment) || null,
          suspended: Boolean(m.suspended),
        }))
      : [];
    const devs = members.map((m: any) => Number(m.averageDevelopment)).filter((n: number) => Number.isFinite(n) && n > 0);
    return {
      id: String(data._id || allianceId),
      name: String(data.name || ''),
      scheme: data.scheme || null,
      mapAccent: data.mapAccent || null,
      leader: data.leader || null,
      leaderName: null,
      memberCount: members.length,
      averageDevelopment: devs.length ? devs.reduce((a: number, b: number) => a + b, 0) / devs.length : null,
      coreDevelopment: devs.length ? devs.reduce((a: number, b: number) => a + b, 0) : null,
      members,
      createdAt: data.createdAt || null,
      updatedAt: data.updatedAt || null,
      bonuses: null,
    };
  } catch {
    return null;
  }
}

async function fetchLiveCountryDetail(countryId: string) {
  try {
    const res = await fetch(`${WARERA_API2}/country.getCountryById`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ countryId }),
    });
    if (!res.ok) return null;
    const json: any = await res.json();
    const data = json?.result?.data || json?.data;
    if (!data) return null;
    // Whitelist field yang dipakai UI — jangan kirim seluruh payload game.
    return {
      name: data.name ?? null,
      code: data.code ?? null,
      money: data.money ?? null,
      govType: data.govType ?? null,
      taxes: data.taxes ?? null,
      income: data.income ?? null,
      rankings: data.rankings ?? null,
      orgs: Array.isArray(data.orgs) ? data.orgs : null,
      strategicResources: data.strategicResources ?? null,
      unrest: data.unrest ?? null,
      coreDevelopment: data.coreDevelopment ?? null,
      averageDevelopment: data.averageDevelopment ?? null,
      currentDevelopment: data.currentDevelopment ?? null,
      currentPopulation: data.currentPopulation ?? null,
      allianceId: data.allianceId ?? null,
      rulingParty: data.rulingParty ?? null,
      defensivePacts: Array.isArray(data.defensivePacts) ? data.defensivePacts.map(String) : null,
      warsWith: Array.isArray(data.warsWith) ? data.warsWith.map(String) : null,
      nonAggressionUntil: data.nonAggressionUntil ?? {},
      updatedAt: data.updatedAt ?? null,
    };
  } catch {
    return null;
  }
}
async function fetchStrategicResources(countryId: string, regionMap: Record<string, any>) {
  try {
    const res = await fetch(`${WARERA_API2}/country.getStrategicResourceBonuses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ countryId }),
    });
    if (!res.ok) return [];
    const json: any = await res.json();
    const regionIds = json?.result?.data?.regionIds || {};
    return Object.entries(regionIds)
      .map(([name, ids]) => ({
        name,
        regions: (Array.isArray(ids) ? ids : []).map((id: string) => ({
          id,
          name: regionMap[id]?.name || regionMap[id]?.code || null,
        })),
      }))
      .filter((r) => r.regions.length > 0)
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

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
    const [dbRegions, liveMap] = await Promise.all([
      sbSelect(
        creds,
        'regions',
        `country_id=eq.${encodeURIComponent(countryId)}&select=region_id,code,name,development,base_development,deposit_type,deposit_bonus_percent,current_population,lvl_base,lvl_bunker,lvl_pacification_center,has_active_battle&order=development.desc&limit=200`,
      ).catch(() => []),
      fetchLiveRegionMap(),
    ]);
    let regions: any[] = Array.isArray(dbRegions) ? dbRegions : [];
    if (regions.length === 0) {
      regions = Object.values(liveMap)
        .filter((r: any) => String(r?.country || '') === countryId)
        .map(normalizeLiveRegion)
        .sort((a: any, b: any) => (Number(b.development) || 0) - (Number(a.development) || 0));
    } else {
      // Tabel `regions` (BIGDATA) tidak menyimpan income → tempel dari data live.
      regions = regions.map((row: any) => {
        if (row?.income) return row;
        const live = liveMap[String(row?.region_id || '')];
        return live?.income ? { ...row, income: live.income } : row;
      });
    }
    const resources = await fetchStrategicResources(countryId, liveMap);
    // Fetch live alliance & party info jika ada di country
    const countryInfo = (await sbSelect(creds, 'countries', `country_id=eq.${encodeURIComponent(countryId)}&select=alliance_id,ruling_party`).catch(() => []))[0];
    let allianceData = countryInfo?.alliance_id ? await fetchLiveAlliance(countryInfo.alliance_id) : null;
    if (allianceData) {
      const bonuses = await fetchAllianceBonuses(allianceData.id);
      if (bonuses) {
        allianceData = { ...allianceData, bonuses };
      }
      if (allianceData.leader) {
        const people = await batchGetUsers([allianceData.leader]).catch(() => new Map());
        allianceData.leaderName = people.get(allianceData.leader)?.username || null;
      }
    }
    const rulingPartyData = countryInfo?.ruling_party ? await fetchLiveParty(countryInfo.ruling_party) : null;
    let partyOut: any = rulingPartyData;
    if (rulingPartyData) {
      const ids = [rulingPartyData.leader, ...(rulingPartyData.congressList || [])].filter(Boolean) as string[];
      const people = ids.length ? await batchGetUsers(ids).catch(() => new Map()) : new Map();
      partyOut = {
        ...rulingPartyData,
        leaderName: rulingPartyData.leader ? (people.get(rulingPartyData.leader)?.username || null) : null,
        congress: (rulingPartyData.congressList || []).map((id: string) => ({
          id,
          name: people.get(id)?.username || null,
        })),
      };
    }
    const diplomacyData = await fetchLiveDiplomacy(countryId);
    const countryDetail = await fetchLiveCountryDetail(countryId);
    const nonAggressionUntil = countryDetail?.nonAggressionUntil || {};

    return Response.json(
      { success: true, data: { countryId, country: countryDetail, regions, resources, alliance: allianceData, rulingParty: partyOut, diplomacy: diplomacyData, nonAggressionUntil } },
      { headers: { 'Content-Type': 'application/json', ...headers, 'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}, s-maxage=${CACHE_TTL_SECONDS}` } },
    );
  } catch (err: any) {
    console.error('[CF Tracker Country Regions Error]', err);
    return Response.json({ success: false, error: 'Gagal mengambil region negara' }, { status: 502, headers });
  }
};
