// ============================================================================
// WarEra Strategic Resources — bonus 2026
// Sumber: patch note "Strategic resources" (Nov 2026).
//
// - 1 / 4 / 9 copy (region) memberi level 1 / 2 / 3. Copy di antaranya = 0.
// - Bonus bersifat multiplikatif per level (level 2 = 2x, level 3 = 3x).
// - Alliance: semua anggota dapat bonus dari TOTAL copy alliance.
//   Tanpa alliance / suspend: hanya region milik negara sendiri yang dihitung.
// - Resource tidak lagi memberi uang.
// ============================================================================

export type StrategicResourceKey =
  | 'rareEarths'
  | 'gold'
  | 'lithium'
  | 'coal'
  | 'diamonds'
  | 'uranium';

export type StrategicResourceLevel = 0 | 1 | 2 | 3;

/** Jumlah copy yang dibutuhkan untuk tiap level (index = level). */
export const STRATEGIC_COPIES_PER_LEVEL: readonly [number, number, number] = [1, 4, 9];
export const STRATEGIC_MAX_LEVEL = 3;

export interface StrategicBonus {
  /** Poin skill Production (self-work +3 PP per poin). */
  production: number;
  /** Poin skill Management (+2% output perusahaan per poin). */
  management: number;
  /** Poin energi (kapasitas self-work). */
  energy: number;
  /** Poin precision (combat). */
  precision: number;
  /** Poin health / max HP (combat). */
  health: number;
  /** Persen loot chance (combat). */
  lootChance: number;
  /** Persen development income (pendapatan negara). */
  developmentIncomePercent: number;
}

export const EMPTY_STRATEGIC_BONUS: StrategicBonus = {
  production: 0,
  management: 0,
  energy: 0,
  precision: 0,
  health: 0,
  lootChance: 0,
  developmentIncomePercent: 0,
};

export interface StrategicResourceDef {
  key: StrategicResourceKey;
  name: string;
  /** Bonus untuk level 1 (dikali level). */
  perLevel: Partial<StrategicBonus>;
  /** Label ringkas untuk UI. */
  label: string;
}

export const STRATEGIC_RESOURCES: StrategicResourceDef[] = [
  {
    key: 'rareEarths',
    name: 'Rare earths',
    perLevel: { production: 3 },
    label: '+3 Production',
  },
  {
    key: 'gold',
    name: 'Gold',
    perLevel: { management: 1 },
    label: '+1 Management',
  },
  {
    key: 'lithium',
    name: 'Lithium',
    perLevel: { energy: 10 },
    label: '+10 Energy',
  },
  {
    key: 'coal',
    name: 'Coal',
    perLevel: { precision: 5 },
    label: '+5 Precision',
  },
  {
    key: 'diamonds',
    name: 'Diamonds',
    perLevel: { health: 10 },
    label: '+10 Health',
  },
  {
    key: 'uranium',
    name: 'Uranium',
    perLevel: { developmentIncomePercent: 100, lootChance: 2 },
    label: '+100% development income, +2 Loot chance',
  },
];

export const STRATEGIC_MAP: Record<StrategicResourceKey, StrategicResourceDef> = Object.fromEntries(
  STRATEGIC_RESOURCES.map((def) => [def.key, def])
) as Record<StrategicResourceKey, StrategicResourceDef>;

export type StrategicLevels = Record<StrategicResourceKey, StrategicResourceLevel>;
export type StrategicCopies = Record<StrategicResourceKey, number>;

export function emptyStrategicLevels(): StrategicLevels {
  return { rareEarths: 0, gold: 0, lithium: 0, coal: 0, diamonds: 0, uranium: 0 };
}

export function emptyStrategicCopies(): StrategicCopies {
  return { rareEarths: 0, gold: 0, lithium: 0, coal: 0, diamonds: 0, uranium: 0 };
}

/** 1/4/9 copy -> level 1/2/3. Nilai di antaranya tidak menambah level. */
export function copiesToLevel(copies: number): StrategicResourceLevel {
  const n = Math.max(0, Math.floor(Number(copies) || 0));
  if (n >= STRATEGIC_COPIES_PER_LEVEL[2]) return 3;
  if (n >= STRATEGIC_COPIES_PER_LEVEL[1]) return 2;
  if (n >= STRATEGIC_COPIES_PER_LEVEL[0]) return 1;
  return 0;
}

/** Copy minimum untuk naik ke level berikutnya (null kalau sudah level 3). */
export function nextLevelRequirement(copies: number): number | null {
  const level = copiesToLevel(copies);
  if (level === STRATEGIC_MAX_LEVEL) return null;
  return STRATEGIC_COPIES_PER_LEVEL[level];
}

export function levelsFromCopies(copies: Partial<Record<StrategicResourceKey, number>>): StrategicLevels {
  const levels = emptyStrategicLevels();
  for (const def of STRATEGIC_RESOURCES) {
    levels[def.key] = copiesToLevel(copies[def.key] ?? 0);
  }
  return levels;
}

