import {
  COMBAT_SKILLS,
  DEFAULT_POINTS_PER_LEVEL,
  DEFAULT_SETTINGS,
  ECONOMIC_SKILLS,
  MILITARY_RANKS,
  SLOT_LABEL,
  buildGearOptions,
  clampLevel,
  computeCombatStats,
  skillTotalCost,
  type CombatSettings,
  type CombatSkillKey,
  type CombatStats,
  type EconomicSkillKey,
  type GearPiece,
  type GearSlot,
  type UnitGear,
} from '../../../src/data/combatConfig';
import {
  EMPTY_STRATEGIC_BONUS,
  type StrategicBonus,
} from '../../../src/data/strategicResources';
import {
  DEFAULT_COST_FACTORS,
  DEFAULT_INCOME,
  economicSkillCost,
  economyFor,
  effectiveLevels,
  emptyCompanySlot,
  generateOptimizedBuildsDetailed,
  importPlansDetailed,
  optimizeCombinedPlan,
  planUsage,
  settingsForPlan,
  type GeneratedBuild,
  type OptimizerContext,
  type SkillPlan,
  type EconomyView,
} from '../../../src/data/optimizerV2';
import { computeCompanyIncome } from '../../../src/data/companyIncome';

export interface SkillResetStatus {
  lastAt: string | null;
  availableAt: string | null;
  locked: boolean;
  daysLeft: number;
}

export interface CombatBudget {
  total: number;
  spent: number;
  available: number;
  locked: number;
  ppTotal: number;
  ppSpent: number;
  ppAvailable: number;
}

export interface CombatSkillChange {
  name: string;
  from: string;
  to: string;
  kind: 'combat' | 'economic';
}

export interface CombatMoney {
  totalCost: number;
  totalRevenue: number;
  net: number;
  roi: number;
  netPer1k: number;
  costPer1k: number;
}

export interface CombatBuildView {
  hours: number;
  gear: UnitGear;
  gearLines: string[];
  buildCost: number;
  stats: CombatStats;
  economy: EconomyView;
  money: CombatMoney;
  skillChanges: CombatSkillChange[];
  gold: boolean;
}

export interface CombatIncome {
  company: number;
  managerWork: number;
  selfWork: number;
  cases: number;
  redCases: number;
  scrap: number;
  pillPrice: number;
}

export interface CombatPageData {
  username: string;
  userId: string;
  level: number;
  prestigeLevel: number;
  militaryRankPercent: number;
  rate: number;
  skillReset: SkillResetStatus;
  budget: CombatBudget;
  income: CombatIncome;
  currentStats: CombatStats;
  currentEconomy: EconomyView;
  builds: CombatBuildView[];
  warnings: string[];
}

const SKILL_RESET_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
const CACHE_TTL_MS = 5 * 60 * 1000;
const GEAR_SLOTS: GearSlot[] = [
  'weapon', 'helmet', 'chest', 'pants', 'boots', 'gloves', 'ammo', 'food',
];
const pageCache = new Map<string, { at: number; data: CombatPageData }>();

function cacheKey(userId: string, rate: number): string {
  return `${userId}:${Math.round(rate * 1000)}`;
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
    console.log(`[COMBAT] proc ${name} error: ${err}`);
    return null;
  }
}

function normalizePrices(raw: any): Record<string, number> {
  const prices: Record<string, number> = {};
  if (!raw || typeof raw !== 'object') return prices;
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'number') prices[key] = value;
    else if (value && typeof value === 'object') {
      const v = value as Record<string, unknown>;
      prices[key] = Number(v.avg ?? v.price ?? v.value ?? 0) || 0;
    }
  }
  return prices;
}

function getStrategicBonus(profile: any): StrategicBonus {
  const skill = profile?.skills ?? {};
  const num = (value: unknown) => Math.max(0, Number(value) || 0);
  return {
    ...EMPTY_STRATEGIC_BONUS,
    production: num(skill.production?.strategic),
    management: num(skill.management?.strategic),
    energy: num(skill.energy?.strategic),
    precision: num(skill.precision?.strategic),
    health: num(skill.health?.strategic),
    lootChance: num(skill.lootChance?.strategic),
  };
}

function getSkillResetStatus(profile: any, now = Date.now()): SkillResetStatus {
  const raw = profile?.dates?.lastSkillsResetAt ?? profile?.lastSkillsResetAt;
  const ts = typeof raw === 'string' ? Date.parse(raw) : NaN;
  if (!Number.isFinite(ts)) {
    return { lastAt: null, availableAt: null, locked: false, daysLeft: 0 };
  }
  const availableTs = ts + SKILL_RESET_COOLDOWN_MS;
  const locked = now < availableTs;
  return {
    lastAt: new Date(ts).toISOString(),
    availableAt: new Date(availableTs).toISOString(),
    locked,
    daysLeft: locked ? (availableTs - now) / (24 * 60 * 60 * 1000) : 0,
  };
}

