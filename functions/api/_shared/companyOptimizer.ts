// functions/api/_shared/companyOptimizer.ts
// Server-safe bridge: ambil data company/roster/user lewat proxy /api/players,
// lalu jalankan optimizer yang SAMA dengan halaman Tools → Pabrik & Perusahaan.
// Dipakai slash command Discord /optimize — web tetap pakai tombol manual.

import {
  computeCompanyDailyProduction,
} from '../../../src/components/production';
import {
  optimizeLabor,
  OPT_DAYS,
  type OptCompany,
  type PlanStep,
  type PlanEmployee,
  type OptDiagnostics,
  type RelocationOption,
} from '../../../src/services/optimizer/laborOptimizer';
import { GAME_CONFIG_ITEMS } from '../../../src/data/gameConfigSnapshot';

export interface OptimizeReport {
  username: string;
  userId: string;
  companies: number;
  employees: number;
  countries: number;
  pricedItems: number;
  baselineProfit: number;
  finalProfit: number;
  gainPerDay: number;
  immediateGainPerDay: number;
  baselinePP: number;
  finalPP: number;
  steps: PlanStep[];
  /** Opsi relokasi pabrik vs pecat karyawan bertrait geografis. */
  relocations: RelocationOption[];
  /** Roster hasil optimasi (dipakai Discord untuk saran ganti karyawan). */
  roster: PlanEmployee[];
  diagnostics: OptDiagnostics;
}

