import {
  COMBAT_SKILLS,
  DEFAULT_SETTINGS,
  DEFAULT_SIM_SETTINGS,
  MAX_SKILL_LEVEL,
  MILITARY_RANKS,
  SLOT_LABEL,
  buildGearOptions,
  clampLevel,
  computeCombatStats,
  emptySkillLevels,
  generateBuilds,
  maxSkillLevelForPrestige,
  simulateCombat,
  skillPointCost,
  skillTotalCost,
  sumSkillCost,
  type CombatSettings,
  type CombatSkillKey,
  type CombatStats,
  type GearPiece,
  type GearSlot,
  type UnitGear,
} from '../../../src/data/combatConfig';
import { EMPTY_STRATEGIC_BONUS } from '../../../src/data/strategicResources';

export type CombatObjective = 'dph' | 'dpd' | 'roi';

export interface CombatReport {
  username: string;
  userId: string;
  level: number;
  prestigeLevel: number;
  militaryRankPercent: number;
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

export async function buildCombatReport(
  base: string,
  userId: string,
  objective: CombatObjective = 'dpd',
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

  const gear = parseGear(equipment ?? profile.equipment, prices);
  const militaryRankPercent = getMilitaryRankPercent(profile);
  const settings: CombatSettings = {
    ...DEFAULT_SETTINGS,
    militaryRankPercent,
    prestigeLevel,
    strategicBonus: { ...EMPTY_STRATEGIC_BONUS },
  };

  const current = computeCombatStats(skillLevels, gear, settings);
  const recommendedLevels = recommendSkills({
    current: skillLevels,
    playerLevel,
    lockedPoints,
    gear,
    settings,
    objective,
  });
  const recommended = computeCombatStats(recommendedLevels, gear, settings);

  const builds = generateBuilds({
    skillLevels: recommendedLevels,
    gearOptions: buildGearOptions(prices),
    objective,
    settings,
    budget: 0,
    maxRarity: 'mythic',
    topKPerSlot: 2,
    maxResults: 1,
    requireWeapon: true,
  });
  const best = builds[0] ?? null;
  const gearSuggestion = best
    ? Object.entries(best.gear).map(
        ([slot, piece]) => `${SLOT_LABEL[slot as GearSlot] ?? slot}: ${piece?.name ?? piece?.code ?? '?'}`,
      )
    : [];

  const sim = simulateCombat(
    best?.stats ?? recommended,
    best?.gear ?? gear,
    {
      ...DEFAULT_SIM_SETTINGS,
      case1Price: prices.case1 ?? DEFAULT_SIM_SETTINGS.case1Price,
      case2Price: prices.case2 ?? DEFAULT_SIM_SETTINGS.case2Price,
      scrapPrice: prices.scraps ?? DEFAULT_SIM_SETTINGS.scrapPrice,
      steelPrice: prices.steel ?? DEFAULT_SIM_SETTINGS.steelPrice,
    },
    settings,
    recommendedLevels.lootChance,
  );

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
    gearCost: best?.cost ?? 0,
    simulation: {
      hits: sim.totalHits,
      damage: sim.totalDamage,
      critPct: sim.critPct,
      cost: sim.costs.total,
      revenue: sim.revenue.total,
      net: sim.netProfit,
      roi: sim.roi,
    },
  };
}