function getMilitaryRankPercent(profile: any): number {
  const live = Number(
    profile?.skills?.attack?.militaryRankPercent ??
      profile?.attack?.militaryRankPercent ??
      profile?.militaryRankPercent,
  );
  if (Number.isFinite(live) && live > 0) return live;

  const damage = Number(profile?.stats?.damagesCount ?? profile?.damagesCount ?? 0);
  if (Number.isFinite(damage) && damage > 0) {
    let bonus = 0;
    for (const rank of MILITARY_RANKS) {
      if (damage >= rank.lifetimeDamage) bonus = rank.bonus;
    }
    return bonus;
  }

  const idx = Math.max(0, Math.min(MILITARY_RANKS.length - 1, Math.round(Number(profile?.militaryRank) || 0)));
  return MILITARY_RANKS[idx]?.bonus ?? 0;
}

function parseGear(equipment: any, prices: Record<string, number>): UnitGear {
  const gear: UnitGear = {};
  if (!equipment || typeof equipment !== 'object') return gear;
  const options = buildGearOptions(prices);
  for (const slot of GEAR_SLOTS) {
    const entry = equipment[slot];
    if (!entry) continue;
    const code = typeof entry === 'string' ? entry : entry.code;
    const item = options[slot]?.find((o) => o.code === code);
    if (!item) continue;
    const piece: GearPiece = { ...item };
    if (slot !== 'ammo' && entry.skills && typeof entry.skills === 'object') {
      const stats: Record<string, number> = { ...(item.stats ?? {}) };
      for (const [k, v] of Object.entries(entry.skills)) stats[k] = Number(v) || 0;
      piece.stats = stats;
    }
    gear[slot] = piece;
  }
  return gear;
}

function collectCompanyIds(raw: any): string[] {
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray(raw?.items)
      ? raw.items
      : Array.isArray(raw?.data?.items)
        ? raw.data.items
        : [];
  const ids: string[] = list
    .map((entry: any): string => {
      if (typeof entry === 'string') return entry;
      const id = entry?._id ?? entry?.id ?? entry?.companyId ?? entry?.company;
      return id ? String(id) : '';
    })
    .filter((id: string): id is string => Boolean(id));
  return [...new Set<string>(ids)];
}

function levelText(base: number, prestige: number): string {
  return `${base}.${prestige}`;
}

function skillChanges(
  current: SkillPlan,
  recommended: SkillPlan,
  currentEconomic: Record<EconomicSkillKey, number> | null,
  recommendedEconomic: Record<EconomicSkillKey, number> | null,
): CombatSkillChange[] {
  const combatName = new Map(COMBAT_SKILLS.map((def) => [def.key, def.name]));
  const econName = new Map(ECONOMIC_SKILLS.map((def) => [def.key, def.name]));
  const changes: CombatSkillChange[] = [];

  for (const def of COMBAT_SKILLS) {
    const from = levelText(current.base[def.key] ?? 0, current.prestige[def.key] ?? 0);
    const to = levelText(recommended.base[def.key] ?? 0, recommended.prestige[def.key] ?? 0);
    if (from !== to) {
      changes.push({ name: combatName.get(def.key) ?? def.key, from, to, kind: 'combat' });
    }
  }

  if (currentEconomic && recommendedEconomic) {
    for (const def of ECONOMIC_SKILLS) {
      const from = String(currentEconomic[def.key] ?? 0);
      const to = String(recommendedEconomic[def.key] ?? 0);
      if (from !== to) {
        changes.push({ name: econName.get(def.key) ?? def.key, from, to, kind: 'economic' });
      }
    }
  }
  return changes;
}

function moneyView(economy: EconomyView): CombatMoney {
  const b = economy.breakdown;
  const totalCost = b.ammo + b.food + b.pill + b.gear;
  return {
    totalCost,
    totalRevenue: economy.breakdown.cases + b.redCases + b.scrap + b.battleLoot + b.rate
      + b.companies + b.managerWork + b.selfWork,
    net: economy.net,
    roi: totalCost > 0 ? (economy.net / totalCost) * 100 : 0,
    netPer1k: economy.netPer1k,
    costPer1k: economy.costPer1k,
  };
}

function gearLines(gear: UnitGear): string[] {
  return GEAR_SLOTS
    .filter((slot) => Boolean(gear[slot]))
    .map((slot) => {
      const piece = gear[slot]!;
      return `${SLOT_LABEL[slot] ?? slot}: ${piece.name ?? piece.code}`;
    });
}

