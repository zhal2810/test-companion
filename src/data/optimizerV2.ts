// Optimizer v2 — prestige per skill, ekonomi & companies.
// Wrapping engine lama: tidak mengubah perilaku caller lama (Discord, bursa).

import {
  COMBAT_SKILLS,
  ECONOMIC_SKILLS,
  ECONOMIC_SKILL_MAP,
  MAX_SKILL_LEVEL,
  clampLevel,
  computeCombatEconomy,
  computeCombatStats,
  emptyEconomicSkillLevels,
  emptySkillLevels,
  skillTotalCost,
} from './combatConfig';
import type {
  BuildCandidate,
  CombatSettings,
  CombatSkillKey,
  CombatStats,
  EconomicSkillKey,
  GearPiece,
  GearSlot,
  SimSettings,
  UnitGear,
} from './combatConfig';

/** Goal lama tetap dikenal supaya saved build lama tidak rusak. */
export type OptimizeGoal = 'soldier' | 'profiteer'
  | 'money' | 'cases' | 'food' | 'hits' | 'dph' | 'dpd';

/** Satu rate gabungan bounty + kontrak, dibayar per 1.000 damage. */
export interface IncomeAssumptions {
  cases: number;
  redCases: number;
  scrap: number;
  work: number;
  loot: number;
  /** Field lama; dibaca sebagai fallback kalau `ratePer1k` tidak ada. */
  bounty?: number;
  ratePer1k?: number;
}

export const DEFAULT_INCOME: IncomeAssumptions = {
  cases: 0,
  redCases: 0,
  scrap: 0,
  work: 0,
  loot: 0,
  ratePer1k: 0.08,
};

export function incomeRate(a: IncomeAssumptions): number {
  const n = Number(a.ratePer1k ?? a.bounty ?? 0);
  return Number.isFinite(n) ? Math.max(0, n) : 0;
}

export type BattleLootMode = 'off' | 'ceiling' | 'average';

export interface CostFactors {
  cases: boolean;
  scrap: boolean;
  companies: boolean;
  battleLoot: BattleLootMode;
  baseIncome: boolean;
}

export const DEFAULT_COST_FACTORS: CostFactors = {
  cases: true,
  scrap: true,
  companies: true,
  battleLoot: 'average',
  baseIncome: true,
};

export type SkillPinKey = CombatSkillKey | EconomicSkillKey;
export type SkillPins = Partial<Record<SkillPinKey, boolean>>;

/**
 * Cakupan optimasi saat generate build.
 * - `both`: skill + gear (perilaku lama).
 * - `skills`: gear dikunci dari `currentGear`, hanya skill/prestige/ekonomi yang dicari.
 * - `gear`: plan + ekonomi tetap, hanya gear/tier/ammo/food yang dicari.
 */
export type OptimizeScope = 'both' | 'skills' | 'gear';

/** Battle loot /1k damage: ~0,082 round + 0,034 drop battle. Kontrak tidak termasuk — satu-satunya sumber kontrak ada di `ratePer1k`. */
export const BATTLE_LOOT_PER_1K: Record<BattleLootMode, number> = {
  off: 0,
  ceiling: 0.034,
  average: 0.116,
};

export interface CompanySlot {
  engine: number;
  good: string | null;
  workerProfit: number | null;
  ppValue: number | null;
  override: number | null;
}

export function emptyCompanySlot(engine = 7): CompanySlot {
  return { engine, good: null, workerProfit: null, ppValue: null, override: null };
}

export interface SkillPlan {
  base: Record<CombatSkillKey, number>;
  prestige: Record<CombatSkillKey, number>;
}

/** Skill ekonomi (energy, production, companies, management) — display + budget. */
export interface EconomicSkillPlan {
  level: Record<EconomicSkillKey, number>;
  prestige: Record<EconomicSkillKey, number>;
}

export interface OptimizerContext {
  level: number;
  pointsPerLevel: number;
  /** Total skill point dari profil. Kalau ada, dipakai daripada level × pointsPerLevel. */
  totalSkillPoints?: number | null;
  /** Skill ekonomi yang ikut memakan poin & PP. Null = pakai `lockedNonCombatPoints` saja. */
  economicPlan?: EconomicSkillPlan | null;
  lockedNonCombatPoints: number;
  prestigePoints: number;
  settings: CombatSettings;
  gearOptions: Record<GearSlot, GearPiece[]>;
  assumptions: IncomeAssumptions;
  companies: CompanySlot[];
  /** UI "Any # of companies" — lewati batas slot skill companies. */
  unlimitedCompanies?: boolean;
  /** Window combat 1–24 jam. Null = otomatis (8h saat pill, 24h tanpa pill). */
  windowHours?: number | null;
  /** Skill yang dikunci level & prestigenya; sisanya bebas dioptimasi. */
  pins?: SkillPins;
  costFactors?: CostFactors;
  /** Override rate battle loot per 1k, untuk membandingkan kartu referensi. */
  battleLootRate?: number;
  /** Gear beku: dipakai apa adanya, tanpa lewat genome tier/offset. */
  fixedGear?: UnitGear;
  /** Kap beam optimizePlan; dipakai smoke perbandingan 300 vs 3000. */
  beamCap?: number;
  /** Target damage/hari untuk Soldier. 0 / null = maksimum. */
  targetDamage?: number | null;
  /** Target case/hari untuk Profiteer. 0 / null = maksimum. */
  targetCases?: number | null;
  /** Progress NSGA-II (0..1). */
  onProgress?: (fraction: number) => void;
  /** Ukuran populasi NSGA-II. Default 40. */
  popSize?: number;
  /** Jumlah generasi NSGA-II. Default 16. */
  generations?: number;
  goal: OptimizeGoal;
}

export interface PlanUsage {
  skillPointsUsed: number;
  skillPointsTotal: number;
  skillPointsLeft: number;
  prestigeUsed: number;
  prestigeTotal: number;
  prestigeLeft: number;
}

/** Total PP kumulatif untuk n level prestige: 1, 3, 7, 15, ... */
export function prestigeCost(n: number): number {
  const k = Math.max(0, Math.round(n || 0));
  return k === 0 ? 0 : 2 ** k - 1;
}

/** Prestige tertinggi yang masih bisa dibayar oleh total PP (1, 3, 7, 15, …). */
export function maxAffordablePrestige(prestigePoints: number): number {
  const pp = Math.max(0, Math.floor(Number(prestigePoints) || 0));
  return Math.min(6, Math.floor(Math.log2(pp + 1)));
}

export function emptySkillPlan(): SkillPlan {
  return {
    base: emptySkillLevels(),
    prestige: emptySkillLevels(),
  };
}

export function emptyEconomicPlan(): EconomicSkillPlan {
  return {
    level: emptyEconomicSkillLevels(),
    prestige: emptyEconomicSkillLevels(),
  };
}

export function economicSkillCost(plan: EconomicSkillPlan): number {
  return ECONOMIC_SKILLS.reduce((sum, def) => sum + skillTotalCost(plan.level[def.key] ?? 0), 0);
}

export function economicPrestigeCost(plan: EconomicSkillPlan): number {
  return ECONOMIC_SKILLS.reduce((sum, def) => sum + prestigeCost(plan.prestige[def.key] ?? 0), 0);
}

export function effectiveLevels(plan: SkillPlan): Record<CombatSkillKey, number> {
  const out = emptySkillLevels();
  for (const def of COMBAT_SKILLS) {
    out[def.key] = clampLevel(plan.base[def.key] ?? 0, MAX_SKILL_LEVEL) + Math.max(0, plan.prestige[def.key] ?? 0);
  }
  return out;
}

export function settingsForPlan(ctx: OptimizerContext, plan: SkillPlan): CombatSettings {
  const autoHours = ctx.settings.pillEnabled ? 8 : 24;
  const hours = ctx.windowHours == null
    ? autoHours
    : Math.max(1, Math.min(24, Math.round(ctx.windowHours)));
  return {
    ...ctx.settings,
    // Model war planner: pill = window 8 jam, tanpa pill = 24 jam,
    // kecuali user memilih window 1–24 jam secara eksplisit.
    hoursPerDay: hours,
    prestigeLevel: ctx.prestigePoints,
    prestigeBySkill: { ...plan.prestige },
    critOnLandedHit: true,
    twoPhasePill: true,
  };
}

/** Ekonomi dihitung sebagai mode 24 jam tanpa pill, terlepas dari toggle combat. */
export function economySettingsForPlan(ctx: OptimizerContext, plan: SkillPlan): CombatSettings {
  return {
    ...settingsForPlan(ctx, plan),
    pillEnabled: false,
    hoursPerDay: 24,
  };
}

