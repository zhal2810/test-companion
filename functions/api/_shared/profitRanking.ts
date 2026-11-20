// functions/api/_shared/profitRanking.ts
// Server-safe ranking "item paling profit kalau PP kamu dipindah".
// Item tetap global (20 item produksi dari gameConfig), username hanya dipakai
// untuk mengambil PP karyawan dan upah aktual dari Workforce.

import {
  computeCompanyDailyProduction,
  MAX_AE_LEVEL,
} from '../../../src/components/production';
import { GAME_CONFIG_ITEMS, type RawGameItem } from '../../../src/data/gameConfigSnapshot';

const ID_REGEX = /(?:user\/)?([a-f0-9]{24})/i;

export interface ProfitRow {
  code: string;
  name: string;
  price: number;
  profitPerDay: number;
  netPerPP: number;
}

export interface ProfitReport {
  username: string;
  userId: string;
  ppPerDay: number;
  wagesPerDay: number;
  activeCompanies: number;
  rows: ProfitRow[];
}

async function proc(
  base: string,
  name: string,
  input: Record<string, unknown>,
): Promise<any | null> {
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
    console.log(`[PROFIT] proc ${name} error: ${err}`);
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

export function profitItemName(code: string): string {
  return code
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1))}…`;
}

function priceMapFromMarket(marketRes: any): Record<string, number> {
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
  return priceByItem;
}

function rankedRows(marketRes: any, ppPerDay: number, wagesPerDay: number): ProfitRow[] {
  const priceByItem = priceMapFromMarket(marketRes);
  const rows: ProfitRow[] = [];
  for (const meta of Object.values(GAME_CONFIG_ITEMS) as RawGameItem[]) {
    const pp = Number(meta?.productionPoints) || 0;
    if (!meta?.isTradable || pp <= 0) continue;
    const price = priceByItem[meta.code];
    if (!Number.isFinite(price)) continue;

    let material = 0;
    let missingInput = false;
    for (const [inputCode, qty] of Object.entries(meta.productionNeeds || {})) {
      const inputPrice = priceByItem[inputCode];
      if (!Number.isFinite(inputPrice)) {
        missingInput = true;
        break;
      }
      material += (Number(qty) || 0) * inputPrice;
    }
    if (missingInput) continue;

    const netPerPP = (price - material) / pp;
    rows.push({
      code: meta.code,
      name: profitItemName(meta.code),
      price,
      profitPerDay: ppPerDay * netPerPP - wagesPerDay,
      netPerPP,
    });
  }
  return rows.sort((a, b) => b.profitPerDay - a.profitPerDay);
}

async function fetchMarket(base: string): Promise<any | null> {
  try {
    const res = await fetch(`${base}/api/tracker/market-overview`, {
      headers: { Accept: 'application/json' },
    });
    return res.ok ? await res.json() : null;
  } catch (err) {
    console.log(`[PROFIT] market-overview error: ${err}`);
    return null;
  }
}

/**
 * Ranking engine-only: AE level × 24 PP/hari, tanpa user, tanpa upah.
 * `engineMultiplier` sengaja tidak dipakai — nilai universal untuk semua user.
 */
export async function buildEngineRanking(
  base: string,
  level: number,
): Promise<ProfitReport | null> {
  const lv = Math.max(1, Math.min(MAX_AE_LEVEL, Math.trunc(level) || 0));
  if (lv < 1) return null;
  const marketRes = await fetchMarket(base);
  if (!marketRes) return null;
  const ppPerDay = lv * 24;
  const rows = rankedRows(marketRes, ppPerDay, 0);
  if (rows.length === 0) return null;
  return {
    username: `AE ${lv}`,
    userId: '',
    ppPerDay,
    wagesPerDay: 0,
    activeCompanies: 0,
    rows,
  };
}

/**
 * Ranking global item produksi, dengan acuan PP/upah user.
 * `profitPerDay = ppKaryawanUser × netPerPP(item) - upahUser`.
 */
export async function buildProfitRanking(
  base: string,
  userInput: string,
  limit = 10,
): Promise<ProfitReport | null> {
  const raw = userInput.trim();
  if (!raw) return null;

  const idMatch = raw.match(ID_REGEX);
  let userId = idMatch ? idMatch[1].toLowerCase() : null;
  if (!userId) {
    const search = await proc(base, 'search.searchAnything', { searchText: raw });
    const first = search?.userIds?.[0];
    userId = typeof first === 'string' && first ? first.toLowerCase() : null;
  }
  if (!userId) return null;

  const [profile, companiesData, marketRes] = await Promise.all([
    proc(base, 'user.getUserById', { userId }),
    proc(base, 'company.getCompanies', { userId, perPage: 100 }),
    fetchMarket(base),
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

  let ppPerDay = 0;
  let wagesPerDay = 0;
  let activeCompanies = 0;
  for (let i = 0; i < rawCompanies.length; i++) {
    const prod = computeCompanyDailyProduction({
      comp: rawCompanies[i],
      roster: rosters[i],
      itemsConfig: GAME_CONFIG_ITEMS as any,
    });
    if (prod.isDisabled) continue;
    ppPerDay += prod.employeesPPPerDay || 0;
    wagesPerDay += prod.wagesPerDay || 0;
    activeCompanies += 1;
  }
  if (ppPerDay <= 0) return null;

  const rows = rankedRows(marketRes, ppPerDay, wagesPerDay);
  const safeLimit = Math.max(1, Math.min(20, Math.trunc(limit) || 10));

  return {
    username: String(profile?.username || raw),
    userId,
    ppPerDay,
    wagesPerDay,
    activeCompanies,
    rows: rows.slice(0, safeLimit),
  };
}

function priceText(price: number): string {
  if (price >= 100) return price.toFixed(0);
  if (price >= 1) return price.toFixed(2);
  if (price >= 0.01) return price.toFixed(4);
  return price.toFixed(5);
}

/** Tabel monospace sempit. Tanpa harga 28 char/baris; dengan harga 36 char/baris. */
export function profitTable(report: ProfitReport, showPrice = false): string {
  const header = showPrice
    ? `${'#'}  ${'ITEM'.padEnd(12)}  ${'PRICE'.padStart(6)}  ${'PROFIT/HARI'.padStart(11)}`
    : `${'#'}  ${'ITEM'.padEnd(12)}  ${'PROFIT/HARI'.padStart(11)}`;
  const lines = report.rows.map((row, i) => {
    const rank = String(i + 1);
    const name = clip(row.name, 12).padEnd(12);
    const profit = `${row.profitPerDay.toFixed(2)} G`.padStart(11);
    if (showPrice) {
      return `${rank}  ${name}  ${priceText(row.price).padStart(6)}  ${profit}`;
    }
    return `${rank}  ${name}  ${profit}`;
  });
  return [header, ...lines].join('\n');
}

/** Footer persis satu baris sesuai permintaan. */
export function profitFooter(report: ProfitReport): string {
  return `PP ${Math.round(report.ppPerDay)}/hari · upah ${report.wagesPerDay.toFixed(2)} G/hari`;
}
