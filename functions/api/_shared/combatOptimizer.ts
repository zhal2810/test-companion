import {
  COMBAT_SKILLS,
  DEFAULT_POINTS_PER_LEVEL,
  DEFAULT_SETTINGS,
  ECONOMIC_SKILLS,
  MILITARY_RANKS,
  getMilitaryRankByLevel,
  BATTLE_BONUS_CAP,
  SLOT_LABEL,
  STAT_LABELS,
  buildGearOptions,
  computeCombatStats,
  skillTotalCost,
  type CombatSettings,
  type CombatStats,
  type EconomicSkillKey,
  type GearPiece,
  type GearSlot,
  type GearStatKey,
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
  GEAR_SET_CODES,
  generateOptimizedBuildsDetailed,
  importPlansDetailed,
  optimizeCombinedPlan,
  planUsage,
  settingsForPlan,
  type GeneratedBuild,
  type ImportedPlans,
  type OptimizeScope,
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
  netCostPer1k: number;
  costPer1k: number;
}

export interface CombatBuildView {
  key: string;
  variant?: 'smallest' | 'largest' | 'transition';
  hours: number;
  gear: UnitGear;
  gearLines: string[];
  buildCost: number;
  stats: CombatStats;
  economy: EconomyView;
  money: CombatMoney;
  skillChanges: CombatSkillChange[];
  gold: boolean;
  /** Total damage kalau HP + hunger penuh (satu bar, tanpa regen window). */
  burstDamage: number;
  burstHits: number;
  /** Total damage dari bar live saat profil di-import. */
  liveDamage: number;
  liveHits: number;
  /** Total damage window aktif (8 jam pill ON). */
  sessionDamage: number;
  sessionHits: number;
  /** Damage rata-rata per pukulan. */
  perHit: number;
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

export interface CombatSelection {
  mode: 'all' | 'single';
  index: number;
  total: number;
}

export interface CombatPageData {
  username: string;
  userId: string;
  level: number;
  prestigeLevel: number;
  militaryRankPercent: number;
  rate: number;
  rateAuto: boolean;
  autoRate: number;
  totalCandidates: number;
  selection: CombatSelection;
  skillReset: SkillResetStatus;
  budget: CombatBudget;
  income: CombatIncome;
  currentStats: CombatStats;
  currentEconomy: EconomyView;
  builds: CombatBuildView[];
  warnings: string[];
  /** Cakupan optimasi yang dipakai saat generate. */
  scope?: OptimizeScope;
  /** Preset tier gear untuk mode gear. */
  preset?: GearPreset;
  /** Battle bonus (%) yang dipakai di perhitungan. */
  battleBonusPercent: number;
  /** Bar live profil saat import. */
  bars: { hpNow: number; hpMax: number; hungerNow: number; hungerMax: number };
  /** Gear yang dipakai profil sekarang (kode per slot) untuk tanda "(tetap)". */
  currentCodes: Partial<Record<GearSlot, string>>;
  /** Damage profil sekarang, pembanding delta di kartu. */
  currentDamage: {
    burst: number;
    burstHits: number;
    live: number;
    liveHits: number;
    session: number;
    sessionHits: number;
    perHit: number;
  };
}

interface CombatInput {
  username: string;
  userId: string;
  level: number;
  prestigeLevel: number;
  militaryRankPercent: number;
  strategicBonus: StrategicBonus;
  skillReset: SkillResetStatus;
  imported: ImportedPlans;
  lockedPoints: number;
  totalSp: number;
  prices: Record<string, number>;
  currentGear: UnitGear;
  companyProfit: number;
  bestNetPerPP: number;
  topOffer: number;
  selfWorkPP: number;
  autoRate: number;
  /** Bar live dari user.getUserById (skills.health / skills.hunger). */
  healthNow: number;
  healthMax: number;
  hungerNow: number;
  hungerMax: number;
  /** Battle bonus (%) dari option command. */
  battleBonusPercent: number;
  warnings: string[];
}

const SKILL_RESET_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
const CACHE_TTL_MS = 5 * 60 * 1000;
const DEFAULT_BATTLE_BONUS = 75;

/** Total damage untuk satu set bar penuh / bar live / window 8 jam. */
function damageWindows(
  stats: CombatStats,
  gear: UnitGear,
  bars: { hpNow: number; hpMax: number; hungerNow: number; hungerMax: number },
) {
  const perHit = Math.max(1e-6, stats.eDPHBurst);
  const expected = Math.max(1e-6, stats.expectedHealthPerHit);
  const foodHealPct = gear.food?.healPercent ?? 0;
  const healPerHunger = (foodHealPct / 100) * stats.maxHealth;
  const oneBarHealth = stats.maxHealth + (gear.food ? stats.maxHunger * healPerHunger : 0);
  const burstHits = oneBarHealth / expected;
  const hpMax = bars.hpMax > 0 ? bars.hpMax : stats.maxHealth;
  const hungerMax = bars.hungerMax > 0 ? bars.hungerMax : stats.maxHunger;
  const hpNow = Math.min(hpMax, Math.max(0, bars.hpNow));
  const hungerNow = Math.min(hungerMax, Math.max(0, bars.hungerNow));
  const liveHealth = hpNow + (gear.food ? hungerNow * healPerHunger : 0);
  const liveHits = liveHealth / expected;
  return {
    perHit,
    burst: burstHits * perHit,
    burstHits,
    live: liveHits * perHit,
    liveHits,
    session: stats.dPD,
    sessionHits: stats.hitsPerDay,
  };
}
const EQUIPMENT_TTL_MS = 24 * 60 * 60 * 1000;
const GEAR_SLOTS: GearSlot[] = [
  'weapon', 'helmet', 'chest', 'pants', 'boots', 'gloves', 'ammo', 'food',
];
const PRICE_SLOTS: GearSlot[] = [
  'weapon', 'helmet', 'chest', 'pants', 'boots', 'gloves',
];

const pageCache = new Map<string, { at: number; data: CombatPageData }>();
const inputCache = new Map<string, { at: number; data: CombatInput }>();
const generatedCache = new Map<string, { at: number; builds: GeneratedBuild[] }>();
const equipmentPriceCache = new Map<string, { at: number; value: number }>();

const GEAR_PRICE_CODES = [...new Set(
  PRICE_SLOTS.flatMap((slot) => buildGearOptions({})[slot].map((piece) => piece.code)),
)];

interface ProcedureCall {
  procedure: string;
  input: Record<string, unknown>;
}

async function batchProcedures(base: string, calls: ProcedureCall[]): Promise<any[]> {
  if (calls.length === 0) return [];
  try {
    const name = calls.map((call) => call.procedure).join(',');
    const body: Record<string, Record<string, unknown>> = {};
    calls.forEach((call, index) => { body[String(index)] = call.input; });
    const res = await fetch(`${base}/api/players/${name}?batch=1`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      console.log(`[COMBAT] batch HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      return calls.map(() => null);
    }
    const json: any = await res.json();
    const results: any[] = Array.isArray(json?.results) ? json.results : [];
    return calls.map((_, index) => results[index]?.result?.data ?? null);
  } catch (err) {
    console.log(`[COMBAT] batch error: ${err}`);
    return calls.map(() => null);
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

async function equipmentPrices(base: string): Promise<Record<string, number>> {
  const now = Date.now();
  const missing = GEAR_PRICE_CODES.filter((code) => {
    const hit = equipmentPriceCache.get(code);
    return !hit || now - hit.at > EQUIPMENT_TTL_MS;
  });
  if (missing.length > 0) {
    const values = await batchProcedures(base, missing.map((itemCode) => ({
      procedure: 'gameStat.getEquipmentAvgByCode',
      input: { itemCode },
    })));
    missing.forEach((code, index) => {
      equipmentPriceCache.set(code, { at: now, value: Number(values[index]) || 0 });
    });
  }
  const prices: Record<string, number> = {};
  for (const code of GEAR_PRICE_CODES) prices[code] = equipmentPriceCache.get(code)?.value ?? 0;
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

  return getMilitaryRankByLevel(profile?.militaryRank ?? 0).bonus;
}

function getAutoRate(profile: any): number {
  const bounty = Number(
    profile?.rankings?.userBounty?.value ?? profile?.stats?.bounty ?? profile?.bounty ?? 0,
  ) || 0;
  const damage = Number(
    profile?.stats?.damagesCount ??
      profile?.damagesCount ??
      profile?.rankings?.userDamages?.value ??
      0,
  ) || 0;
  const raw = damage > 0 ? (bounty / damage) * 1000 : 0;
  const clamped = Math.min(2, Math.max(0, raw));
  return clamped > 0 ? clamped : 0.08;
}

function barValue(skill: any): number {
  const now = Number(skill?.currentBarValue);
  const max = Number(skill?.total ?? skill?.value);
  return Number.isFinite(now) && now >= 0 ? now : (Number.isFinite(max) && max > 0 ? max : 0);
}

function barMax(skill: any): number {
  const max = Number(skill?.total ?? skill?.value);
  return Number.isFinite(max) && max > 0 ? max : 0;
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
    totalRevenue: b.cases + b.redCases + b.scrap + b.battleLoot + b.rate
      + b.companies + b.managerWork + b.selfWork,
    net: economy.net,
    roi: totalCost > 0 ? (economy.net / totalCost) * 100 : 0,
    netPer1k: economy.netPer1k,
    netCostPer1k: economy.netCostPer1k,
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

function contextFor(input: CombatInput, rate: number): OptimizerContext {
  const settings: CombatSettings = {
    ...DEFAULT_SETTINGS,
    militaryRankPercent: input.militaryRankPercent,
    prestigeLevel: input.prestigeLevel,
    bountyPer1000: rate,
    pillPrice: input.prices.cocain || DEFAULT_SETTINGS.pillPrice,
    battleBonusPercent: input.battleBonusPercent,
    strategicBonus: input.strategicBonus,
  };
  const assumptions = {
    ...DEFAULT_INCOME,
    ratePer1k: rate,
    cases: input.prices.case1 || 0,
    redCases: input.prices.case2 || 0,
    scrap: input.prices.scraps || 0,
    work: input.topOffer * 24,
    loot: input.selfWorkPP * input.bestNetPerPP,
  };
  return {
    level: input.level,
    pointsPerLevel: DEFAULT_POINTS_PER_LEVEL,
    totalSkillPoints: input.totalSp,
    economicPlan: input.imported.economic,
    lockedNonCombatPoints: input.lockedPoints,
    prestigePoints: input.prestigeLevel,
    settings,
    gearOptions: buildGearOptions(input.prices),
    assumptions,
    companies: [
      { ...emptyCompanySlot(), override: input.companyProfit },
      ...Array.from({ length: 18 }, () => emptyCompanySlot()),
    ],
    unlimitedCompanies: false,
    windowHours: null,
    pins: {},
    costFactors: { ...DEFAULT_COST_FACTORS },
    goal: 'soldier',
  };
}

function toBuildView(
  build: GeneratedBuild,
  ctx: OptimizerContext,
  current: SkillPlan,
  currentEconomic: Record<EconomicSkillKey, number> | null,
  bars: { hpNow: number; hpMax: number; hungerNow: number; hungerMax: number },
): CombatBuildView {
  const buildCtx: OptimizerContext = { ...ctx, economicPlan: build.economic };
  const settings = settingsForPlan(buildCtx, build.plan);
  const stats = computeCombatStats(effectiveLevels(build.plan), build.gear, settings);
  const economy = economyFor(buildCtx, build.plan, build.gear, stats, 'combat');
  const windows = damageWindows(stats, build.gear, bars);
  return {
    key: build.key,
    hours: settings.hoursPerDay,
    gear: build.gear,
    gearLines: gearLines(build.gear),
    buildCost: stats.buildCost,
    stats,
    economy,
    money: moneyView(economy),
    skillChanges: skillChanges(current, build.plan, currentEconomic, build.economic.level),
    gold: Boolean(build.gold),
    burstDamage: windows.burst,
    burstHits: windows.burstHits,
    liveDamage: windows.live,
    liveHits: windows.liveHits,
    sessionDamage: windows.session,
    sessionHits: windows.sessionHits,
    perHit: windows.perHit,
  };
}

function fallbackBuild(ctx: OptimizerContext, current: SkillPlan): GeneratedBuild | null {
  try {
    const combined = optimizeCombinedPlan(ctx, current, ctx.economicPlan ?? null, {});
    return {
      key: 'fallback',
      gear: {},
      stats: computeCombatStats(
        effectiveLevels(combined.combat),
        {},
        settingsForPlan({ ...ctx, economicPlan: combined.economic }, combined.combat),
      ),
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

export type GearPreset = 'auto' | 'current' | 'rare' | 'epic' | 'legendary' | 'mythic';

/** Mode yang mustahil dijalankan sekarang (mis. /skills saat reset terkunci). */
export class CombatBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CombatBlockedError';
  }
}

const PRESET_TIERS: Record<string, number> = {
  rare: 2, epic: 3, legendary: 4, mythic: 5,
};

/**
 * Batasi `gearOptions` sesuai mode/preset sebelum generator jalan.
 * `skills` mengunci gear ke gear profil; `current` sama untuk preset.
 */
function scopeGearOptions(
  ctx: OptimizerContext,
  input: CombatInput,
  scope: OptimizeScope,
  preset: GearPreset,
): Record<GearSlot, GearPiece[]> {
  if (scope !== 'skills' && preset === 'auto') return ctx.gearOptions;
  const next: Record<GearSlot, GearPiece[]> = { ...ctx.gearOptions };
  if (scope === 'skills' || preset === 'current') {
    for (const slot of GEAR_SLOTS) {
      const piece = input.currentGear[slot];
      if (piece) next[slot] = [piece];
    }
    return next;
  }
  const tier = PRESET_TIERS[preset];
  if (!tier) return next;
  const codes = GEAR_SET_CODES[tier] ?? {};
  for (const slot of GEAR_SLOTS) {
    const code = codes[slot];
    if (code) next[slot] = (ctx.gearOptions[slot] ?? []).filter((p) => p.code === code);
  }
  return next;
}

function generatedKey(
  input: CombatInput,
  scope: OptimizeScope,
  preset: GearPreset,
  battleBonusPercent: number,
): string {
  const gearKey = Object.entries(input.currentGear)
    .map(([slot, piece]) => `${slot}:${piece?.code ?? ''}`)
    .sort()
    .join('|');
  return [
    input.userId,
    input.level,
    input.prestigeLevel,
    scope,
    preset,
    battleBonusPercent,
    gearKey,
    JSON.stringify(input.imported.combat),
    GEAR_PRICE_CODES.map((code) => `${code}:${Math.round((input.prices[code] || 0) * 100)}`).join(','),
  ].join('::');
}

async function getGenerated(
  base: string,
  input: CombatInput,
  ctx: OptimizerContext,
  scope: OptimizeScope = 'both',
  preset: GearPreset = 'auto',
): Promise<{ builds: GeneratedBuild[]; warning: string | null }> {
  const key = generatedKey(input, scope, preset, input.battleBonusPercent);
  const hit = generatedCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return { builds: hit.builds, warning: null };

  let builds: GeneratedBuild[] = [];
  let warning: string | null = null;
  const scopedCtx: OptimizerContext = {
    ...ctx,
    gearOptions: scopeGearOptions(ctx, input, scope, preset),
  };
  try {
    const result = await generateOptimizedBuildsDetailed(
      scopedCtx,
      input.imported.combat,
      0,
      input.currentGear,
      scope,
      true,
    );
    builds = result.builds ?? [];
  } catch (err) {
    console.log(`[COMBAT] generator error: ${err}`);
    warning = 'Generator gagal; pakai fallback.';
  }
  if (builds.length === 0) {
    const build = fallbackBuild(ctx, input.imported.combat);
    if (build) builds = [build];
  }
  generatedCache.set(key, { at: Date.now(), builds });
  return { builds, warning };
}

async function loadInput(
  base: string,
  userId: string,
  maxAgeMs = CACHE_TTL_MS,
): Promise<CombatInput | null> {
  const hit = inputCache.get(userId);
  if (hit && Date.now() - hit.at < Math.min(CACHE_TTL_MS, maxAgeMs)) return hit.data;

  const [profile, equipment, pricesRaw, companiesRaw, wageRaw] = await batchProcedures(base, [
    { procedure: 'user.getUserById', input: { userId } },
    { procedure: 'inventory.fetchCurrentEquipment', input: { userId } },
    { procedure: 'itemTrading.getPrices', input: {} },
    { procedure: 'company.getCompanies', input: { userId, perPage: 100 } },
    { procedure: 'managerOffer.getWageStats', input: {} },
  ]);
  if (!profile) return null;

  const warnings: string[] = [];
  const prices = normalizePrices(pricesRaw);
  const gearPrices = await equipmentPrices(base);
  for (const [code, value] of Object.entries(gearPrices)) {
    if (value > 0) prices[code] = value;
  }
  if (!companiesRaw) warnings.push('Data company tidak tersedia.');
  if (!wageRaw) warnings.push('Data upah manager tidak tersedia.');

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

  const companyIds = collectCompanyIds(companiesRaw);
  const companyCalls: ProcedureCall[] = [
    ...companyIds.map((companyId) => ({ procedure: 'company.getById', input: { companyId } })),
    ...companyIds.map((companyId) => ({ procedure: 'employee.getCompanyRoster', input: { companyId } })),
  ];
  const companyResults = await batchProcedures(base, companyCalls);
  const companyDetails = companyResults.slice(0, companyIds.length).filter(Boolean);
  const rosters = companyResults.slice(companyIds.length);
  const rosterByCompanyId = Object.fromEntries(
    companyIds.map((id, index) => [String(id), rosters[index]]),
  );
  const companyIncome = computeCompanyIncome(
    { companies: companyDetails, rosterByCompanyId, marketItems: [] },
    prices,
  );

  const regen = Math.max(0, Number(profile.skills?.energy?.hourlyBarRegen) || 0);
  const production = Math.max(0, Number(profile.skills?.production?.value) || 0);
  const selfWorkPP = (regen * 24 / 10) * production;
  const topOffer = Math.max(
    0,
    Number(wageRaw?.topOffer ?? wageRaw?.topEligibleOffer) || 0,
  );

  const data: CombatInput = {
    username,
    userId,
    level,
    prestigeLevel,
    militaryRankPercent: getMilitaryRankPercent(profile),
    strategicBonus: getStrategicBonus(profile),
    skillReset: getSkillResetStatus(profile),
    imported,
    lockedPoints,
    totalSp,
    prices,
    currentGear,
    companyProfit: companyIncome.profit,
    bestNetPerPP: companyIncome.bestNetPerPP,
    topOffer,
    selfWorkPP,
    autoRate: getAutoRate(profile),
    healthNow: barValue(profile?.skills?.health),
    healthMax: barMax(profile?.skills?.health),
    hungerNow: barValue(profile?.skills?.hunger),
    hungerMax: barMax(profile?.skills?.hunger),
    battleBonusPercent: DEFAULT_BATTLE_BONUS,
    warnings,
  };
  inputCache.set(userId, { at: Date.now(), data });
  return data;
}

function pickTransition(builds: CombatBuildView[]): CombatBuildView | undefined {
  if (builds.length === 0) return undefined;
  const sorted = [...builds].sort(
    (a, b) => a.money.netCostPer1k - b.money.netCostPer1k,
  );
  let best = sorted[0];
  let bestAbs = Math.abs(best.money.netCostPer1k);
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1];
    const cur = sorted[i];
    const crosses = (prev.money.netCostPer1k < 0 && cur.money.netCostPer1k >= 0)
      || (prev.money.netCostPer1k <= 0 && cur.money.netCostPer1k > 0);
    if (!crosses) continue;
    const pick = Math.abs(prev.money.netCostPer1k) <= Math.abs(cur.money.netCostPer1k)
      ? prev
      : cur;
    const pickAbs = Math.abs(pick.money.netCostPer1k);
    if (pickAbs < bestAbs) {
      best = pick;
      bestAbs = pickAbs;
    }
  }
  return best;
}

function pickByNetCost(builds: CombatBuildView[]): CombatBuildView {
  const negatives = builds.filter((build) => build.money.netCostPer1k < 0);
  const preferNegative = negatives.length > 0;
  const pool = preferNegative ? negatives : builds;
  return pool.reduce((best, build) => {
    const a = build.money.netCostPer1k;
    const b = best.money.netCostPer1k;
    if (a !== b) return preferNegative ? (a > b ? build : best) : (a < b ? build : best);
    if (build.stats.dPD !== best.stats.dPD) {
      return build.stats.dPD > best.stats.dPD ? build : best;
    }
    return build.gold && !best.gold ? build : best;
  });
}

export async function buildCombatCandidateList(
  base: string,
  userId: string,
  rate: number,
  rateAuto = false,
  scope: OptimizeScope = 'both',
  preset: GearPreset = 'auto',
  battleBonusPercent = DEFAULT_BATTLE_BONUS,
): Promise<CombatPageData | null> {
  const bonus = Math.min(BATTLE_BONUS_CAP, Math.max(0, battleBonusPercent));
  const key = `${userId}:${rateAuto ? 'auto' : Math.round(rate * 1000)}:${scope}:${preset}:${bonus}`;
  const hit = pageCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.data;

  const loaded = await loadInput(base, userId);
  if (!loaded) return null;
  const input: CombatInput = { ...loaded, battleBonusPercent: bonus };

  const effectiveScope: OptimizeScope = scope;
  const effectiveRate = rateAuto || rate <= 0 ? input.autoRate : rate;
  const ctx = contextFor(input, effectiveRate);
  const generated = await getGenerated(base, input, ctx, effectiveScope, preset);
  const warnings = [...input.warnings];
  if (generated.warning) warnings.push(generated.warning);

  const bars = {
    hpNow: input.healthNow,
    hpMax: input.healthMax,
    hungerNow: input.hungerNow,
    hungerMax: input.hungerMax,
  };
  let builds = generated.builds
    .map((build) => toBuildView(
      build,
      ctx,
      input.imported.combat,
      input.imported.economic.level,
      bars,
    ));
  builds.sort((a, b) => b.stats.dPD - a.stats.dPD);
  const totalCandidates = builds.length;

  // Mode auto 3-variant hanya untuk /combat. /skills dan /gear harus kasih
  // satu rekomendasi damage tertinggi, bukan varian "DPD terkecil".
  const autoVariants = rateAuto && effectiveScope === 'both';
  const mode: CombatSelection['mode'] = autoVariants ? 'all' : 'single';
  if (autoVariants && builds.length > 0) {
    const smallest = builds[builds.length - 1];
    const largest = builds[0];
    const transition = pickTransition(builds);
    const picked: CombatBuildView[] = [];
    const candidates: [CombatBuildView | undefined, CombatBuildView['variant']][] = [
      [smallest, 'smallest'],
      [largest, 'largest'],
      [transition, 'transition'],
    ];
    for (const [build, variant] of candidates) {
      if (!build || picked.some((item) => item.key === build.key)) continue;
      picked.push({ ...build, variant });
    }
    builds = picked;
  } else if (builds.length > 0) {
    builds = !rateAuto && rate > 0 && effectiveScope === 'both'
      ? [pickByNetCost(builds)]
      : [builds[0]];
  }

  const usage = planUsage(ctx, input.imported.combat);
  const currentSettings = settingsForPlan(ctx, input.imported.combat);
  const currentStats = computeCombatStats(
    effectiveLevels(input.imported.combat),
    input.currentGear,
    currentSettings,
  );
  const currentEconomy = economyFor(
    ctx,
    input.imported.combat,
    input.currentGear,
    currentStats,
    'combat',
  );
  const currentDamage = damageWindows(currentStats, input.currentGear, bars);
  const currentCodes: Partial<Record<GearSlot, string>> = {};
  for (const slot of GEAR_SLOTS) {
    const piece = input.currentGear[slot];
    if (piece) currentCodes[slot] = piece.code;
  }

  const data: CombatPageData = {
    username: input.username,
    userId,
    level: input.level,
    prestigeLevel: input.prestigeLevel,
    militaryRankPercent: input.militaryRankPercent,
    rate: effectiveRate,
    rateAuto,
    autoRate: input.autoRate,
    totalCandidates,
    selection: { mode, index: 0, total: builds.length },
    skillReset: input.skillReset,
    budget: {
      total: usage.skillPointsTotal,
      spent: usage.skillPointsUsed,
      available: usage.skillPointsLeft,
      locked: input.lockedPoints,
      ppTotal: usage.prestigeTotal,
      ppSpent: usage.prestigeUsed,
      ppAvailable: usage.prestigeLeft,
    },
    income: {
      company: input.companyProfit,
      managerWork: input.topOffer * 24,
      selfWork: input.selfWorkPP * input.bestNetPerPP,
      cases: input.prices.case1 || 0,
      redCases: input.prices.case2 || 0,
      scrap: input.prices.scraps || 0,
      pillPrice: currentSettings.pillPrice,
    },
    currentStats,
    currentEconomy,
    builds,
    warnings,
    scope: effectiveScope,
    preset,
    battleBonusPercent: bonus,
    bars,
    currentCodes,
    currentDamage,
  };
  pageCache.set(key, { at: Date.now(), data });
  return data;
}

// ─── /run — ringkasan damage skill + gear ────────────────────────────────────

const RUN_LIVE_CACHE_MS = 30_000;
const RUN_GEAR_ORDER: GearSlot[] = [
  'weapon', 'ammo', 'helmet', 'chest', 'pants', 'boots', 'gloves', 'food',
];
const RUN_FOOD_CODES: Record<string, string> = {
  bread: 'bread',
  steak: 'steak',
  cookedfish: 'cookedFish',
  cookdefish: 'cookedFish',
};
const RUN_STAT_LABEL: Record<GearStatKey, string> = {
  attack: 'attack',
  criticalChance: 'critC',
  criticalDamages: 'critD',
  armor: 'armor',
  dodge: 'dodge',
  precision: 'precision',
  percentAttack: 'attack %',
  healthRegenPercent: 'heal',
};

export interface RunDamageReport {
  username: string;
  userId: string;
  battleBonusPercent: number;
  /** Damage rata-rata per pukulan (eDPHBurst). */
  burst: number;
  liveDamage: number;
  liveHits: number;
  eightHourDamage: number;
  eightHourHits: number;
  hpNow: number;
  hpMax: number;
  hungerNow: number;
  hungerMax: number;
  /** Nama gear + stat, tanpa harga (tampilan monospace/card). */
  gearLines: string[];
  /** Versi mobile: satu slot = 2 baris pendek. */
  gearMobile: string[];
}

function runGearLines(gear: UnitGear): string[] {
  return RUN_GEAR_ORDER.map((slot) => {
    const label = SLOT_LABEL[slot] ?? slot;
    const piece = gear[slot];
    if (!piece) return `${label.padEnd(14)}—`;
    const stats = Object.entries(piece.stats ?? {})
      .filter(([, value]) => Number(value) !== 0)
      .map(([key, value]) => {
        const stat = key as GearStatKey;
        const percent = stat === 'percentAttack' || stat === 'healthRegenPercent';
        return `${RUN_STAT_LABEL[stat] ?? stat} ${percent ? '+' : ''}${value}${percent ? '%' : ''}`;
      })
      .join(' · ');
    return `${label.padEnd(14)}${piece.name}${stats ? ` · ${stats}` : ''}`;
  });
}

function runGearMobile(gear: UnitGear): string[] {
  return RUN_GEAR_ORDER.flatMap((slot) => {
    const label = SLOT_LABEL[slot] ?? slot;
    const piece = gear[slot];
    if (!piece) return [`• ${label} · kosong`];
    const stats = Object.entries(piece.stats ?? {})
      .filter(([, value]) => Number(value) !== 0)
      .map(([key, value]) => {
        const stat = key as GearStatKey;
        const percent = stat === 'percentAttack' || stat === 'healthRegenPercent';
        return `${RUN_STAT_LABEL[stat] ?? stat} ${percent ? '+' : ''}${value}${percent ? '%' : ''}`;
      })
      .join(' · ');
    const lines = [`• ${label} · ${piece.name}`];
    if (stats) lines.push(`  ↳ ${stats}`);
    return lines;
  });
}

export async function buildRunDamageReport(
  base: string,
  userId: string,
  battleBonusPercent: number,
  foodCode: string,
): Promise<RunDamageReport | null> {
  const key = String(foodCode ?? '').trim().toLowerCase().replace(/\s+/g, '');
  const normalizedFood = RUN_FOOD_CODES[key];
  if (!normalizedFood || !Number.isFinite(battleBonusPercent)) return null;

  const input = await loadInput(base, userId, RUN_LIVE_CACHE_MS);
  if (!input) return null;

  const food = buildGearOptions(input.prices).food.find((piece) => piece.code === normalizedFood);
  if (!food) return null;
  const gear: UnitGear = { ...input.currentGear, food };

  const ctx = contextFor(input, 0);
  const settings: CombatSettings = {
    ...settingsForPlan(ctx, input.imported.combat),
    battleBonusPercent: Math.min(BATTLE_BONUS_CAP, Math.max(-100, battleBonusPercent)),
  };
  const stats = computeCombatStats(effectiveLevels(input.imported.combat), gear, settings);

  const hpMax = input.healthMax > 0 ? input.healthMax : stats.maxHealth;
  const hungerMax = input.hungerMax > 0 ? input.hungerMax : stats.maxHunger;
  const hpNow = Math.min(hpMax, Math.max(0, input.healthNow));
  const hungerNow = Math.min(hungerMax, Math.max(0, input.hungerNow));
  const healPerFood = ((food.healPercent ?? Number(food.stats?.healthRegenPercent ?? 0)) / 100) * hpMax;
  const effectiveHp = hpNow + hungerNow * healPerFood;
  const perHit = Math.max(1e-6, stats.expectedHealthPerHit);
  const liveHits = effectiveHp / perHit;

  return {
    username: input.username,
    userId,
    battleBonusPercent: settings.battleBonusPercent,
    burst: stats.eDPHBurst,
    liveDamage: liveHits * stats.eDPHBurst,
    liveHits,
    eightHourDamage: stats.dPD,
    eightHourHits: stats.hitsPerDay,
    hpNow,
    hpMax,
    hungerNow,
    hungerMax,
    gearLines: runGearLines(gear),
    gearMobile: runGearMobile(gear),
  };
}