export function planUsage(ctx: OptimizerContext, plan: SkillPlan): PlanUsage {
  const reportedTotal = Number(ctx.totalSkillPoints);
  const skillPointsTotal = Number.isFinite(reportedTotal) && reportedTotal > 0
    ? Math.round(reportedTotal)
    : Math.max(0, Math.round(ctx.level * ctx.pointsPerLevel));
  const economicPoints = ctx.economicPlan ? economicSkillCost(ctx.economicPlan) : 0;
  const skillPointsUsed = COMBAT_SKILLS.reduce(
    (sum, def) => sum + skillTotalCost(plan.base[def.key] ?? 0, MAX_SKILL_LEVEL),
    ctx.lockedNonCombatPoints + economicPoints,
  );
  const economicPP = ctx.economicPlan ? economicPrestigeCost(ctx.economicPlan) : 0;
  const prestigeUsed = COMBAT_SKILLS.reduce((sum, def) => sum + prestigeCost(plan.prestige[def.key] ?? 0), economicPP);
  return {
    skillPointsTotal,
    skillPointsUsed,
    skillPointsLeft: skillPointsTotal - skillPointsUsed,
    prestigeUsed,
    prestigeTotal: ctx.prestigePoints,
    prestigeLeft: ctx.prestigePoints - prestigeUsed,
  };
}

export interface ImportedPlan {
  plan: SkillPlan;
  trimmed: number;
  requestedPP: number;
  warning: string | null;
}

export interface ImportedPlans {
  combat: SkillPlan;
  economic: EconomicSkillPlan;
  trimmed: number;
  requestedPP: number;
  warning: string | null;
}

/**
 * Import profil. `level` = base (maks 10), `prestige` = bonus level.
 * Level efektif (base + prestige) dipertahankan supaya DPH/DPD tidak turun.
 * PP dipakai bersama oleh skill combat + ekonomi. Kalau total lebih besar dari
 * salary PP, prestige terkecil dipangkas dulu (prioritas tertinggi dipertahankan).
 */
export function importPlansDetailed(
  raw: Record<string, { level?: number; prestige?: number } | undefined> | undefined,
  prestigePoints: number,
): ImportedPlans {
  const pp = Math.max(0, Math.floor(Number(prestigePoints) || 0));
  const combat = emptySkillPlan();
  const economic = emptyEconomicPlan();

  for (const def of COMBAT_SKILLS) {
    const entry = raw?.[def.key];
    combat.base[def.key] = clampLevel(Number(entry?.level) || 0, MAX_SKILL_LEVEL);
    combat.prestige[def.key] = Math.max(0, Math.round(Number(entry?.prestige) || 0));
  }
  for (const def of ECONOMIC_SKILLS) {
    const entry = raw?.[def.key];
    economic.level[def.key] = clampLevel(Number(entry?.level) || 0, MAX_SKILL_LEVEL);
    economic.prestige[def.key] = Math.max(0, Math.round(Number(entry?.prestige) || 0));
  }

  const totalPP = () =>
    COMBAT_SKILLS.reduce((sum, def) => sum + prestigeCost(combat.prestige[def.key] ?? 0), 0) +
    economicPrestigeCost(economic);
  const requestedPP = totalPP();
  let used = requestedPP;
  let trimmed = 0;

  while (used > pp) {
    // Trim dari prestige terkecil — prestige tertinggi dipertahankan, combat didahulukan saat tie.
    const target = [
      ...COMBAT_SKILLS.map((def) => ({ group: 'combat' as const, key: def.key, level: combat.prestige[def.key] ?? 0 })),
      ...ECONOMIC_SKILLS.map((def) => ({ group: 'economic' as const, key: def.key, level: economic.prestige[def.key] ?? 0 })),
    ]
      .filter((entry) => entry.level > 0)
      .sort((a, b) => a.level - b.level)[0];
    if (!target) break;
    if (target.group === 'combat') {
      const key = target.key as CombatSkillKey;
      combat.prestige[key] = (combat.prestige[key] ?? 0) - 1;
    } else {
      const key = target.key as EconomicSkillKey;
      economic.prestige[key] = (economic.prestige[key] ?? 0) - 1;
    }
    trimmed += 1;
    used = totalPP();
  }

  return {
    combat,
    economic,
    trimmed,
    requestedPP,
    warning: trimmed > 0
      ? `Prestige profil butuh ${requestedPP} PP (combat + ekonomi), tersedia ${pp} PP. ${trimmed} level prestige dipangkas (prioritas tertinggi dipertahankan).`
      : null,
  };
}

export function importSkillPlanDetailed(
  raw: Record<string, { level?: number; prestige?: number } | undefined> | undefined,
  prestigePoints: number,
): ImportedPlan {
  const result = importPlansDetailed(raw, prestigePoints);
  return {
    plan: result.combat,
    trimmed: result.trimmed,
    requestedPP: result.requestedPP,
    warning: result.warning,
  };
}

export function importSkillPlan(
  raw: Record<string, { level?: number; prestige?: number } | undefined> | undefined,
  prestigePoints: number,
): SkillPlan {
  return importPlansDetailed(raw, prestigePoints).combat;
}

export function companySlotProfit(slot: CompanySlot): number {
  if (slot.engine <= 0) return 0;
  if (slot.override !== null && Number.isFinite(slot.override)) return slot.override;
  const worker = Number.isFinite(slot.workerProfit) ? (slot.workerProfit as number) : 0;
  const pp = Number.isFinite(slot.ppValue) ? (slot.ppValue as number) : 0;
  return worker + slot.engine * 24 * pp;
}

/** Slot gratis + level skill companies + prestige. `Infinity` jika any-companies. */
export function companySlotsFor(ctx: OptimizerContext): number {
  if (ctx.unlimitedCompanies) return Infinity;
  const def = ECONOMIC_SKILL_MAP.companies;
  const free = Math.max(0, Math.round(def.base));
  if (ctx.level < def.unlockAtLevel) return free;
  const econ = ctx.economicPlan;
  const level = clampLevel(econ?.level.companies ?? 0, MAX_SKILL_LEVEL);
  const prestige = Math.max(0, Math.round(econ?.prestige.companies ?? 0));
  return free + level + prestige;
}

/** Ambil N company paling cuan; override menang. */
export function companyDailyProfit(slots: CompanySlot[], limit = Infinity): number {
  const active = slots.filter((slot) => slot.engine > 0);
  if (!Number.isFinite(limit)) {
    return active.reduce((sum, slot) => sum + companySlotProfit(slot), 0);
  }
  const count = Math.max(0, Math.floor(limit));
  return active
    .map(companySlotProfit)
    .sort((a, b) => b - a)
    .slice(0, count)
    .reduce((sum, v) => sum + v, 0);
}

function simSettingsFor(ctx: OptimizerContext): SimSettings {
  return {
    numHits: 100,
    // Source tunggal: rate bounty + kontrak sudah digabung di satu field.
    bountyPer1000: incomeRate(ctx.assumptions),
    case1Price: ctx.assumptions.cases,
    case2Price: ctx.assumptions.redCases,
    scrapPrice: ctx.assumptions.scrap,
    steelPrice: 0,
    scrapConsumedPrice: 0,
  };
}

export interface EconomyBreakdown {
  ammo: number;
  food: number;
  pill: number;
  gear: number;
  cases: number;
  redCases: number;
  scrap: number;
  battleLoot: number;
  /** Rate gabungan bounty + kontrak. `bounty` dipertahankan sebagai alias. */
  rate: number;
  bounty: number;
  companies: number;
  managerWork: number;
  selfWork: number;
}

export interface EconomyView {
  net: number;
  /** totalCost − revenue, dibulatkan ke 0 kalau build justru untung. */
  netCost: number;
  /** Net cost bertanda: negatif = untung. */
  netCostSigned: number;
  netPer1k: number;
  lootProfit: number;
  cases: number;
  food: number;
  hits: number;
  damage: number;
  costPer1k: number;
  netCostPer1k: number;
  supplies: { code: string; units: number }[];
  breakdown: EconomyBreakdown;
}

/**
 * `mode = 'economy'` (default) → sesi 24h tanpa pill, dipakai optimizer & goal.
 * `mode = 'combat'` → sesi aktif (pill 8h / non-pill 24h), dipakai kartu build
 * supaya baris Pill dan damage/8h cocok dengan referensi.
 */
