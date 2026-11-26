// functions/api/_shared/profitRanking.ts
// Ranking profit per item dengan batas company skill, mode buy/internal, dan saran ganti produksi.

import {
  computeCompanyDailyProduction,
  MAX_AE_LEVEL,
} from '../../../src/components/production';
import { GAME_CONFIG_ITEMS, type RawGameItem } from '../../../src/data/gameConfigSnapshot';
import { ECONOMIC_SKILL_MAP, MAX_SKILL_LEVEL } from '../../../src/data/combatConfig';

const ID_REGEX = /(?:user\/)?([a-f0-9]{24})/i;
const CONCRETE_SWITCH_COST = 5;

export type ProfitMode = 'auto' | 'buy' | 'internal';

export interface ProfitRow {
  code: string;
  name: string;
  price: number;
  profitPerDay: number; // total for selected company count
  profitPerCompany: number;
  mode: 'buy' | 'internal';
  internalSplit?: { targetCode: string; inputCode: string; targetCompanies: number; inputCompanies: number };
}

export interface SwitchSuggestion {
  fromCode: string;
  fromName: string;
  toCode: string;
  toName: string;
  deltaPerDay: number;
  disabled: boolean;
  companyId: string;
}

export interface ProfitReport {
  username: string;
  userId: string;
  ppPerDay: number;
  wagesPerDay: number;
  activeCompanies: number;
  totalCompanies: number;
  companyLimit: number;
  selectedCompanies: number;
  rows: ProfitRow[];
  concretePrice: number;
  switchCount: number;
  switchCostConcrete: number;
  switchCostGold: number;
  paybackDays: number | null;
  suggestions: SwitchSuggestion[];
  mode: ProfitMode;
}

async function proc(base: string, name: string, input: Record<string, unknown>): Promise<any | null> {
  try {
    const qs = new URLSearchParams(Object.entries(input).map(([k, v]) => [k, String(v)])).toString();
    const res = await fetch(`${base}/api/players/${name}?${qs}`, { headers: { Accept: 'application/json' } });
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
    if (typeof entry === 'string' || typeof entry === 'number') ids.push(String(entry));
    else if (entry && typeof entry === 'object') {
      const id = entry._id || entry.id || entry.companyId || entry.company;
      if (id) ids.push(String(id));
    }
  }
  return [...new Set(ids)];
}

