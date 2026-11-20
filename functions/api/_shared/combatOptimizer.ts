import {
  COMBAT_SKILLS,
  DEFAULT_SETTINGS,
  MAX_SKILL_LEVEL,
  MILITARY_RANKS,
  SLOT_LABEL,
  buildGearOptions,
  clampLevel,
  computeCombatEconomy,
  computeCombatStats,
  emptySkillLevels,
  maxSkillLevelForPrestige,
  skillPointCost,
  skillTotalCost,
  sumSkillCost,
  type CombatSettings,
  type CombatSkillKey,
  type CombatStats,
  type CombatEconomy,
  type GearPiece,
  type GearSlot,
  type SimSettings,
  type UnitGear,
} from '../../../src/data/combatConfig';
import {
  EMPTY_STRATEGIC_BONUS,
  type StrategicBonus,
} from '../../../src/data/strategicResources';

export type CombatObjective = 'dph' | 'dpd' | 'roi';

export interface SkillResetStatus {
  lastAt: string | null;
  availableAt: string | null;
  locked: boolean;
  daysLeft: number;
}

export interface CombatReport {
  username: string;
  userId: string;
  level: number;
  prestigeLevel: number;
  militaryRankPercent: number;
  rate: number;
  skillReset: SkillResetStatus;
  objective: CombatObjective;
  points: { total: number; spent: number; locked: number; available: number };
  current: CombatStats;
  recommended: CombatStats;
  skillChanges: Array<{ name: string; from: number; to: number }>;
  gearSuggestion: string[];
  gearCost: number;
  simulation: {
    hits: number;
    damage: number;
    critPct: number;
    cost: number;
    revenue: number;
    net: number;
    roi: number;
  };
  economy: CombatEconomy;
  currentEconomy: CombatEconomy;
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

/** Fixed income dari buildOptimization (68.70966472871396 G/hari) untuk window 8h. */
const FIXED_INCOME_PER_DAY = 68.70966472871396;
const SKILL_RESET_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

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
  const slots: Array<[GearSlot, string]> = [
    ['weapon', 'weapon'],
    ['helmet', 'helmet'],
    ['chest', 'chest'],
    ['pants', 'pants'],
    ['boots', 'boots'],
    ['gloves', 'gloves'],
    ['ammo', 'ammo'],
  ];
  for (const [slot, key] of slots) {
    const entry = equipment[key];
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

function objectiveScore(stats: CombatStats, objective: CombatObjective): number {
  if (objective === 'dph') return stats.eDPHBurst;
  if (objective === 'roi') return stats.damagePerGold;
  return stats.dPD;
}

function recommendSkills(opts: {
  current: Record<CombatSkillKey, number>;
  playerLevel: number;
  lockedPoints: number;
  gear: UnitGear;
  settings: CombatSettings;
  objective: CombatObjective;
}): Record<CombatSkillKey, number> {
  const maxLevel = maxSkillLevelForPrestige(opts.settings.prestigeLevel);
  const totalPoints = Math.max(0, Math.round(opts.playerLevel * 4));
  const next = emptySkillLevels();
  next.lootChance = clampLevel(opts.current.lootChance ?? 0, maxLevel);
  let budget = Math.max(0, totalPoints - opts.lockedPoints - sumSkillCost(next, maxLevel));
  const keys = COMBAT_SKILLS.filter(
    (def) => def.key !== 'lootChance' && opts.playerLevel >= def.unlockAtLevel,
  );

  while (budget > 0) {
    let best: { key: CombatSkillKey; score: number; cost: number } | null = null;
    for (const def of keys) {
      const lv = next[def.key] ?? 0;
      if (lv >= maxLevel) continue;
      const cost = lv >= MAX_SKILL_LEVEL ? 0 : skillPointCost(lv + 1);
      if (cost > budget) continue;
      next[def.key] = lv + 1;
      const score = objectiveScore(computeCombatStats(next, opts.gear, opts.settings), opts.objective);
      next[def.key] = lv;
      if (!best || score > best.score) best = { key: def.key, score, cost };
    }
    if (!best) break;
    next[best.key] = (next[best.key] ?? 0) + 1;
    budget -= best.cost;
  }
  return next;
}

function searchGearBuild(opts: {
  skillLevels: Record<CombatSkillKey, number>;
  gearOptions: Record<GearSlot, GearPiece[]>;
  settings: CombatSettings;
  simSettings: SimSettings;
  fixedIncome: number;
  objective: CombatObjective;
}): { gear: UnitGear; stats: CombatStats; economy: CombatEconomy } | null {
  const slots: GearSlot[] = ['weapon', 'helmet', 'chest', 'pants', 'boots', 'gloves', 'ammo', 'food'];
  const optionsBySlot = slots.map((slot) => opts.gearOptions[slot] ?? []);
  const gear: UnitGear = {};
  let best: { gear: UnitGear; stats: CombatStats; economy: CombatEconomy } | null = null;

  const score = (stats: CombatStats, economy: CombatEconomy): number => {
    if (opts.objective === 'dph') return stats.eDPHBurst;
    if (opts.objective === 'roi') return economy.roi;
    return stats.dPD;
  };

  const recurse = (idx: number): void => {
    if (idx === slots.length) {
      if (!gear.weapon) return;
      const stats = computeCombatStats(opts.skillLevels, gear, opts.settings);
      const economy = computeCombatEconomy(
        stats,
        gear,
        opts.simSettings,
        opts.settings,
        opts.skillLevels.lootChance ?? 0,
        opts.fixedIncome,
      );
      // Firearm tanpa ammo sudah invalid di computeCombatStats; ini jaga-jaga net.
      if (economy.net < 0) return;
      if (!best || score(stats, economy) > score(best.stats, best.economy)) {
        best = { gear: { ...gear }, stats, economy };
      }
      return;
    }
    const slot = slots[idx];
    if (slot === 'ammo' && (!gear.weapon || gear.weapon.code === 'knife')) {
      recurse(idx + 1);
      return;
    }
    for (const piece of optionsBySlot[idx]) {
      gear[slot] = piece;
      recurse(idx + 1);
    }
    delete gear[slot];
  };

  recurse(0);
  return best;
}

export async function buildCombatReport(
  base: string,
  userId: string,
  objective: CombatObjective = 'dpd',
  rate = 0.08,
): Promise<CombatReport | null> {
  const [profile, equipment, pricesRaw] = await Promise.all([
    proc(base, 'user.getUserById', { userId }),
    proc(base, 'inventory.fetchCurrentEquipment', { userId }),
    proc(base, 'itemTrading.getPrices', {}),
  ]);
  if (!profile) return null;

  const prices = normalizePrices(pricesRaw);
  const prestigeLevel = Math.max(
    0,
    Math.floor(Number(profile.leveling?.prestigeLevel ?? profile.prestigeLevel) || 0),
  );
  const maxLevel = maxSkillLevelForPrestige(prestigeLevel);
  const playerLevel = Math.max(1, Math.round(Number(profile.leveling?.level ?? profile.level) || 1));
  const username = String(profile.username || `${userId.slice(0, 8)}...`);

  const skillLevels = emptySkillLevels();
  for (const def of COMBAT_SKILLS) {
    const raw = profile.skills?.[def.key] ?? {};
    skillLevels[def.key] = clampLevel(
      (Number(raw.level) || 0) + (Number(raw.prestige) || 0),
      maxLevel,
    );
  }

  const nonCombatKeys = ['energy', 'companies', 'entrepreneurship', 'production', 'management'];
  const lockedPoints = nonCombatKeys.reduce(
    (sum, key) => sum + skillTotalCost(Number(profile.skills?.[key]?.level) || 0),
    0,
  );

  const gearOptions = buildGearOptions(prices);
  const gear = parseGear(equipment ?? profile.equipment, prices);
  // Makanan tidak disimpan di equipment API; default steak (bar penuh).
  if (!gear.food) {
    gear.food = gearOptions.food.find((p) => p.code === 'steak') ?? gearOptions.food[0];
  }
  const militaryRankPercent = getMilitaryRankPercent(profile);
  const skillReset = getSkillResetStatus(profile);
  const settings: CombatSettings = {
    ...DEFAULT_SETTINGS,
    militaryRankPercent,
    prestigeLevel,
    bountyPer1000: rate,
    strategicBonus: getStrategicBonus(profile),
  };

  const current = computeCombatStats(skillLevels, gear, settings);
  // Cooldown respec 7 hari: saat masih locked, pakai skill profil apa adanya.
  const recommendedLevels = skillReset.locked
    ? skillLevels
    : recommendSkills({
        current: skillLevels,
        playerLevel,
        lockedPoints,
        gear,
        settings,
        objective,
      });
  const recommended = computeCombatStats(recommendedLevels, gear, settings);

  const simSettings: SimSettings = {
    numHits: Math.max(1, Math.round(current.hitsPerDay)),
    bountyPer1000: rate,
    case1Price: prices.case1 || 3.92,
    case2Price: prices.case2 || 25.9,
    scrapPrice: prices.scraps || 0.2554,
    steelPrice: prices.steel || 0.5,
    scrapConsumedPrice: 0.15,
  };
  const fixedIncome = FIXED_INCOME_PER_DAY * (settings.hoursPerDay / 24);
  const currentEconomy = computeCombatEconomy(
    current,
    gear,
    simSettings,
    settings,
    skillLevels.lootChance,
    fixedIncome,
  );
  const best = searchGearBuild({
    skillLevels: recommendedLevels,
    gearOptions,
    settings,
    simSettings,
    fixedIncome,
    objective,
  });
  const gearSuggestion = best
    ? Object.entries(best.gear).map(
        ([slot, piece]) => `${SLOT_LABEL[slot as GearSlot] ?? slot}: ${piece?.name ?? piece?.code ?? '?'}`,
      )
    : [];
  const economy = best?.economy ?? currentEconomy;

  const totalPoints = Math.max(0, Math.round(playerLevel * 4));
  const spent = sumSkillCost(skillLevels, maxLevel);
  const skillChanges = COMBAT_SKILLS
    .map((def) => ({
      name: def.name,
      from: skillLevels[def.key] ?? 0,
      to: recommendedLevels[def.key] ?? 0,
    }))
    .filter((change) => change.to !== change.from)
    .sort((a, b) => Math.abs(b.to - b.from) - Math.abs(a.to - a.from));

  return {
    username,
    userId,
    level: playerLevel,
    prestigeLevel,
    militaryRankPercent,
    rate,
    skillReset,
    objective,
    points: {
      total: totalPoints,
      spent,
      locked: lockedPoints,
      available: Math.max(0, totalPoints - spent - lockedPoints),
    },
    current,
    recommended,
    skillChanges,
    gearSuggestion,
    gearCost: best?.stats.buildCost ?? 0,
    simulation: {
      hits: economy.hits,
      damage: economy.damage,
      critPct: recommended.critChance,
      cost: economy.totalCost,
      revenue: economy.totalRevenue,
      net: economy.net,
      roi: economy.roi,
    },
    economy,
    currentEconomy,
  };
}