export function economyFor(
  ctx: OptimizerContext,
  plan: SkillPlan,
  gear: UnitGear,
  _stats?: CombatStats,
  mode: 'economy' | 'combat' = 'economy',
): EconomyView {
  const sessionSettings = mode === 'combat'
    ? settingsForPlan(ctx, plan)
    : economySettingsForPlan(ctx, plan);
  const levels = effectiveLevels(plan);
  const finalStats = computeCombatStats(levels, gear, sessionSettings);
  const factors: CostFactors = {
    ...DEFAULT_COST_FACTORS,
    ...ctx.costFactors,
    // Profiteer tanpa case bernilai cuma mengejar jumlah case mentah.
    ...(ctx.goal === 'profiteer' ? { cases: true } : {}),
  };
  const raw = computeCombatEconomy(
    finalStats,
    gear,
    simSettingsFor(ctx),
    sessionSettings,
    levels.lootChance,
    0,
  );
  const companies = factors.companies ? companyDailyProfit(ctx.companies, companySlotsFor(ctx)) : 0;
  const work = factors.baseIncome ? (Number(ctx.assumptions.work) || 0) : 0;
  const loot = factors.baseIncome ? (Number(ctx.assumptions.loot) || 0) : 0;
  const casesIncome = factors.cases
    ? raw.case1Drops * raw.case1Price + raw.case2Drops * raw.case2Price
    : 0;
  const scrapIncome = factors.scrap ? raw.scrapRevenue : 0;
  const rateIncome = raw.bountyRevenue;
  const battleLootRate = Number.isFinite(ctx.battleLootRate)
    ? Math.max(0, Number(ctx.battleLootRate))
    : BATTLE_LOOT_PER_1K[factors.battleLoot];
  const battleLootIncome = (raw.damage / 1000) * battleLootRate;
  const totalCost = raw.totalCost;
  const net = casesIncome + scrapIncome + rateIncome + battleLootIncome + companies + work + loot - totalCost;
  const damage = Math.max(1, raw.damage);
  const netPer1k = (net / damage) * 1000;
  const netCostSigned = -net;
  const lootProfit = casesIncome + scrapIncome - totalCost;

  const supplies: { code: string; units: number }[] = [];
  if (gear.weapon) supplies.push({ code: gear.weapon.code, units: Math.ceil(raw.hits / 100) });
  if (gear.ammo) supplies.push({ code: gear.ammo.code, units: Math.ceil(raw.hits * ctx.settings.ammoPerHit) });
  if (gear.food) supplies.push({ code: gear.food.code, units: Math.ceil(raw.foodUnits) });

  return {
    net,
    netCost: Math.max(0, netCostSigned),
    netCostSigned,
    netPer1k,
    lootProfit,
    cases: raw.case1Drops + raw.case2Drops,
    food: raw.foodUnits,
    hits: raw.hits,
    damage: raw.damage,
    costPer1k: totalCost > 0 ? (totalCost / damage) * 1000 : 0,
    netCostPer1k: -netPer1k,
    supplies,
    breakdown: {
      ammo: raw.ammoCost,
      food: raw.foodCost,
      pill: raw.pillCost,
      gear: raw.wearCost,
      cases: factors.cases ? raw.case1Drops * raw.case1Price : 0,
      redCases: factors.cases ? raw.case2Drops * raw.case2Price : 0,
      scrap: scrapIncome,
      battleLoot: battleLootIncome,
      rate: rateIncome,
      bounty: rateIncome,
      companies,
      managerWork: work,
      selfWork: loot,
    },
  };
}

export function goalScore(goal: OptimizeGoal, eco: EconomyView, stats: CombatStats): number {
  switch (goal) {
    case 'soldier': return stats.dPD;
    case 'profiteer': return eco.cases;
    case 'money': return eco.net;
    case 'cases': return eco.cases;
    case 'food': return eco.food;
    case 'hits': return eco.hits;
    case 'dph': return stats.eDPHBurst;
    case 'dpd': return stats.dPD;
  }
}

function scorePlan(ctx: OptimizerContext, plan: SkillPlan, gear: UnitGear): number {
  const levels = effectiveLevels(plan);
  const stats = computeCombatStats(levels, gear, settingsForPlan(ctx, plan));
  if (ctx.goal === 'dph') return stats.eDPHBurst;
  if (ctx.goal === 'soldier' || ctx.goal === 'dpd') return stats.dPD;
  const eco = economyFor(ctx, plan, gear, stats);
  return goalScore(ctx.goal, eco, stats);
}

function canLevel(ctx: OptimizerContext, key: CombatSkillKey): boolean {
  const def = COMBAT_SKILLS.find((s) => s.key === key);
  return Boolean(def && ctx.level >= def.unlockAtLevel);
}

/**
 * Alokasi skill point & prestige. Budget dibagi sekali untuk semua skill,
 * bukan dua beam terpisah. State dikelompokkan per (SP, PP) supaya kombinasi
 * damage + sustain yang seimbang tidak terbuang saat beam di-potong.
 */
export function optimizePlan(
  ctx: OptimizerContext,
  source: SkillPlan,
  gear: UnitGear,
  mode: 'respec' | 'incremental' = 'respec',
): SkillPlan {
  // Damage goal mengunci loot chance. Profiteer membebaskannya supaya case
  // benar-benar bisa naik. Pin user selalu menang di atas aturan ini.
  const pins = ctx.pins ?? {};
  const locked = new Set<CombatSkillKey>(
    COMBAT_SKILLS
      .filter((def) => pins[def.key] || (ctx.goal !== 'profiteer' && def.key === 'lootChance'))
      .map((def) => def.key),
  );
  const totalSp = planUsage(ctx, source).skillPointsTotal;
  const lockedSp = ctx.lockedNonCombatPoints
    + (ctx.economicPlan ? economicSkillCost(ctx.economicPlan) : 0)
    + [...locked].reduce((sum, k) => sum + skillTotalCost(source.base[k] ?? 0, MAX_SKILL_LEVEL), 0);
  const lockedPp = (ctx.economicPlan ? economicPrestigeCost(ctx.economicPlan) : 0)
    + [...locked].reduce((sum, k) => sum + prestigeCost(source.prestige[k] ?? 0), 0);
  const spBudget = Math.max(0, totalSp - lockedSp);
  const ppBudget = Math.max(0, ctx.prestigePoints - lockedPp);

  const clone = (p: SkillPlan): SkillPlan => ({ base: { ...p.base }, prestige: { ...p.prestige } });
  const initial = clone(source);
  for (const def of COMBAT_SKILLS) {
    if (locked.has(def.key)) continue;
    initial.base[def.key] = mode === 'incremental' ? source.base[def.key] ?? 0 : 0;
    initial.prestige[def.key] = mode === 'incremental' ? source.prestige[def.key] ?? 0 : 0;
  }

  const maxPerSkill = maxAffordablePrestige(ctx.prestigePoints);
  type Opt = { base: number; prestige: number; sp: number; pp: number };
  const optionsFor = (key: CombatSkillKey): Opt[] => {
    if (!canLevel(ctx, key)) {
      const b = clampLevel(source.base[key] ?? 0, MAX_SKILL_LEVEL);
      const p = Math.max(0, source.prestige[key] ?? 0);
      return [{ base: b, prestige: p, sp: skillTotalCost(b, MAX_SKILL_LEVEL), pp: prestigeCost(p) }];
    }
    const minBase = mode === 'incremental' ? clampLevel(source.base[key] ?? 0, MAX_SKILL_LEVEL) : 0;
    const minPrestige = mode === 'incremental' ? Math.max(0, source.prestige[key] ?? 0) : 0;
    const raw: Opt[] = [];
    for (let b = minBase; b <= MAX_SKILL_LEVEL; b++) {
      const sp = skillTotalCost(b, MAX_SKILL_LEVEL);
      if (sp > spBudget) break;
      for (let p = minPrestige; p <= maxPerSkill; p++) {
        const pp = prestigeCost(p);
        if (pp > ppBudget) break;
        raw.push({ base: b, prestige: p, sp, pp });
      }
    }
    // Pareto per level efektif: buang opsi sama-sama lebih mahal dari opsi lain.
    const byEffective = new Map<number, Opt[]>();
    for (const opt of raw) {
      const eff = opt.base + opt.prestige;
      const list = byEffective.get(eff) ?? [];
      list.push(opt);
      byEffective.set(eff, list);
    }
    const kept: Opt[] = [];
    for (const list of byEffective.values()) {
      for (const opt of list) {
        const dominated = list.some((other) =>
          other !== opt && other.sp <= opt.sp && other.pp <= opt.pp
          && (other.sp < opt.sp || other.pp < opt.pp));
        if (!dominated) kept.push(opt);
      }
    }
    return kept;
  };

  const optimizedKeys = COMBAT_SKILLS.filter((d) => !locked.has(d.key)).map((d) => d.key);
  const proxyFor = (plan: SkillPlan, assigned: Set<CombatSkillKey>): SkillPlan => {
    const proxy = clone(plan);
    for (const key of optimizedKeys) {
      if (assigned.has(key)) continue;
      proxy.base[key] = source.base[key] ?? 0;
      proxy.prestige[key] = source.prestige[key] ?? 0;
    }
    return proxy;
  };

  interface State {
    plan: SkillPlan;
    sp: number;
    pp: number;
    assigned: Set<CombatSkillKey>;
    score: number;
  }

  let states: State[] = [{
    plan: initial,
    sp: 0,
    pp: 0,
    assigned: new Set(),
    score: scorePlan(ctx, proxyFor(initial, new Set()), gear),
  }];

  for (const key of optimizedKeys) {
    const next = new Map<string, State>();
    for (const state of states) {
      for (const opt of optionsFor(key)) {
        const sp = state.sp + opt.sp;
        const pp = state.pp + opt.pp;
        if (sp > spBudget || pp > ppBudget) continue;
        const plan = clone(state.plan);
        plan.base[key] = opt.base;
        plan.prestige[key] = opt.prestige;
        const assigned = new Set(state.assigned);
        assigned.add(key);
        const score = scorePlan(ctx, proxyFor(plan, assigned), gear);
        const sig = `${sp}:${pp}`;
        const candidate = { plan, sp, pp, assigned, score };
        const prev = next.get(sig);
        if (!prev || candidate.score > prev.score) next.set(sig, candidate);
      }
    }
    // Bin per SP/PP sebelum potong: skor proxyFor naik mengikuti SP yang
    // dipakai, jadi sort murni membuang state sustain yang seimbang.
    const bins = new Map<string, State>();
    for (const state of next.values()) {
      const bin = `${Math.floor(state.sp / 4)}:${state.pp}`;
      const prev = bins.get(bin);
      if (!prev || state.score > prev.score) bins.set(bin, state);
    }
    states = [...bins.values()].sort((a, b) => b.score - a.score).slice(0, ctx.beamCap ?? 300);
    if (!states.length) return initial;
  }

  let bestPlan = clone(initial);
  let bestScore = -Infinity;
  let bestPp = Infinity;
  let bestSp = Infinity;
  for (const state of states) {
    const score = scorePlan(ctx, state.plan, gear);
    const better = score > bestScore + 1e-9
      || (Math.abs(score - bestScore) <= 1e-9
        && (state.pp < bestPp || (state.pp === bestPp && state.sp < bestSp)));
    if (!better) continue;
    bestScore = score;
    bestPp = state.pp;
    bestSp = state.sp;
    bestPlan = state.plan;
  }
  return bestPlan;
}