export function sumStrategicLevels(list: Array<Partial<StrategicLevels>>): StrategicLevels {
  const total = emptyStrategicLevels();
  for (const levels of list) {
    for (const def of STRATEGIC_RESOURCES) {
      total[def.key] += levels[def.key] ?? 0;
    }
  }
  return total;
}

export function sumStrategicCopies(list: Array<Partial<Record<StrategicResourceKey, number>>>): StrategicCopies {
  const total = emptyStrategicCopies();
  for (const copies of list) {
    for (const def of STRATEGIC_RESOURCES) {
      total[def.key] += Math.max(0, Math.floor(Number(copies[def.key]) || 0));
    }
  }
  return total;
}

/** Bonus total dari level strategic resource (level 2 = 2x, level 3 = 3x). */
export function bonusFromLevels(levels: Partial<StrategicLevels>): StrategicBonus {
  const bonus: StrategicBonus = { ...EMPTY_STRATEGIC_BONUS };
  for (const def of STRATEGIC_RESOURCES) {
    const level = levels[def.key] ?? 0;
    if (level <= 0) continue;
    for (const [stat, value] of Object.entries(def.perLevel)) {
      bonus[stat as keyof StrategicBonus] += (value ?? 0) * level;
    }
  }
  return bonus;
}

export function bonusFromCopies(copies: Partial<Record<StrategicResourceKey, number>>): StrategicBonus {
  return bonusFromLevels(levelsFromCopies(copies));
}

/**
 * Bonus yang diterima satu negara.
 * - allied = true  -> total copy seluruh alliance dipakai bersama.
 * - allied = false -> hanya copy negara sendiri (tanpa alliance / suspend).
 */
export function bonusForMember(params: {
  ownCopies: Partial<Record<StrategicResourceKey, number>>;
  allianceCopies?: Array<Partial<Record<StrategicResourceKey, number>>>;
  allied: boolean;
}): StrategicBonus {
  if (params.allied && params.allianceCopies && params.allianceCopies.length > 0) {
    return bonusFromCopies(sumStrategicCopies(params.allianceCopies));
  }
  return bonusFromCopies(params.ownCopies);
}

/** Bonus Management sebagai persen output perusahaan (+2% per poin). */
export function managementPercentFromBonus(bonus: StrategicBonus): number {
  return bonus.management * 2;
}

/** PP self-work per sesi: 30 + 3 x (level Production + bonus Production). */
export function selfWorkPPWithBonus(productionLevel: number, bonus: StrategicBonus): number {
  const base = 30;
  const perLevel = 3;
  return base + perLevel * (Math.max(0, productionLevel) + Math.max(0, bonus.production));
}

/** Total energi harian: base 100 + 10 per level skill Energy + bonus Lithium. */
export function energyPoolWithBonus(energyLevel: number, bonus: StrategicBonus): number {
  const base = 100;
  const perLevel = 10;
  return base + perLevel * Math.max(0, energyLevel) + Math.max(0, bonus.energy);
}

/**
 * Parse `strategicResources` mentah dari API negara.
 * Shape: `{ resources: { coal: [regionId, ...], ... } }` atau `{ coal: [...] }`.
 * Copy = jumlah region unik pemegang resource.
 */
export function parseStrategicCopies(raw: unknown): StrategicCopies {
  const copies = emptyStrategicCopies();
  if (!raw || typeof raw !== 'object') return copies;
  const root = raw as Record<string, unknown>;
  const resources = (root.resources && typeof root.resources === 'object'
    ? root.resources
    : root) as Record<string, unknown>;

  for (const def of STRATEGIC_RESOURCES) {
    const entry = resources[def.key];
    if (Array.isArray(entry)) {
      copies[def.key] = new Set(entry.map(String)).size;
    } else if (typeof entry === 'number') {
      copies[def.key] = Math.max(0, Math.floor(entry));
    } else if (entry && typeof entry === 'object') {
      const regions = (entry as Record<string, unknown>).regions;
      if (Array.isArray(regions)) copies[def.key] = new Set(regions.map(String)).size;
    }
  }
  return copies;
}

/** Ringkasan teks bonus, untuk tooltip/panel. */
export function describeBonus(bonus: StrategicBonus): string[] {
  const parts: string[] = [];
  if (bonus.production) parts.push(`+${bonus.production} Production`);
  if (bonus.management) parts.push(`+${bonus.management} Management`);
  if (bonus.energy) parts.push(`+${bonus.energy} Energy`);
  if (bonus.precision) parts.push(`+${bonus.precision} Precision`);
  if (bonus.health) parts.push(`+${bonus.health} Health`);
  if (bonus.lootChance) parts.push(`+${bonus.lootChance}% Loot`);
  if (bonus.developmentIncomePercent) parts.push(`+${bonus.developmentIncomePercent}% Dev income`);
  return parts;
}