export function profitItemName(code: string): string {
  return String(code || '')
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

async function fetchMarket(base: string): Promise<any | null> {
  try {
    const res = await fetch(`${base}/api/tracker/market-overview`, { headers: { Accept: 'application/json' } });
    return res.ok ? await res.json() : null;
  } catch (err) {
    console.log(`[PROFIT] market-overview error: ${err}`);
    return null;
  }
}

function companySlotsFromProfile(profile: any): number {
  if (profile?.unlimitedCompanies) return Infinity;
  const def = ECONOMIC_SKILL_MAP.companies;
  const free = Math.max(0, Math.round(def.base));
  const userLevel = Number(profile?.leveling?.level ?? profile?.level ?? 0);
  if (userLevel < def.unlockAtLevel) return free;
  const skills = profile?.skills || {};
  const companiesSkill = skills?.companies || {};
  const level = Math.max(0, Math.min(MAX_SKILL_LEVEL, Math.round(Number(companiesSkill?.level ?? companiesSkill?.value ?? 0))));
  const prestige = Math.max(0, Math.round(Number(companiesSkill?.prestige ?? 0)));
  return free + level + prestige;
}

interface CompanyProd {
  companyId: string;
  itemCode: string;
  isDisabled: boolean;
  ppPerDay: number;
  wagesPerDay: number;
}

function avgCompanyStats(companies: CompanyProd[], selectedCount: number): { pp: number; wages: number } {
  const active = companies.filter((c) => !c.isDisabled);
  const pool = active.length > 0 ? active : companies;
  const sorted = [...pool].sort((a, b) => b.ppPerDay - a.ppPerDay).slice(0, Math.max(1, selectedCount));
  const totalPP = sorted.reduce((s, c) => s + c.ppPerDay, 0);
  const totalWages = sorted.reduce((s, c) => s + c.wagesPerDay, 0);
  const n = sorted.length || 1;
  return { pp: totalPP / n, wages: totalWages / n };
}

function calcItemProfit(
  meta: RawGameItem,
  priceByItem: Record<string, number>,
  companyPP: number,
  companyWages: number,
  mode: ProfitMode,
): ProfitRow | null {
  const ppT = Number(meta?.productionPoints) || 0;
  if (!meta?.isTradable || ppT <= 0) return null;
  const priceT = priceByItem[meta.code];
  if (!Number.isFinite(priceT)) return null;

  const needs = meta.productionNeeds || {};
  let materialBuy = 0;
  for (const [inputCode, qty] of Object.entries(needs)) {
    const inputPrice = priceByItem[inputCode];
    if (!Number.isFinite(inputPrice)) return null;
    materialBuy += (Number(qty) || 0) * inputPrice;
  }

  const netBuyPerPP = (priceT - materialBuy) / ppT;
  const profitBuyPerCompany = companyPP * netBuyPerPP - companyWages;

  let profitIntPerCompany = -Infinity;
  let intSplit: ProfitRow['internalSplit'];
  const inputCodes = Object.keys(needs);
  if (inputCodes.length === 1) {
    const inputCode = inputCodes[0];
    const qtyNeeded = Number(needs[inputCode]);
    const inputMeta = (GAME_CONFIG_ITEMS as any)[inputCode] as RawGameItem | undefined;
    const ppI = Number(inputMeta?.productionPoints || 0);
    const inputPrice = priceByItem[inputCode];
    if (inputMeta && ppI > 0 && Number.isFinite(inputPrice)) {
      const totalPPUnit = ppT + qtyNeeded * ppI;
      // 1 company slot total split proportionally in PP units: target and input
      const targetShare = ppT / totalPPUnit;
      const inputShare = (qtyNeeded * ppI) / totalPPUnit;
      // Revenue only from target output produced by targetShare of company PP
      const outputPerCompanyPP = companyPP / ppT; // units target per company if 100% target
      const targetOutput = outputPerCompanyPP * targetShare;
      const revenue = targetOutput * priceT;
      // Wages: one full company slot equivalent cost assumed same wages
      profitIntPerCompany = revenue - companyWages;
      intSplit = {
        targetCode: meta.code,
        inputCode,
        targetCompanies: targetShare,
        inputCompanies: inputShare,
      };
    }
  }

  const finalMode: 'buy' | 'internal' = mode === 'buy'
    ? 'buy'
    : mode === 'internal' && Number.isFinite(profitIntPerCompany)
      ? 'internal'
      : profitIntPerCompany > profitBuyPerCompany
        ? 'internal'
        : 'buy';

  const perCompany = finalMode === 'internal' ? profitIntPerCompany : profitBuyPerCompany;
  return {
    code: meta.code,
    name: profitItemName(meta.code),
    price: priceT,
    profitPerDay: perCompany, // caller multiplies by selected companies
    profitPerCompany: perCompany,
    mode: finalMode,
    internalSplit: finalMode === 'internal' ? intSplit : undefined,
  };
}

export async function buildEngineRanking(base: string, level: number): Promise<ProfitReport | null> {
  const lv = Math.max(1, Math.min(MAX_AE_LEVEL, Math.trunc(level) || 0));
  if (lv < 1) return null;
  const marketRes = await fetchMarket(base);
  if (!marketRes) return null;
  const priceByItem = priceMapFromMarket(marketRes);
  const concretePrice = Number(priceByItem.concrete) || 0;
  const ppPerDay = lv * 24;
  const rows: ProfitRow[] = [];
  for (const meta of Object.values(GAME_CONFIG_ITEMS) as RawGameItem[]) {
    const r = calcItemProfit(meta, priceByItem, ppPerDay, 0, 'buy');
    if (r) rows.push({ ...r, profitPerDay: r.profitPerCompany });
  }
  rows.sort((a, b) => b.profitPerDay - a.profitPerDay);
  if (rows.length === 0) return null;
  return {
    username: `AE ${lv}`,
    userId: '',
    ppPerDay,
    wagesPerDay: 0,
    activeCompanies: 0,
    totalCompanies: 0,
    companyLimit: 0,
    selectedCompanies: 1,
    rows,
    concretePrice,
    switchCount: 0,
    switchCostConcrete: 0,
    switchCostGold: 0,
    paybackDays: null,
    suggestions: [],
    mode: 'buy',
  };
}

export async function buildProfitRanking(
  base: string,
  userInput: string,
  limit = 10,
  mode: ProfitMode = 'auto',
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

  const details = await Promise.all(ids.map((companyId) => proc(base, 'company.getById', { companyId })));
  const rawCompanies = details.filter((c): c is Record<string, any> => Boolean(c));
  if (rawCompanies.length === 0) return null;

  const rosters = await Promise.all(rawCompanies.map(async (c) => {
    const id = String(c?._id || c?.id || '');
    return id ? proc(base, 'employee.getCompanyRoster', { companyId: id }) : null;
  }));

  const companies: CompanyProd[] = [];
  for (let i = 0; i < rawCompanies.length; i++) {
    const prod = computeCompanyDailyProduction({ comp: rawCompanies[i], roster: rosters[i], itemsConfig: GAME_CONFIG_ITEMS as any });
    companies.push({
      companyId: String(rawCompanies[i]?._id || rawCompanies[i]?.id || ''),
      itemCode: String(rawCompanies[i]?.itemCode || ''),
      isDisabled: !!prod.isDisabled,
      ppPerDay: Number(prod.employeesPPPerDay || 0),
      wagesPerDay: Number(prod.wagesPerDay || 0),
    });
  }

  const activeCompanies = companies.filter((c) => !c.isDisabled).length;
  const totalCompanies = companies.length;
  const companyLimitRaw = companySlotsFromProfile(profile);
  const companyLimit = Number.isFinite(companyLimitRaw) ? Math.max(0, Math.floor(companyLimitRaw)) : totalCompanies;
  const selectedCompanies = Math.max(1, Math.min(companyLimit || activeCompanies || totalCompanies, activeCompanies || totalCompanies));

  const { pp: avgPP, wages: avgWages } = avgCompanyStats(companies, selectedCompanies);
  const priceByItem = priceMapFromMarket(marketRes);
  const concretePrice = Number(priceByItem.concrete) || 0;

  const rows: ProfitRow[] = [];
  for (const meta of Object.values(GAME_CONFIG_ITEMS) as RawGameItem[]) {
    const r = calcItemProfit(meta, priceByItem, avgPP, avgWages, mode);
    if (!r) continue;
    rows.push({ ...r, profitPerDay: r.profitPerCompany * selectedCompanies });
  }
  rows.sort((a, b) => b.profitPerDay - a.profitPerDay);

  const safeLimit = Math.max(1, Math.min(20, Math.trunc(limit) || 10));
  const topRows = rows.slice(0, safeLimit);

  // Suggestions: companies that should switch to best item within skill limit
  const best = topRows[0];
  const allSuggestions: SwitchSuggestion[] = [];
  if (best) {
    const byDeltaAsc = [...companies].sort((a, b) => {
      const da = best.profitPerCompany - (rows.find((r) => r.code === a.itemCode)?.profitPerCompany ?? 0);
      const db = best.profitPerCompany - (rows.find((r) => r.code === b.itemCode)?.profitPerCompany ?? 0);
      return db - da;
    });
    const canEnable = Math.max(0, companyLimit - activeCompanies);
    let enabledCount = 0;
    const activeSortedWorst = [...companies]
      .filter((c) => !c.isDisabled)
      .sort((a, b) => {
        const pa = rows.find((r) => r.code === a.itemCode)?.profitPerCompany ?? 0;
        const pb = rows.find((r) => r.code === b.itemCode)?.profitPerCompany ?? 0;
        return pa - pb;
      });
    let swapIdx = 0;
    for (const c of byDeltaAsc) {
      const current = rows.find((r) => r.code === c.itemCode);
      const currentPerCompany = current?.profitPerCompany ?? 0;
      const delta = best.profitPerCompany - currentPerCompany;
      if (delta <= 0.01) continue;
      if (c.itemCode === best.code) continue;

      if (c.isDisabled) {
        if (enabledCount < canEnable) {
          allSuggestions.push({ fromCode: c.itemCode, fromName: profitItemName(c.itemCode), toCode: best.code, toName: best.name, deltaPerDay: delta, disabled: true, companyId: c.companyId });
          enabledCount++;
        } else {
          // Limit skill penuh: sarankan swap dengan active terburuk
          const worst = activeSortedWorst[swapIdx];
          if (worst && worst.itemCode !== best.code) {
            const worstProfit = rows.find((r) => r.code === worst.itemCode)?.profitPerCompany ?? 0;
            const swapDelta = best.profitPerCompany - worstProfit;
            if (swapDelta > 0.01) {
              allSuggestions.push({
                fromCode: worst.itemCode,
                fromName: `${profitItemName(worst.itemCode)} (disable) / ${profitItemName(c.itemCode)} (enable)`,
                toCode: best.code,
                toName: best.name,
                deltaPerDay: swapDelta,
                disabled: true,
                companyId: worst.companyId,
              });
              swapIdx++;
            }
          }
        }
      } else {
        allSuggestions.push({ fromCode: c.itemCode, fromName: profitItemName(c.itemCode), toCode: best.code, toName: best.name, deltaPerDay: delta, disabled: false, companyId: c.companyId });
      }
    }
  }

  const switchCostConcrete = allSuggestions.length * CONCRETE_SWITCH_COST;
  const switchCostGold = switchCostConcrete * concretePrice;
  const totalDelta = allSuggestions.reduce((s, x) => s + x.deltaPerDay, 0);
  const paybackDays = totalDelta > 0 ? switchCostGold / totalDelta : null;
  const suggestions = allSuggestions.slice(0, 5);

  const ppPerDay = avgPP * selectedCompanies;
  const wagesPerDay = avgWages * selectedCompanies;

  return {
    username: String(profile?.username || raw),
    userId,
    ppPerDay,
    wagesPerDay,
    activeCompanies,
    totalCompanies,
    companyLimit,
    selectedCompanies,
    rows: topRows,
    concretePrice,
    switchCount: allSuggestions.length,
    switchCostConcrete,
    switchCostGold,
    paybackDays,
    suggestions,
    mode,
  };
}

function priceText(price: number): string {
  if (price >= 100) return price.toFixed(0);
  if (price >= 1) return price.toFixed(2);
  if (price >= 0.01) return price.toFixed(4);
  return price.toFixed(5);
}

export function profitTable(report: ProfitReport, showPrice = false): string {
  const header = showPrice
    ? `${'#'}  ${'ITEM'.padEnd(10)}  ${'MODE'.padEnd(3)}  ${'PRICE'.padStart(6)}  ${'PROFIT/HARI'.padStart(11)}`
    : `${'#'}  ${'ITEM'.padEnd(12)}  ${'MODE'.padEnd(3)}  ${'PROFIT/HARI'.padStart(11)}`;
  const lines = report.rows.map((row, i) => {
    const rank = String(i + 1);
    const name = clip(row.name, showPrice ? 10 : 12).padEnd(showPrice ? 10 : 12);
    const mode = (row.mode === 'internal' ? 'INT' : 'BUY').padEnd(3);
    const profit = `${row.profitPerDay.toFixed(2)} G`.padStart(11);
    if (showPrice) return `${rank}  ${name}  ${mode}  ${priceText(row.price).padStart(6)}  ${profit}`;
    return `${rank}  ${name}  ${mode}  ${profit}`;
  });
  return [header, ...lines].join('\n');
}

export function profitFooter(report: ProfitReport): string {
  const slot = report.companyLimit > 0 ? `${report.selectedCompanies}/${report.totalCompanies} company (limit skill ${report.companyLimit})` : `${report.selectedCompanies} company`;
  return `${slot} · PP ${Math.round(report.ppPerDay)}/hari · upah ${report.wagesPerDay.toFixed(2)} G/hari`;
}