export interface CombinedOptimizedPlan {
  combat: SkillPlan;
  economic: EconomicSkillPlan;
}

/**
 * Skill point & PP dipakai bersama: combat vs economic. Varian companies
 * diuji bersama optimizePlan supaya profit company benar-benar bersaing
 * dengan skill damage/sustain.
 */
export function optimizeCombinedPlan(
  ctx: OptimizerContext,
  sourceCombat: SkillPlan,
  sourceEconomic: EconomicSkillPlan | null,
  gear: UnitGear,
): CombinedOptimizedPlan {
  const source = sourceEconomic ?? emptyEconomicPlan();
  const cloneEconomic = (p: EconomicSkillPlan): EconomicSkillPlan => ({
    level: { ...p.level },
    prestige: { ...p.prestige },
  });
  const def = ECONOMIC_SKILL_MAP.companies;
  const totalSp = planUsage(ctx, sourceCombat).skillPointsTotal;
  const unlocked = ctx.level >= def.unlockAtLevel;
  const maxLevel = unlocked ? MAX_SKILL_LEVEL : 0;
  const maxPrestige = unlocked ? maxAffordablePrestige(ctx.prestigePoints) : 0;
  const levelChoices = [...new Set([
    0, 1, 2, 4, 7, MAX_SKILL_LEVEL,
    clampLevel(source.level.companies ?? 0, MAX_SKILL_LEVEL),
  ].filter((v) => v <= maxLevel))].sort((a, b) => a - b);
  const prestigeChoices = [...new Set([
    0, 1, 2, 3, 4, 6,
    Math.max(0, Math.round(source.prestige.companies ?? 0)),
  ].filter((v) => v <= maxPrestige))].sort((a, b) => a - b);

  const cache = new Map<string, SkillPlan>();
  let best: CombinedOptimizedPlan | null = null;
  let bestScore = -Infinity;
  let bestPp = Infinity;
  let bestSp = Infinity;

  for (const level of levelChoices) {
    for (const prestige of prestigeChoices) {
      const economic = cloneEconomic(source);
      economic.level.companies = level;
      economic.prestige.companies = prestige;
      const sp = economicSkillCost(economic);
      const pp = economicPrestigeCost(economic);
      if (sp > totalSp || pp > ctx.prestigePoints) continue;

      const variantCtx: OptimizerContext = { ...ctx, economicPlan: economic };
      // Goal damage tidak dipengaruhi slot company; cache cukup per budget.
      const key = ctx.goal === 'dpd' || ctx.goal === 'dph'
        ? `${sp}:${pp}`
        : `${sp}:${pp}:${companySlotsFor(variantCtx)}`;
      let combat = cache.get(key);
      if (!combat) {
        combat = optimizePlan(variantCtx, sourceCombat, gear, 'respec');
        cache.set(key, combat);
      }
      const stats = computeCombatStats(effectiveLevels(combat), gear, settingsForPlan(variantCtx, combat));
      const eco = economyFor(variantCtx, combat, gear, stats);
      const score = goalScore(ctx.goal, eco, stats);
      // Skor sama → hemat PP dulu, lalu poin. Ini bikin companies memakai
      // level (muncul di ringkasan Skills) sebelum memakai prestige.
      const better = score > bestScore + 1e-9
        || (Math.abs(score - bestScore) <= 1e-9 && (pp < bestPp || (pp === bestPp && sp < bestSp)));
      if (better) {
        bestScore = score;
        bestPp = pp;
        bestSp = sp;
        best = { combat, economic };
      }
    }
  }

  if (!best) {
    const economic = source;
    return {
      combat: optimizePlan({ ...ctx, economicPlan: economic }, sourceCombat, gear, 'respec'),
      economic,
    };
  }
  return best;
}

export interface GeneratedBuild extends BuildCandidate {
  key: string;
  plan: SkillPlan;
  economic: EconomicSkillPlan;
  eco: EconomyView;
  netCostPer1k: number;
  tier: number;
  setTier: number;
  gold?: boolean;
}

export interface OptimizedBuildResult {
  builds: GeneratedBuild[];
  /** Skill plan yang dipakai build ini (hasil iterasi skill ↔ gear). */
  plan: SkillPlan;
  /** Alokasi skill ekonomi yang ikut bersaing memakai poin & PP. */
  economicPlan: EconomicSkillPlan;
}

const GEAR_ORDER: GearSlot[] = ['weapon', 'helmet', 'chest', 'pants', 'boots', 'gloves', 'ammo', 'food'];

/**
 * Rarity referensi per tier. Optimizer sekarang memakai baseTier + offset
 * per slot (chest+pants satu gen), dan ammo/food dipilih terpisah.
 * `ammo`/`food` di tabel ini dipakai UI untuk snap saat mengunci gear.
 */
const GEAR_SETS: Record<number, Partial<Record<GearSlot, string>>> = {
  2: {
    weapon: 'rifle', helmet: 'helmet3', chest: 'chest3', pants: 'pants3',
    boots: 'boots3', gloves: 'gloves3', ammo: 'ammo', food: 'steak',
  },
  3: {
    weapon: 'sniper', helmet: 'helmet4', chest: 'chest4', pants: 'pants4',
    boots: 'boots4', gloves: 'gloves4', ammo: 'heavyAmmo', food: 'cookedFish',
  },
  4: {
    weapon: 'tank', helmet: 'helmet5', chest: 'chest5', pants: 'pants5',
    boots: 'boots5', gloves: 'gloves5', ammo: 'heavyAmmo', food: 'cookedFish',
  },
  5: {
    weapon: 'jet', helmet: 'helmet6', chest: 'chest6', pants: 'pants6',
    boots: 'boots6', gloves: 'gloves6', ammo: 'heavyAmmo', food: 'cookedFish',
  },
};

export const GEAR_SET_CODES = GEAR_SETS;
export const SET_TIERS = Object.keys(GEAR_SETS).map(Number).sort((a, b) => a - b);
export const SET_LABEL: Record<number, string> = {
  2: 'rare', 3: 'epic', 4: 'legendary', 5: 'mythic',
};