function toBuildView(
  build: GeneratedBuild,
  ctx: OptimizerContext,
  current: SkillPlan,
  currentEconomic: Record<EconomicSkillKey, number> | null,
): CombatBuildView {
  const buildCtx: OptimizerContext = { ...ctx, economicPlan: build.economic };
  const settings = settingsForPlan(buildCtx, build.plan);
  const stats = computeCombatStats(effectiveLevels(build.plan), build.gear, settings);
  const economy = economyFor(buildCtx, build.plan, build.gear, stats, 'combat');
  return {
    hours: settings.hoursPerDay,
    gear: build.gear,
    gearLines: gearLines(build.gear),
    buildCost: stats.buildCost,
    stats,
    economy,
    money: moneyView(economy),
    skillChanges: skillChanges(current, build.plan, currentEconomic, build.economic.level),
    gold: Boolean(build.gold),
  };
}

function fallbackBuild(
  ctx: OptimizerContext,
  current: SkillPlan,
  currentEconomic: Record<EconomicSkillKey, number> | null,
): GeneratedBuild | null {
  try {
    const combined = optimizeCombinedPlan(ctx, current, ctx.economicPlan ?? null, {});
    return {
      key: 'fallback',
      gear: {},
      stats: computeCombatStats(effectiveLevels(combined.combat), {}, settingsForPlan({ ...ctx, economicPlan: combined.economic }, combined.combat)),
      cost: 0,
      plan: combined.combat,
      economic: combined.economic,
      eco: economyFor({ ...ctx, economicPlan: combined.economic }, combined.combat, {}, undefined, 'combat'),
      netCostPer1k: 0,
      tier: 0,
      setTier: 0,
    };
  } catch (err) {
    console.log(`[COMBAT] fallback build error: ${err}`);
    return null;
  }
}

