// functions/api/tracker/countries.ts
// Cloudflare Pages Function: nav Negara dari Supabase (countries + alliances).
// GET /api/tracker/countries -> { countries: [...] } (mirror dev server).
import { getSupabaseCreds, sbSelect, getTableCreds } from '../_shared/supabase';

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
  const creds = getSupabaseCreds((context as any)?.env || {});
  if (!creds) {
    return Response.json(
      { success: false, error: 'Supabase belum dikonfigurasi (SUPABASE_URL / SUPABASE_SERVICE_KEY)' },
      { status: 500, headers },
    );
  }

  try {
    const alCreds = getTableCreds((context as any)?.env || {}, 'alliances');
    let allianceError: string | null = null;
    const [countries, alliances] = await Promise.all([
      sbSelect(
        creds,
        'countries',
        'select=country_id,name,code,money,gov_type,tax_income,tax_market,tax_selfwork,income_tax,market_tax,manager_tax,total_income,orgs,production_bonus,specialized_item,enemy,core_development,average_development,current_development,current_population,active_population,active_pop_value,active_pop_rank,damage_value,damage_rank,defensive_pacts,alliance_id,ruling_party,country_wealth,country_wealth_rank,captured_at,updated_at&order=name.asc&limit=250',
      ).catch(() => []),
      alCreds
        ? sbSelect(alCreds, 'alliances', 'select=alliance_id,name,avatar_url,members&limit=100').catch((e) => {
            allianceError = String(e).slice(0, 200);
            return [];
          })
        : [],
    ]);

    const diag = url.searchParams.has('debug')
      ? { allianceRows: alliances.length, allianceError, hasAllianceCreds: !!alCreds }
      : undefined;

    let snaps: any[] = [];
    try {
      const since = new Date(Date.now() - 7 * 86400000).toISOString();
      snaps = await sbSelect(
        creds,
        'country_snapshots',
        `captured_at=gte.${encodeURIComponent(since)}&select=country_id,captured_at,wealth,current_population,active_population,average_development&order=captured_at.desc&limit=2000`,
      );
    } catch {
      snaps = [];
    }

    const byId = new Map<string, any>(countries.map((c: any) => [c.country_id, c]));
    const alMap = new Map<string, any>(alliances.map((a: any) => [a.alliance_id, a]));
    const dayOf = (iso: string) => String(iso).slice(0, 10);
    const days = Array.from(new Set(snaps.map((s: any) => dayOf(s.captured_at)))).sort().reverse();
    const prevByCountry = new Map<string, any>();
    if (days.length >= 2) {
      for (const s of snaps) {
        if (dayOf(s.captured_at) === days[1] && !prevByCountry.has(s.country_id)) {
          prevByCountry.set(s.country_id, s);
        }
      }
    }

    const num = (v: any): number | null => {
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    };
    const pct = (cur: number | null, prev: number | null): number | null => {
      if (cur === null || prev === null || prev === 0) return null;
      return ((cur - prev) / Math.abs(prev)) * 100;
    };

    const out = countries.map((c: any) => {
      const ally = c.alliance_id ? alMap.get(c.alliance_id) : null;
      const members: any[] = Array.isArray(ally?.members) ? ally.members : [];
      const mates = members
        .map((m: any) => (typeof m === 'string' ? m : m?.country))
        .filter((id: any) => id && id !== c.country_id)
        .map((id: string) => ({ id, name: byId.get(id)?.name || null, code: byId.get(id)?.code || null }));
      const pacts: any[] = Array.isArray(c.defensive_pacts) ? c.defensive_pacts : [];
      const prev = prevByCountry.get(c.country_id) || null;
      const wealth = num(c.country_wealth);
      const dev = num(c.average_development);
      const pop = num(c.current_population);
      const active = num(c.active_population);
      return {
        id: c.country_id,
        name: c.name,
        code: c.code,
        money: num(c.money),
        govType: c.gov_type || null,
        taxIncome: num(c.tax_income),
        taxMarket: num(c.tax_market),
        taxSelf: num(c.tax_selfwork),
        item: c.specialized_item || null,
        resources: c.specialized_item ? [{ name: String(c.specialized_item), regions: [] }] : [],
        bonus: num(c.production_bonus),
        dev, pop, active, wealth,
        coreDev: num(c.core_development),
        currentDev: num(c.current_development),
        wealthRank: c.country_wealth_rank ?? null,
        wealthPerCapita: wealth !== null && pop ? wealth / pop : null,
        alliance: ally ? { id: ally.alliance_id, name: ally.name, avatarUrl: ally.avatar_url || null } : null,
        mates,
        enemy: c.enemy ? { id: c.enemy, name: byId.get(c.enemy)?.name || null, code: byId.get(c.enemy)?.code || null } : null,
        pactCount: pacts.length,
        pacts: pacts.map((id: string) => ({ id, name: byId.get(id)?.name || null, code: byId.get(id)?.code || null })),
        warsWith: [],
        orgs: Array.isArray(c.orgs) ? c.orgs : [],
        rankings: {
          ...(c.country_wealth_rank != null ? { countryWealth: { value: wealth, rank: Number(c.country_wealth_rank), tier: null } } : {}),
          ...(c.damage_rank != null ? { damage: { value: num(c.damage_value), rank: Number(c.damage_rank), tier: null } } : {}),
          ...(c.active_pop_rank != null ? { activePopulation: { value: num(c.active_pop_value), rank: Number(c.active_pop_rank), tier: null } } : {}),
        },
        income: {
          development: null,
          strategicResourcesBonus: null,
          employeeIncomeTax: num(c.income_tax),
          managerIncomeTax: num(c.manager_tax),
          govType: null,
          total: num(c.total_income),
        },
        unrest: null,
        rulingParty: c.ruling_party || null,
        scheme: null,
        mapAccent: null,
        nonAggressionUntil: null,
        updatedAt: c.updated_at || c.captured_at || null,
        capturedAt: c.captured_at || null,
        prev: prev ? {
          wealth: num(prev.wealth), dev: num(prev.average_development),
          pop: num(prev.current_population), active: num(prev.active_population),
        } : null,
        change: prev ? {
          wealth: pct(wealth, num(prev.wealth)), dev: pct(dev, num(prev.average_development)),
          pop: pct(pop, num(prev.current_population)), active: pct(active, num(prev.active_population)),
        } : null,
      };
    });

    return Response.json(
      {
        success: true,
        data: {
          countries: out,
          prevDay: days[1] || null,
          fetchedAt: new Date().toISOString(),
          ...(diag ? { debug: diag } : {}),
        },
      },
      { headers: { 'Content-Type': 'application/json', ...headers, 'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}, s-maxage=${CACHE_TTL_SECONDS}` } },
    );
  } catch (err: any) {
    console.error('[CF Tracker Countries Error]', err);
    return Response.json({ success: false, error: 'Gagal mengambil data negara' }, { status: 502, headers });
  }
};