/** Slot yang rarity-nya boleh menyimpang dari baseTier. chest+pants satu gen. */
const OFFSET_SLOTS: GearSlot[][] = [
  ['weapon'], ['helmet'], ['chest', 'pants'], ['boots'], ['gloves'],
];
const ARMOR_SLOTS: GearSlot[] = ['weapon', 'helmet', 'chest', 'pants', 'boots', 'gloves'];
const REQUIRED_SLOTS: GearSlot[] = ['weapon', 'helmet', 'chest', 'pants', 'boots', 'gloves', 'food'];
const AMMO_CODES: (string | null)[] = [null, 'lightAmmo', 'ammo', 'heavyAmmo'];
const FOOD_CODES: string[] = ['bread', 'steak', 'cookedFish'];

/**
 * Base tier terbaik untuk gear campuran: tier yang butuh offset absolut
 * terkecil untuk mereproduksi tiap slot. Cocok untuk loadout spywarera
 * (tank gold + helm purple + rompi biru + celana gold).
 */
export function setTierFromGear(gear: UnitGear): number {
  const known = ARMOR_SLOTS
    .map((slot) => SET_TIERS.find((tier) => GEAR_SETS[tier]?.[slot] === gear[slot]?.code))
    .filter((tier): tier is number => tier !== undefined);
  if (!known.length) return SET_TIERS[SET_TIERS.length - 1];
  let bestTier = known[0];
  let bestCost = Number.POSITIVE_INFINITY;
  for (const tier of SET_TIERS) {
    const deviations = known.map((value) => Math.abs(value - tier));
    const cost = Math.max(0, ...deviations) * 100
      + deviations.reduce((sum, value) => sum + value, 0);
    if (cost < bestCost) { bestCost = cost; bestTier = tier; }
  }
  return bestTier;
}

function clampTier(tier: number): number {
  const rounded = Math.round(Number(tier) || 0);
  return Math.max(SET_TIERS[0], Math.min(SET_TIERS[SET_TIERS.length - 1], rounded));
}

function clampOffset(offset: number): number {
  return Math.max(-1, Math.min(1, Math.round(Number(offset) || 0)));
}

function clampIndex(index: number, length: number): number {
  return Math.max(0, Math.min(length - 1, Math.round(Number(index) || 0)));
}

function slotTier(baseTier: number, offsets: number[], slot: GearSlot): number {
  const group = OFFSET_SLOTS.findIndex((slots) => slots.includes(slot));
  return clampTier(baseTier + (group < 0 ? 0 : clampOffset(offsets[group] ?? 0)));
}

/** Tier yang benar-benar tersedia untuk satu slot setelah filter harga. */
function availableTiers(ctx: OptimizerContext, slot: GearSlot): Set<number> {
  const options = ctx.gearOptions[slot] ?? [];
  return new Set(SET_TIERS.filter((tier) => {
    const code = GEAR_SETS[tier]?.[slot];
    return Boolean(code && options.some((piece) => piece.code === code));
  }));
}

function validBaseTiers(ctx: OptimizerContext): number[] {
  return SET_TIERS.filter((tier) => ARMOR_SLOTS.every((slot) =>
    [-1, 0, 1].some((offset) => availableTiers(ctx, slot).has(clampTier(tier + offset)))));
}

function availableAmmoIndices(ctx: OptimizerContext): number[] {
  const codes = new Set((ctx.gearOptions.ammo ?? []).map((piece) => piece.code));
  return AMMO_CODES.map((code, i) => (code && codes.has(code) ? i : -1)).filter((i) => i >= 0);
}

function availableFoodIndices(ctx: OptimizerContext): number[] {
  const codes = new Set((ctx.gearOptions.food ?? []).map((piece) => piece.code));
  return FOOD_CODES.map((code, i) => (codes.has(code) ? i : -1)).filter((i) => i >= 0);
}

function bestConsumableIndex(
  ctx: OptimizerContext,
  codes: (string | null)[],
  indices: number[],
  stat: 'percentAttack' | 'healthRegenPercent',
): number {
  const options = stat === 'percentAttack' ? (ctx.gearOptions.ammo ?? []) : (ctx.gearOptions.food ?? []);
  const value = (index: number) => {
    const code = codes[index];
    return options.find((piece) => piece.code === code)?.stats[stat] ?? 0;
  };
  return indices.reduce((best, index) => (value(index) > value(best) ? index : best), indices[0] ?? 0);
}

function setGearFor(ctx: OptimizerContext, g: Genome): UnitGear {
  if (ctx.fixedGear) return { ...ctx.fixedGear };
  const gear: UnitGear = {};
  for (const slot of ARMOR_SLOTS) {
    const code = GEAR_SETS[slotTier(g.setTier, g.offsets, slot)]?.[slot];
    const piece = code ? (ctx.gearOptions[slot] ?? []).find((p) => p.code === code) : undefined;
    if (piece) gear[slot] = piece;
  }
  const ammoCode = AMMO_CODES[clampIndex(g.ammo, AMMO_CODES.length)];
  if (ammoCode && gear.weapon?.code !== 'knife') {
    const piece = (ctx.gearOptions.ammo ?? []).find((p) => p.code === ammoCode);
    if (piece) gear.ammo = piece;
  }
  const foodCode = FOOD_CODES[clampIndex(g.food, FOOD_CODES.length)];
  if (foodCode) {
    const piece = (ctx.gearOptions.food ?? []).find((p) => p.code === foodCode);
    if (piece) gear.food = piece;
  }
  return gear;
}

function gearKey(gear: UnitGear): string {
  return GEAR_ORDER.map((slot) => gear[slot]?.code ?? '-').join('|');
}

function samePlan(a: SkillPlan, b: SkillPlan): boolean {
  const keys = COMBAT_SKILLS.map((d) => d.key);
  return keys.every((k) => (a.base[k] ?? 0) === (b.base[k] ?? 0) && (a.prestige[k] ?? 0) === (b.prestige[k] ?? 0));
}

function sameEconomicPlan(a: EconomicSkillPlan, b: EconomicSkillPlan): boolean {
  return ECONOMIC_SKILLS.every((d) =>
    (a.level[d.key] ?? 0) === (b.level[d.key] ?? 0)
    && (a.prestige[d.key] ?? 0) === (b.prestige[d.key] ?? 0));
}

/**
 * Generator NSGA-II. Satu genome = 9 skill combat + 4 skill ekonomi + 1 tier
 * set gear (semua slot naik-turun bareng). Tidak ada search terpisah untuk
 * ekonomi: semua skill memakai satu pool SP/PP yang sama.
 */
interface Genome {
  cb: number[];
  cp: number[];
  eb: number[];
  ep: number[];
  /** Base rarity; tiap slot armor boleh ±1 lewat `offsets`. */
  setTier: number;
  offsets: number[];
  ammo: number;
  food: number;
}

/** Key evaluasi: semua gen ikut, kalau tidak cache bisa balik gear salah. */
function genomeKey(g: Genome): string {
  return [
    g.cb.join(','), g.cp.join(','), g.eb.join(','), g.ep.join(','),
    g.setTier, g.offsets.map(clampOffset).join(','),
    clampIndex(g.ammo, AMMO_CODES.length), clampIndex(g.food, FOOD_CODES.length),
  ].join('|');
}


interface Evaluated {
  genome: Genome;
  plan: SkillPlan;
  economic: EconomicSkillPlan;
  gear: UnitGear;
  stats: CombatStats;
  eco: EconomyView;
  obj: number[];
  score: number;
  key: string;
  rank?: number;
  crowd?: number;
}

const POP_SIZE = 40;
const GENERATIONS = 16;

function makeRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function genomeFromPlans(
  ctx: OptimizerContext,
  plan: SkillPlan,
  economic: EconomicSkillPlan,
  gear: UnitGear,
): Genome {
  const base = setTierFromGear(gear);
  const tierOf = (slot: GearSlot): number =>
    SET_TIERS.find((tier) => GEAR_SETS[tier]?.[slot] === gear[slot]?.code) ?? base;
  const offsets = OFFSET_SLOTS.map((slots) => {
    const tier = slots.includes('chest')
      ? Math.round((tierOf('chest') + tierOf('pants')) / 2)
      : tierOf(slots[0]);
    return clampOffset(tier - base);
  });
  const ammoCode = gear.ammo?.code ?? null;
  const foodCode = gear.food?.code ?? FOOD_CODES[0];
  return {
    cb: COMBAT_SKILLS.map((d) => clampLevel(plan.base[d.key] ?? 0, MAX_SKILL_LEVEL)),
    cp: COMBAT_SKILLS.map((d) => Math.max(0, Math.min(6, Math.round(plan.prestige[d.key] ?? 0)))),
    eb: ECONOMIC_SKILLS.map((d) => clampLevel(economic.level[d.key] ?? 0, MAX_SKILL_LEVEL)),
    ep: ECONOMIC_SKILLS.map((d) => Math.max(0, Math.min(6, Math.round(economic.prestige[d.key] ?? 0)))),
    setTier: base,
    offsets,
    ammo: Math.max(0, AMMO_CODES.indexOf(ammoCode)),
    food: Math.max(0, FOOD_CODES.indexOf(foodCode ?? FOOD_CODES[0])),
  };
}

