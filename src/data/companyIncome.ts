import { computeCompanyDailyProduction } from '../components/production';
import { GAME_ITEMS } from './gameConfig';

export interface CompanyIncomeData {
  companies: any[];
  rosterByCompanyId: Record<string, any>;
  marketItems?: any[];
}

export interface CompanyIncome {
  /** Profit karyawan per hari, engine tidak masuk (sama seperti /tools/pabrik). */
  profit: number;
  /** Net per PP terbaik dari estimasi /saya/pabrik. */
  bestNetPerPP: number;
}

/**
 * Sumber angka yang sama dengan FactoryToolsPanel `/tools/pabrik`.
 * Dipakai optimizer supaya baseline companies tidak ditebak dari field profil.
 */
export function computeCompanyIncome(
  data: CompanyIncomeData | null | undefined,
  fallbackPrices: Record<string, number> = {},
): CompanyIncome {
  if (!data) return { profit: 0, bestNetPerPP: 0 };

  const priceByItem: Record<string, number> = { ...fallbackPrices };
  for (const item of data.marketItems ?? []) {
    const code = item?.item || item?.itemCode || item?.code;
    const price = Number(item?.price);
    if (code && Number.isFinite(price)) priceByItem[String(code)] = price;
  }

  let profit = 0;
  let bestNetPerPP = 0;
  for (const comp of data.companies ?? []) {
    const id = String(comp?._id || comp?.id || '');
    const prod = computeCompanyDailyProduction({
      comp,
      roster: data.rosterByCompanyId[id],
      itemsConfig: GAME_ITEMS,
    });
    const price = Number(priceByItem[prod.itemCode] ?? 0);
    let material = 0;
    const needs = (GAME_ITEMS as Record<string, any>)[prod.itemCode]?.productionNeeds as
      | Record<string, number>
      | undefined;
    if (needs) {
      for (const [rawCode, ratio] of Object.entries(needs)) {
        material += (Number(ratio) || 0) * Number(priceByItem[rawCode] ?? 0);
      }
    }
    const valuePerPP = prod.ppPerUnit > 0 ? (price - material) / prod.ppPerUnit : 0;
    bestNetPerPP = Math.max(bestNetPerPP, valuePerPP);
    profit += (prod.employeesPPPerDay || 0) * valuePerPP - (prod.wagesPerDay || 0);
  }
  return { profit, bestNetPerPP };
}