async function buildUncached(
  base: string,
  userId: string,
  rate: number,
): Promise<CombatPageData | null> {
  const [profile, equipment, pricesRaw, companiesRaw, wageRaw] = await Promise.all([
    proc(base, 'user.getUserById', { userId }),
    proc(base, 'inventory.fetchCurrentEquipment', { userId }),
    proc(base, 'itemTrading.getPrices', {}),
    proc(base, 'company.getCompanies', { userId, perPage: 100 }),
    proc(base, 'managerOffer.getWageStats', {}),
  ]);
  if (!profile) return null;

  const warnings: string[] = [];
  const prices = normalizePrices(pricesRaw);
  const gearOptionsWithMarket = buildGearOptions(prices);
  const gearCodes = [...new Set(
    Object.values(gearOptionsWithMarket).flat().map((piece) => piece.code),
  )];
  await Promise.all(gearCodes.map(async (code) => {
    const value = Number(await proc(base, 'gameStat.getEquipmentAvgByCode', { itemCode: code })) || 0;
    if (value > 0) prices[code] = value;
  }));
  if (!companiesRaw) warnings.push('Data company tidak tersedia.');
  if (!wageRaw) warnings.push('Data upah manager tidak tersedia.');

  const gearOptions = buildGearOptions(prices);
  const currentGear = parseGear(equipment ?? profile.equipment, prices);

  const level = Math.max(1, Math.round(Number(profile.leveling?.level ?? profile.level) || 1));
  const prestigeLevel = Math.max(
    0,
    Math.floor(Number(profile.leveling?.prestigeLevel ?? profile.prestigeLevel) || 0),
  );
  const username = String(profile.username || `${userId.slice(0, 8)}...`);
  const reportedTotal = Number(profile.leveling?.totalSkillPoints);
  const totalSp = Number.isFinite(reportedTotal) && reportedTotal > 0
    ? Math.round(reportedTotal)
    : level * DEFAULT_POINTS_PER_LEVEL;
  const availableSp = Number(profile.leveling?.availableSkillPoints);
  const imported = importPlansDetailed(profile.skills, prestigeLevel);
  if (imported.warning) warnings.push(imported.warning);

  const combatCost = COMBAT_SKILLS.reduce(
    (sum, def) => sum + skillTotalCost(imported.combat.base[def.key] ?? 0),
    0,
  );
  const economicCost = economicSkillCost(imported.economic);
  const lockedPoints = Number.isFinite(availableSp) && availableSp >= 0
    ? Math.max(0, totalSp - combatCost - economicCost - Math.round(availableSp))
    : 0;

  const militaryRankPercent = getMilitaryRankPercent(profile);
  const settings: CombatSettings = {
    ...DEFAULT_SETTINGS,
    militaryRankPercent,
    prestigeLevel,
    bountyPer1000: rate,
    pillPrice: prices.cocain || DEFAULT_SETTINGS.pillPrice,
    strategicBonus: getStrategicBonus(profile),
  };

  const companyIds = collectCompanyIds(companiesRaw);
  const companyDetails = await Promise.all(
    companyIds.map((id) => proc(base, 'company.getById', { companyId: id })),
  );
  const rosters = await Promise.all(companyDetails.map(async (company: any) => {
    const id = String(company?._id ?? company?.id ?? '');
    return id ? proc(base, 'employee.getCompanyRoster', { companyId: id }) : null;
  }));
  const rosterByCompanyId = Object.fromEntries(
    companyIds.map((id, index) => [String(id), rosters[index]]),
  );
  const marketRes: any = await fetch(`${base}/api/tracker/market-overview`, {
    headers: { Accept: 'application/json' },
  }).then((res) => res.ok ? res.json() : null).catch(() => null);
  const marketItems = Array.isArray(marketRes?.data?.items)
    ? marketRes.data.items
    : Array.isArray(marketRes?.items)
      ? marketRes.items
      : [];

  const companyIncome = computeCompanyIncome(
    { companies: companyDetails.filter(Boolean), rosterByCompanyId, marketItems },
    prices,
  );
  const regen = Math.max(0, Number(profile.skills?.energy?.hourlyBarRegen) || 0);
  const production = Math.max(0, Number(profile.skills?.production?.value) || 0);
  const selfWorkPP = (regen * 24 / 10) * production;
  const topOffer = Math.max(
    0,
    Number(wageRaw?.topOffer ?? wageRaw?.topEligibleOffer) || 0,
  );

  const assumptions = {
    ...DEFAULT_INCOME,
    ratePer1k: rate,
    cases: prices.case1 || 0,
    redCases: prices.case2 || 0,
    scrap: prices.scraps || 0,
    work: topOffer * 24,
    loot: selfWorkPP * companyIncome.bestNetPerPP,
  };
  const ctx: OptimizerContext = {
    level,
    pointsPerLevel: DEFAULT_POINTS_PER_LEVEL,
    totalSkillPoints: totalSp,
    economicPlan: imported.economic,
    lockedNonCombatPoints: lockedPoints,
    prestigePoints: prestigeLevel,
    settings,
    gearOptions,
    assumptions,
    companies: [
      { ...emptyCompanySlot(), override: companyIncome.profit },
      ...Array.from({ length: 18 }, () => emptyCompanySlot()),
    ],
    unlimitedCompanies: false,
    windowHours: null,
    pins: {},
    costFactors: { ...DEFAULT_COST_FACTORS },
    goal: 'soldier',
  };

  const usage = planUsage(ctx, imported.combat);
  const reset = getSkillResetStatus(profile);
  let generated: GeneratedBuild[] = [];
  try {
    const result = await generateOptimizedBuildsDetailed(ctx, imported.combat, 0, currentGear, !reset.locked);
    generated = result.builds ?? [];
  } catch (err) {
    console.log(`[COMBAT] generator error: ${err}`);
    warnings.push('Generator gagal; pakai fallback.');
    const build = fallbackBuild(ctx, imported.combat, imported.economic.level);
    if (build) generated = [build];
  }

  let builds = generated.map((build) => toBuildView(build, ctx, imported.combat, imported.economic.level));
  if (builds.length === 0) {
    const build = fallbackBuild(ctx, imported.combat, imported.economic.level);
    if (build) builds = [toBuildView(build, ctx, imported.combat, imported.economic.level)];
  }
  builds.sort((a, b) => b.stats.dPD - a.stats.dPD);

  const currentSettings = settingsForPlan(ctx, imported.combat);
  const currentStats = computeCombatStats(effectiveLevels(imported.combat), currentGear, currentSettings);
  const currentEconomy = economyFor(ctx, imported.combat, currentGear, currentStats, 'combat');

  return {
    username,
    userId,
    level,
    prestigeLevel,
    militaryRankPercent,
    rate,
    skillReset: reset,
    budget: {
      total: usage.skillPointsTotal,
      spent: usage.skillPointsUsed,
      available: usage.skillPointsLeft,
      locked: lockedPoints,
      ppTotal: usage.prestigeTotal,
      ppSpent: usage.prestigeUsed,
      ppAvailable: usage.prestigeLeft,
    },
    income: {
      company: companyIncome.profit,
      managerWork: assumptions.work,
      selfWork: assumptions.loot,
      cases: assumptions.cases,
      redCases: assumptions.redCases,
      scrap: assumptions.scrap,
      pillPrice: settings.pillPrice,
    },
    currentStats,
    currentEconomy,
    builds,
    warnings,
  };
}

export async function buildCombatCandidateList(
  base: string,
  userId: string,
  rate: number,
): Promise<CombatPageData | null> {
  const key = cacheKey(userId, rate);
  const hit = pageCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.data;

  const data = await buildUncached(base, userId, rate);
  if (data) pageCache.set(key, { at: Date.now(), data });
  return data;
}