function genomeToParts(ctx: OptimizerContext, g: Genome): {
  plan: SkillPlan; economic: EconomicSkillPlan; gear: UnitGear;
} {
  const plan = emptySkillPlan();
  const economic = emptyEconomicPlan();
  COMBAT_SKILLS.forEach((def, i) => {
    plan.base[def.key] = clampLevel(g.cb[i] ?? 0, MAX_SKILL_LEVEL);
    plan.prestige[def.key] = Math.max(0, Math.min(6, Math.round(g.cp[i] ?? 0)));
  });
  ECONOMIC_SKILLS.forEach((def, i) => {
    economic.level[def.key] = clampLevel(g.eb[i] ?? 0, MAX_SKILL_LEVEL);
    economic.prestige[def.key] = Math.max(0, Math.min(6, Math.round(g.ep[i] ?? 0)));
  });
  return { plan, economic, gear: setGearFor(ctx, g) };
}

/** Pin dipaksa, lalu level/prestige dipangkas sampai masuk budget SP/PP. */
function repairGenome(
  ctx: OptimizerContext,
  g: Genome,
  sourcePlan: SkillPlan,
  sourceEconomic: EconomicSkillPlan,
): Genome {
  const pins = ctx.pins ?? {};
  COMBAT_SKILLS.forEach((def, i) => {
    if (pins[def.key]) {
      g.cb[i] = clampLevel(sourcePlan.base[def.key] ?? 0, MAX_SKILL_LEVEL);
      g.cp[i] = Math.max(0, Math.round(sourcePlan.prestige[def.key] ?? 0));
    }
    if (ctx.level < def.unlockAtLevel) { g.cb[i] = 0; g.cp[i] = 0; }
    g.cb[i] = clampLevel(g.cb[i] ?? 0, MAX_SKILL_LEVEL);
    g.cp[i] = Math.max(0, Math.min(6, Math.round(g.cp[i] ?? 0)));
  });
  ECONOMIC_SKILLS.forEach((def, i) => {
    if (pins[def.key]) {
      g.eb[i] = clampLevel(sourceEconomic.level[def.key] ?? 0, MAX_SKILL_LEVEL);
      g.ep[i] = Math.max(0, Math.round(sourceEconomic.prestige[def.key] ?? 0));
    }
    if (ctx.level < def.unlockAtLevel) { g.eb[i] = 0; g.ep[i] = 0; }
    g.eb[i] = clampLevel(g.eb[i] ?? 0, MAX_SKILL_LEVEL);
    g.ep[i] = Math.max(0, Math.min(6, Math.round(g.ep[i] ?? 0)));
  });
  // Gear minimal rare. Tiap slot armor clamp ke tier yang benar-benar ada;
  // kalau tidak ada, error eksplisit (tidak ada fallback diam-diam).
  if (!ctx.fixedGear) {
  const validBases = validBaseTiers(ctx);
  if (!validBases.length) {
    throw new Error('Tidak ada base tier yang cocok untuk semua slot gear yang dikunci.');
  }
  g.setTier = validBases.reduce((best, value) =>
    Math.abs(value - g.setTier) < Math.abs(best - g.setTier) ? value : best, validBases[0]);
  g.offsets = OFFSET_SLOTS.map((slots, i) => {
    const current = clampOffset(g.offsets[i] ?? 0);
    const allowed = slots.map((slot) => availableTiers(ctx, slot));
    const valid = [-1, 0, 1].filter((offset) =>
      allowed.every((set) => set.has(clampTier(g.setTier + offset))));
    if (!valid.length) {
      throw new Error(
        `Tidak ada gear untuk ${slots.join('/')} di tier ${g.setTier} ±1. ` +
        `Periksa gearOptions / filter harga.`,
      );
    }
    return valid.reduce((best, offset) =>
      Math.abs(offset - current) < Math.abs(best - current) ? offset : best, valid[0]);
  });
  g.ammo = clampIndex(g.ammo, AMMO_CODES.length);
  g.food = clampIndex(g.food, FOOD_CODES.length);
  const ammoCodes = new Set((ctx.gearOptions.ammo ?? []).map((piece) => piece.code));
  if (AMMO_CODES[g.ammo] && !ammoCodes.has(AMMO_CODES[g.ammo]!)) {
    const indices = availableAmmoIndices(ctx);
    g.ammo = indices.length
      ? bestConsumableIndex(ctx, AMMO_CODES, indices, 'percentAttack')
      : 0;
  }
  const foodCodes = new Set((ctx.gearOptions.food ?? []).map((piece) => piece.code));
  if (!foodCodes.has(FOOD_CODES[g.food])) {
    const indices = availableFoodIndices(ctx);
    g.food = indices.length
      ? bestConsumableIndex(ctx, FOOD_CODES, indices, 'healthRegenPercent')
      : 0;
  }
  }

  for (let guard = 0; guard < 200; guard++) {
    const parts = genomeToParts(ctx, g);
    const usage = planUsage({ ...ctx, economicPlan: parts.economic }, parts.plan);
    if (usage.skillPointsLeft >= 0 && usage.prestigeLeft >= 0) break;
    const ppOverflow = usage.prestigeLeft < 0;
    const keys: Array<{ list: number[]; index: number; pinned: boolean }> = [
      ...ECONOMIC_SKILLS.map((d, i) => ({ list: ppOverflow ? g.ep : g.eb, index: i, pinned: Boolean(pins[d.key]) })),
      ...COMBAT_SKILLS.map((d, i) => ({ list: ppOverflow ? g.cp : g.cb, index: i, pinned: Boolean(pins[d.key]) })),
    ];
    const target = keys
      .filter((entry) => entry.list[entry.index] > 0 && !entry.pinned)
      .sort((a, b) => a.list[a.index] - b.list[b.index])[0];
    if (!target) break;
    target.list[target.index] -= 1;
  }
  return g;
}

function evaluateGenome(ctx: OptimizerContext, g: Genome): Evaluated | null {
  const { plan, economic, gear } = genomeToParts(ctx, g);
  // Tanpa fallback, gear bolong harus ditolak — kalau tidak, build tanpa helm
  // jadi lebih murah dan malah menang. Gear beku boleh tanpa food/ammo karena
  // itu kondisi profil apa adanya.
  const required = ctx.fixedGear
    ? REQUIRED_SLOTS.filter((slot) => slot !== 'food' && slot !== 'ammo')
    : REQUIRED_SLOTS;
  if (required.some((slot) => !gear[slot])) return null;
  if (ctx.fixedGear) {
    if (!gear.weapon) return null;
  } else if (gear.weapon?.code !== 'knife' && !gear.ammo) {
    return null;
  }
  const localCtx: OptimizerContext = { ...ctx, economicPlan: economic };
  const stats = computeCombatStats(effectiveLevels(plan), gear, settingsForPlan(localCtx, plan));
  const eco = economyFor(localCtx, plan, gear, stats, 'combat');
  const profiteer = ctx.goal === 'profiteer';
  const primary = profiteer ? eco.cases : stats.dPD;
  const secondary = profiteer ? eco.lootProfit : -eco.netCostPer1k;
  let score = primary + secondary * (profiteer ? 1e-6 : 1e-3);
  if (!profiteer && ctx.targetDamage && ctx.targetDamage > 0 && stats.dPD < ctx.targetDamage) {
    score *= stats.dPD / ctx.targetDamage;
  }
  if (profiteer && ctx.targetCases && ctx.targetCases > 0 && eco.cases < ctx.targetCases) {
    score *= eco.cases / ctx.targetCases;
  }
  return {
    genome: g, plan, economic, gear, stats, eco,
    obj: [primary, secondary], score,
    key: [
      COMBAT_SKILLS.map((d) => `${plan.base[d.key] ?? 0}.${plan.prestige[d.key] ?? 0}`).join(','),
      '',
      ECONOMIC_SKILLS.map((d) => `${economic.level[d.key] ?? 0}.${economic.prestige[d.key] ?? 0}`).join(','),
      gearKey(gear),
    ].join('|'),
  };
}