async function proc(base: string, name: string, input: Record<string, unknown>): Promise<any | null> {
  try {
    const qs = new URLSearchParams(
      Object.entries(input).map(([k, v]) => [k, String(v)]),
    ).toString();
    const res = await fetch(`${base}/api/players/${name}?${qs}`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const json: any = await res.json();
    return json?.result?.data ?? null;
  } catch (err) {
    console.log(`[OPTIMIZE] proc ${name} error: ${err}`);
    return null;
  }
}

function companyIds(data: any): string[] {
  const raw = Array.isArray(data?.items)
    ? data.items
    : Array.isArray(data?.companies)
      ? data.companies
      : Array.isArray(data)
        ? data
        : [];
  const ids: string[] = [];
  for (const entry of raw) {
    if (typeof entry === 'string' || typeof entry === 'number') {
      ids.push(String(entry));
    } else if (entry && typeof entry === 'object') {
      const id = entry._id || entry.id || entry.companyId || entry.company;
      if (id) ids.push(String(id));
    }
  }
  return [...new Set(ids)];
}

export async function buildOptimization(base: string, userId: string): Promise<OptimizeReport | null> {
  const [profile, companiesData, regions, marketRes] = await Promise.all([
    proc(base, 'user.getUserById', { userId }),
    proc(base, 'company.getCompanies', { userId, perPage: 100 }),
    proc(base, 'region.getRegionsObject', {}),
    fetch(`${base}/api/tracker/market-overview`, {
      headers: { Accept: 'application/json' },
    }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);

  if (!companiesData) return null;
  const ids = companyIds(companiesData);
  if (ids.length === 0) return null;

  const details = await Promise.all(
    ids.map((companyId) => proc(base, 'company.getById', { companyId })),
  );
  const rawCompanies = details.filter((c): c is Record<string, any> => Boolean(c));
  if (rawCompanies.length === 0) return null;

  const rosters = await Promise.all(
    rawCompanies.map(async (c) => {
      const id = String(c?._id || c?.id || '');
      return id ? proc(base, 'employee.getCompanyRoster', { companyId: id }) : null;
    }),
  );

  const countryByRegion: Record<string, string> = {};
  const regionInfo: Record<
    string,
    { countryId: string; countryCode: string; name?: string; core: boolean }
  > = {};
  if (regions && typeof regions === 'object') {
    for (const [regionId, region] of Object.entries(regions as Record<string, any>)) {
      const country = region?.countryData?.code || region?.countryData?.name || region?.country || '';
      if (country) countryByRegion[regionId] = String(country);
      regionInfo[regionId] = {
        countryId: String(region?.countryData?._id || region?.country || ''),
        countryCode: String(region?.countryData?.code || region?.countryCode || country || ''),
        name: region?.name ? String(region.name) : undefined,
        core: Boolean(region?.isLinkedToCapital),
      };
    }
  }

  const priceByItem: Record<string, number> = {};
  const marketData: any = marketRes;
  const marketItems: any[] = Array.isArray(marketData?.data?.items)
    ? marketData.data.items
    : Array.isArray(marketData?.items)
      ? marketData.items
      : [];
  for (const it of marketItems) {
    const code = String(it?.item || it?.itemCode || '');
    const price = Number(it?.price);
    if (code && Number.isFinite(price)) priceByItem[code] = price;
  }

  const ppPerUnitByItem: Record<string, number> = {};
  const needsByItem: Record<string, Record<string, number>> = {};
  for (const [code, meta] of Object.entries(GAME_CONFIG_ITEMS as Record<string, any>)) {
    ppPerUnitByItem[code] = Number(meta?.productionPoints) || 1;
    priceByItem[code] = priceByItem[code] ?? 0;
    if (meta?.productionNeeds) needsByItem[code] = meta.productionNeeds;
  }

  // Baseline profit pakai rumus yang sama persis dengan web.
  let baselineProfit = 0;
  for (let i = 0; i < rawCompanies.length; i++) {
    const comp = rawCompanies[i];
    const roster = rosters[i];
    const prod = computeCompanyDailyProduction({
      comp,
      roster,
      itemsConfig: GAME_CONFIG_ITEMS as any,
    });
    const price = priceByItem[prod.itemCode] ?? 0;
    const needs = (GAME_CONFIG_ITEMS as Record<string, any>)[prod.itemCode]?.productionNeeds as
      | Record<string, number>
      | undefined;
    let material = 0;
    if (needs) {
      for (const [rawCode, ratio] of Object.entries(needs)) {
        material += (Number(ratio) || 0) * (priceByItem[rawCode] ?? 0);
      }
    }
    const valuePerPP = prod.ppPerUnit > 0 ? (price - material) / prod.ppPerUnit : 0;
    // Samakan dengan ringkasan in-game: produksi karyawan saja, engine tidak.
    baselineProfit += (prod.employeesPPPerDay || 0) * valuePerPP - (prod.wagesPerDay || 0);
  }

  const companies: OptCompany[] = rawCompanies.map((comp, i) => {
    const region = String(comp?.region || '');
    const country = countryByRegion[region] || region || 'unknown';
    const roster = rosters[i];
    const regionMeta = regionInfo[region];
    return {
      id: String(comp?._id || comp?.id || ''),
      name: String(comp?.name || 'Company'),
      itemCode: String(comp?.itemCode || ''),
      region,
      country,
      countryCode: regionMeta?.countryCode || country,
      countryId: regionMeta?.countryId || country,
      isCoreRegion: Boolean(regionMeta?.core),
      disabled: Boolean(comp?.disabledAt || comp?.isDisabled || comp?.disabled),
      cap: typeof roster?.hourly?.cap === 'number' ? roster.hourly.cap : null,
      employees: Array.isArray(roster?.employees) ? roster.employees : [],
    };
  });

  const result = optimizeLabor(
    companies,
    { priceByItem, ppPerUnitByItem, countryByRegion, regionInfo, needsByItem },
    baselineProfit,
  );

  return {
    username: String(profile?.username || userId.slice(0, 8)),
    userId,
    companies: companies.length,
    employees: result.diagnostics.employees,
    countries: result.diagnostics.countries,
    pricedItems: result.diagnostics.pricedItems,
    baselineProfit,
    finalProfit: result.finalProfitPerDay,
    gainPerDay: result.gainPerDay,
    immediateGainPerDay: result.immediateGainPerDay,
    baselinePP: result.baselinePPPerDay,
    finalPP: result.finalPPPerDay,
    steps: result.steps,
    relocations: result.relocations,
    roster: result.employees,
    diagnostics: result.diagnostics,
  };
}

export const OPTIMIZE_DAYS = OPT_DAYS;