function paretoSort(items: Evaluated[]): Evaluated[][] {
  const fronts: Evaluated[][] = [];
  const remaining = [...items];
  while (remaining.length) {
    const front: Evaluated[] = [];
    for (const a of remaining) {
      const dominated = remaining.some((b) => b !== a
        && b.obj.every((v, i) => v >= a.obj[i] - 1e-9)
        && b.obj.some((v, i) => v > a.obj[i] + 1e-9));
      if (!dominated) front.push(a);
    }
    if (!front.length) { fronts.push(remaining); break; }
    const ids = new Set(front.map((item) => item.key));
    front.forEach((item) => { item.rank = fronts.length; });
    fronts.push(front);
    for (let i = remaining.length - 1; i >= 0; i--) {
      if (ids.has(remaining[i].key)) remaining.splice(i, 1);
    }
  }
  return fronts;
}

function assignCrowding(front: Evaluated[]): void {
  front.forEach((item) => { item.crowd = 0; });
  if (front.length <= 2) {
    front.forEach((item) => { item.crowd = Number.POSITIVE_INFINITY; });
    return;
  }
  for (let obj = 0; obj < 2; obj++) {
    const sorted = [...front].sort((a, b) => a.obj[obj] - b.obj[obj]);
    sorted[0].crowd = Number.POSITIVE_INFINITY;
    sorted[sorted.length - 1].crowd = Number.POSITIVE_INFINITY;
    const span = sorted[sorted.length - 1].obj[obj] - sorted[0].obj[obj];
    if (span <= 1e-12) continue;
    for (let i = 1; i < sorted.length - 1; i++) {
      sorted[i].crowd = (sorted[i].crowd ?? 0)
        + (sorted[i + 1].obj[obj] - sorted[i - 1].obj[obj]) / span;
    }
  }
}

function cloneGenome(g: Genome): Genome {
  return {
    cb: [...g.cb], cp: [...g.cp], eb: [...g.eb], ep: [...g.ep],
    setTier: g.setTier, offsets: [...g.offsets], ammo: g.ammo, food: g.food,
  };
}

/**
 * Kunci gen yang tidak termasuk cakupan optimasi ke nilai awal (`blank`).
 * `skills`: gear beku. `gear`: skill + ekonomi beku. `both`: tanpa perubahan.
 */
function applyScope(g: Genome, scope: OptimizeScope, blank: Genome): Genome {
  if (scope === 'both') return g;
  const out = cloneGenome(g);
  if (scope === 'skills') {
    out.setTier = blank.setTier;
    out.offsets = [...blank.offsets];
    out.ammo = blank.ammo;
    out.food = blank.food;
  } else {
    out.cb = [...blank.cb];
    out.cp = [...blank.cp];
    out.eb = [...blank.eb];
    out.ep = [...blank.ep];
  }
  return out;
}

function crossover(a: Genome, b: Genome, rand: () => number): Genome {
  const child = cloneGenome(a);
  const pick = (left: number[], right: number[]) => left.map((v, i) => (rand() < 0.5 ? v : right[i]));
  child.cb = pick(a.cb, b.cb);
  child.cp = pick(a.cp, b.cp);
  child.eb = pick(a.eb, b.eb);
  child.ep = pick(a.ep, b.ep);
  child.setTier = rand() < 0.5 ? a.setTier : b.setTier;
  child.offsets = a.offsets.map((v, i) => (rand() < 0.5 ? v : b.offsets[i]));
  child.ammo = rand() < 0.5 ? a.ammo : b.ammo;
  child.food = rand() < 0.5 ? a.food : b.food;
  return child;
}

function mutate(g: Genome, _ctx: OptimizerContext, rand: () => number): Genome {
  const next = cloneGenome(g);
  const bump = (list: number[], i: number, max: number) => {
    if (rand() < 0.22) list[i] = Math.max(0, Math.min(max, list[i] + (rand() < 0.5 ? -1 : 1)));
  };
  next.cb.forEach((_, i) => bump(next.cb, i, MAX_SKILL_LEVEL));
  next.cp.forEach((_, i) => bump(next.cp, i, 6));
  next.eb.forEach((_, i) => bump(next.eb, i, MAX_SKILL_LEVEL));
  next.ep.forEach((_, i) => bump(next.ep, i, 6));
  if (rand() < 0.28) next.setTier = clampTier(next.setTier + (rand() < 0.5 ? -1 : 1));
  next.offsets.forEach((_, i) => {
    if (rand() < 0.22) next.offsets[i] = clampOffset(next.offsets[i] + (rand() < 0.5 ? -1 : 1));
  });
  if (rand() < 0.22) next.ammo = clampIndex(next.ammo + (rand() < 0.5 ? -1 : 1), AMMO_CODES.length);
  if (rand() < 0.22) next.food = clampIndex(next.food + (rand() < 0.5 ? -1 : 1), FOOD_CODES.length);
  return next;
}

/**
 * Generator NSGA-II: setiap generasi mengevaluasi populasi, menyusun Pareto
 * front + crowding distance, lalu memilih 18 tier net-cost untuk ditampilkan.
 * `budget` dipertahankan untuk kompatibilitas signature lama.
 */
export async function generateOptimizedBuildsDetailed(
  ctx: OptimizerContext,
  sourcePlan: SkillPlan,
  _budget = 0,
  currentGear: UnitGear = {},
  scopeOrSkills: OptimizeScope | boolean = 'both',
  allCandidates = false,
): Promise<OptimizedBuildResult> {
  // Kompatibilitas: `optimizeSkills=false` lama setara mode `gear`.
  const scope: OptimizeScope = typeof scopeOrSkills === 'boolean'
    ? (scopeOrSkills ? 'both' : 'gear')
    : scopeOrSkills;
  // Mode skills: gear beku dipakai apa adanya (bisa gun/knife/tier rendah).
  // `fixedGear` dibaca setGearFor/repairGenome, jadi ctx harus benar-benar diganti.
  if (scope === 'skills' && Object.keys(currentGear).length) {
    ctx = { ...ctx, fixedGear: { ...currentGear } };
  }
  const sourceEconomic = ctx.economicPlan ?? emptyEconomicPlan();
  const popSize = Math.max(4, Math.round(ctx.popSize ?? POP_SIZE));
  const generations = Math.max(1, Math.round(ctx.generations ?? GENERATIONS));
  const rand = makeRandom(
    (ctx.level * 7919 + ctx.prestigePoints * 104729 + COMBAT_SKILLS.reduce(
      (sum, d) => sum + (sourcePlan.base[d.key] ?? 0) * 31, 0)) >>> 0,
  );
  const evalCache = new Map<string, Evaluated | null>();
  const evalCached = (g: Genome): Evaluated | null => {
    const key = genomeKey(g);
    if (!evalCache.has(key)) evalCache.set(key, evaluateGenome(ctx, g));
    return evalCache.get(key) ?? null;
  };
  const blank = genomeFromPlans(ctx, sourcePlan, sourceEconomic, currentGear);
  const validBases = validBaseTiers(ctx);
  if (!validBases.length && !ctx.fixedGear) {
    throw new Error('Tidak ada base tier yang cocok untuk semua slot gear yang dikunci.');
  }
  // Gear beku tidak butuh tier valid; genome tetap dibuat supaya search skill jalan.
  const baseCandidates = validBases.length ? validBases : [...SET_TIERS];
  const nearestBase = (tier: number) => baseCandidates.reduce((best, value) =>
    Math.abs(value - tier) < Math.abs(best - tier) ? value : best, baseCandidates[0]);
  const ammoIndices = availableAmmoIndices(ctx);
  const foodIndices = availableFoodIndices(ctx);
  const bestAmmo = bestConsumableIndex(ctx, AMMO_CODES, ammoIndices, 'percentAttack');
  const bestFood = bestConsumableIndex(ctx, FOOD_CODES, foodIndices, 'healthRegenPercent');
  const genomeAtTier = (tier: number): Genome => {
    const g = cloneGenome(blank);
    g.setTier = nearestBase(clampTier(tier));
    g.offsets = OFFSET_SLOTS.map(() => 0);
    g.ammo = ammoIndices.includes(g.ammo) && g.ammo > 0 ? g.ammo : bestAmmo;
    g.food = foodIndices.includes(g.food) ? g.food : bestFood;
    return repairGenome(ctx, g, sourcePlan, sourceEconomic);
  };
  const randomSeed = (): Genome => {
    const g = genomeAtTier(baseCandidates[Math.floor(rand() * baseCandidates.length)]);
    g.ammo = ammoIndices[Math.floor(rand() * ammoIndices.length)] ?? bestAmmo;
    g.food = foodIndices[Math.floor(rand() * foodIndices.length)] ?? bestFood;
    return repairGenome(ctx, g, sourcePlan, sourceEconomic);
  };
  const baseTier = currentGear.weapon ? setTierFromGear(currentGear) : 5;
  const baseGenome = genomeAtTier(baseTier);

  let population: Genome[] = [baseGenome];
  for (const tier of baseCandidates) {
    if (tier !== baseTier) population.push(genomeAtTier(tier));
  }
  while (population.length < popSize) population.push(mutate(randomSeed(), ctx, rand));
  population = population.slice(0, popSize)
    .map((g) => repairGenome(ctx, applyScope(g, scope, blank), sourcePlan, sourceEconomic));

  const archive = new Map<string, Evaluated>();
  let evaluated: Evaluated[] = [];
  for (let gen = 0; gen < generations; gen++) {
    const current = population.map(evalCached).filter((item): item is Evaluated => item !== null);
    for (const item of current) archive.set(item.key, item);
    evaluated = [...archive.values()];
    if (!current.length) {
      ctx.onProgress?.((gen + 1) / generations);
      await new Promise<void>((resolve) => setTimeout(resolve, 16));
      continue;
    }

    // Peringkat untuk tournament dihitung dari populasi, bukan archive penuh.
    paretoSort(current).forEach(assignCrowding);
    const tournament = (): Evaluated => {
      const a = current[Math.floor(rand() * current.length)];
      const b = current[Math.floor(rand() * current.length)];
      if (!a) return b;
      if (!b) return a;
      if ((a.rank ?? 99) !== (b.rank ?? 99)) return (a.rank ?? 99) < (b.rank ?? 99) ? a : b;
      return (a.crowd ?? 0) >= (b.crowd ?? 0) ? a : b;
    };
    const offspring: Genome[] = [];
    while (offspring.length < popSize) {
      const child = mutate(crossover(tournament().genome, tournament().genome, rand), ctx, rand);
      offspring.push(repairGenome(ctx, applyScope(child, scope, blank), sourcePlan, sourceEconomic));
    }
    // Survivor tetap seleksi Pareto + crowding di P ∪ Q; archive hanya pool akhir.
    const combined = new Map<string, Evaluated>();
    for (const item of [...current, ...offspring.map(evalCached).filter((x): x is Evaluated => x !== null)]) {
      combined.set(item.key, item);
      archive.set(item.key, item);
    }
    const sortedAll = [...combined.values()];
    paretoSort(sortedAll).forEach(assignCrowding);
    sortedAll.sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99) || (b.crowd ?? 0) - (a.crowd ?? 0));
    population = sortedAll.slice(0, popSize).map((item) => cloneGenome(item.genome));
    while (population.length < popSize) {
      population.push(repairGenome(ctx, applyScope(mutate(randomSeed(), ctx, rand), scope, blank), sourcePlan, sourceEconomic));
    }
    evaluated = [...archive.values()];
    ctx.onProgress?.((gen + 1) / generations);
    // Beri browser satu frame supaya progress bar sempat ter-render.
    await new Promise<void>((resolve) => setTimeout(resolve, 16));
  }

  if (!evaluated.length) {
    const fallback = evalCached(baseGenome);
    evaluated = fallback ? [fallback] : [];
    if (fallback) archive.set(fallback.key, fallback);
  }
  if (!evaluated.length) {
    return { builds: [], plan: sourcePlan, economicPlan: sourceEconomic };
  }

  const meetsTarget = (item: Evaluated) => {
    if (ctx.goal === 'profiteer') {
      return !ctx.targetCases || ctx.targetCases <= 0 || item.eco.cases >= ctx.targetCases;
    }
    return !ctx.targetDamage || ctx.targetDamage <= 0 || item.stats.dPD >= ctx.targetDamage;
  };
  const eligible = evaluated.filter(meetsTarget);
  const best = [...(eligible.length ? eligible : evaluated)].sort((a, b) => b.score - a.score)[0];
  const toBuild = (item: Evaluated, gold = false, target?: number): GeneratedBuild => ({
    key: item.key,
    gear: item.gear,
    stats: item.stats,
    cost: item.stats.buildCost,
    plan: item.plan,
    economic: item.economic,
    eco: item.eco,
    netCostPer1k: item.eco.netCostPer1k,
    tier: target ?? Math.round(item.eco.netCostPer1k * 1000) / 1000,
    setTier: item.genome.setTier,
    gold,
  });

  if (allCandidates) {
    const unique = new Map<string, Evaluated>();
    for (const item of eligible.length ? eligible : evaluated) {
      if (!unique.has(item.key)) unique.set(item.key, item);
    }
    const all = [...unique.values()];
    const topDamage = all.reduce<Evaluated | null>(
      (best, item) => (!best || item.stats.dPD > best.stats.dPD ? item : best),
      null,
    );
    const builds = all
      .map((item) => toBuild(item, item === topDamage, item.eco.netCostPer1k))
      .sort((a, b) => b.stats.dPD - a.stats.dPD);
    return { builds, plan: best.plan, economicPlan: best.economic };
  }

  // Pass deterministik: gear tier tertinggi + ammo/food terbaik + damage maksimum.
  let goldItem: Evaluated | null = null;
  if (scope === 'skills') {
    // Gear beku: gold = damage tertinggi dari archive, jangan ganti gear.
    goldItem = [...evaluated].sort((a, b) => b.stats.dPD - a.stats.dPD)[0] ?? null;
  } else if (scope === 'both') {
    const goldGenome = genomeAtTier(5);
    const bestGear = setGearFor(ctx, goldGenome);
    const goldCtx: OptimizerContext = { ...ctx, goal: 'dpd', economicPlan: emptyEconomicPlan() };
    const goldPlan = optimizePlan(goldCtx, sourcePlan, bestGear, 'respec');
    const candidateGenome = genomeFromPlans(goldCtx, goldPlan, emptyEconomicPlan(), bestGear);
    candidateGenome.setTier = nearestBase(5);
    candidateGenome.offsets = OFFSET_SLOTS.map(() => 0);
    candidateGenome.ammo = bestAmmo;
    candidateGenome.food = bestFood;
    const candidate = evaluateGenome(goldCtx, repairGenome(goldCtx, candidateGenome, sourcePlan, emptyEconomicPlan()));
    if (candidate) goldItem = candidate;
  }
  if (!goldItem) {
    goldItem = [...evaluated].sort((a, b) => b.stats.dPD - a.stats.dPD)[0];
  }

  // Pilih kartu dari Pareto front untuk beberapa target net/1k.
  const frontPool = eligible.length ? eligible : evaluated;
  // Beberapa front Pareto dipakai supaya ada cukup kartu unik untuk target
  // yang berbeda; front pertama tetap diprioritaskan lewat `rank`.
  const fronts = paretoSort(frontPool);
  fronts.forEach(assignCrowding);
  const rankedPool = fronts.flat();
  const worstTier = Math.min(0.5, Math.max(0.1, ...rankedPool.map((item) => item.eco.netCostPer1k)));
  const targets = Array.from({ length: 10 }, (_, i) =>
    Math.round((-0.1 + ((worstTier + 0.1) * i) / 9) * 1000) / 1000);
  const picked: GeneratedBuild[] = [];
  for (const target of targets) {
    const denom = target >= 0 ? Math.max(0.01, target) : Math.min(-0.01, target);
    const lambda = 1000 / denom;
    const ranked = rankedPool
      .map((item) => ({
        item,
        value: item.stats.dPD + lambda * item.eco.netCostSigned,
        distance: Math.abs(item.eco.netCostPer1k - target),
      }))
      .sort((a, b) => a.distance - b.distance || b.value - a.value || (a.item.rank ?? 99) - (b.item.rank ?? 99));
    const chosen = ranked.find((entry) => !picked.some((build) => build.key === entry.item.key))?.item;
    if (!chosen) continue;
    picked.push(toBuild(chosen, false, target));
  }
  if (goldItem) {
    const goldIndex = picked.findIndex((build) => build.key === goldItem!.key);
    if (goldIndex >= 0) picked[goldIndex] = { ...picked[goldIndex], gold: true };
    else picked.push(toBuild(goldItem, true, goldItem.eco.netCostPer1k));
  }
  if (picked.length > 20) {
    const gold = picked.find((build) => build.gold);
    const rest = picked.filter((build) => !build.gold).slice(0, 19);
    picked.splice(0, picked.length, ...rest, ...(gold ? [gold] : []));
  }
  picked.sort((a, b) => a.tier - b.tier);

  return { builds: picked, plan: best.plan, economicPlan: best.economic };
}

export async function generateOptimizedBuilds(
  ctx: OptimizerContext,
  plan: SkillPlan,
  _budget = 0,
  currentGear: UnitGear = {},
): Promise<BuildCandidate[]> {
  const result = await generateOptimizedBuildsDetailed(ctx, plan, 0, currentGear);
  return result.builds;
}
