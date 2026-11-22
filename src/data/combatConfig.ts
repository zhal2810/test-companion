import { GameItem } from '../types';
import { getGameItems } from './gameConfigStore';
import {
  EMPTY_STRATEGIC_BONUS,
  StrategicBonus,
} from './strategicResources';

// ============================================================================
// WarEra Combat Unit Optimizer — data & kalkulasi
// Semua tabel skill bersumber dari gameConfig.getGameConfig (v0.28.x).
// Model damage mengikuti engine 2026:
//   flat    = skill + weapon + overflow*4 + tournament
//   attack  = flat * ammo * rank * pill * battle
//   eDPH    = attack * (0.5 + 0.5*P + P*C*critDmg)
//   precision cap 100 (surplus -> +4 attack), crit chance cap 100
//   (skill cap 60, surplus -> +4 crit damage), crit damage max 490%.
// Tanpa ammo, firearm hanya dihitung 40 attack (level pisau) dan
// kehilangan crit chance + precision dari senjatanya.
// ============================================================================

export type CombatSkillKey =
  | 'attack'
  | 'precision'
  | 'criticalChance'
  | 'criticalDamages'
  | 'armor'
  | 'dodge'
  | 'health'
  | 'hunger'
  | 'lootChance';

export interface SkillDef {
  key: CombatSkillKey;
  name: string;
  desc: string;
  group: 'damage' | 'defense' | 'sustain';
  base: number;
  perLevel: number;
  unlockAtLevel: number;
  cap?: number;
  overflowTo?: CombatSkillKey;
  overflowValue?: number;
}

export const COMBAT_SKILLS: SkillDef[] = [
  { key: 'attack', name: 'Attack', group: 'damage', desc: '+25 dmg/level', base: 100, perLevel: 25, unlockAtLevel: 1 },
  { key: 'precision', name: 'Precision', group: 'damage', desc: '+5% hit/level (cap 100%)', base: 50, perLevel: 5, unlockAtLevel: 1, cap: 100, overflowTo: 'attack', overflowValue: 4 },
  { key: 'criticalChance', name: 'Crit Chance', group: 'damage', desc: '+5% crit/level (cap 60%)', base: 10, perLevel: 5, unlockAtLevel: 5, cap: 60, overflowTo: 'criticalDamages', overflowValue: 4 },
  { key: 'criticalDamages', name: 'Crit Damage', group: 'damage', desc: '+20% crit dmg/level', base: 100, perLevel: 20, unlockAtLevel: 10 },
  { key: 'armor', name: 'Armor', group: 'defense', desc: '+6 armor/level (max 60, total 200)', base: 0, perLevel: 6, unlockAtLevel: 5 },
  { key: 'dodge', name: 'Dodge', group: 'defense', desc: '+4 dodge/level (max 40, total 100)', base: 0, perLevel: 4, unlockAtLevel: 10 },
  { key: 'health', name: 'Health', group: 'sustain', desc: '+10 max HP/level', base: 100, perLevel: 10, unlockAtLevel: 5 },
  { key: 'hunger', name: 'Hunger', group: 'sustain', desc: '+1 slot makanan/level', base: 4, perLevel: 1, unlockAtLevel: 10 },
  { key: 'lootChance', name: 'Loot Chance', group: 'sustain', desc: '+2% loot/level', base: 5, perLevel: 2, unlockAtLevel: 1 },
];

export const SKILL_MAP = Object.fromEntries(
  COMBAT_SKILLS.map((s) => [s.key, s])
) as Record<CombatSkillKey, SkillDef>;

// ============================================================================
// Economic Skills
// ============================================================================

export type EconomicSkillKey =
  | 'energy'
  | 'production'
  | 'management'
  | 'companies';

export interface EconomicSkillDef {
  key: EconomicSkillKey;
  name: string;
  desc: string;
  base: number;
  perLevel: number;
  unlockAtLevel: number;
  group?: string;
}

export const ECONOMIC_SKILLS: EconomicSkillDef[] = [
  { key: 'energy', name: 'Energy', desc: 'Max energi & regen', base: 100, perLevel: 10, unlockAtLevel: 1 },
  { key: 'production', name: 'Production', desc: '+3 PP self-work/level', base: 30, perLevel: 3, unlockAtLevel: 1 },
  { key: 'companies', name: 'Companies', desc: '+1 batas perusahaan/level', base: 2, perLevel: 1, unlockAtLevel: 5 },
  { key: 'management', name: 'Management', desc: '+1%/level output', base: 1, perLevel: 1, unlockAtLevel: 10 },
];

export const ECONOMIC_SKILL_MAP = Object.fromEntries(
  ECONOMIC_SKILLS.map((s) => [s.key, s])
) as Record<EconomicSkillKey, EconomicSkillDef>;

export function emptyEconomicSkillLevels(): Record<EconomicSkillKey, number> {
  return {
    energy: 0,
    production: 0,
    companies: 0,
    management: 0,
  };
}

/** Red case = 1% dari case biasa. Dipakai sim & ekonomi deterministik. */
export const CASE2_DROP_RATE = 0.01;
/**
 * Batas total loot chance. Game memperbolehkan loot >100% (multiple case),
 * jadi tidak ada clamp total. 25% itu batas skill level 10, bukan batas total.
 */
export const LOOT_CHANCE_CAP = Number.POSITIVE_INFINITY;

export const MAX_SKILL_LEVEL = 10;
export const DEFAULT_POINTS_PER_LEVEL = 4;
/** Config prestige: tiap prestige menambah 1 level maksimal skill. */
export const PRESTIGE_SKILL_BONUS_LEVELS = 1;

/** Batas level skill efektif = 10 + prestige x skillBonusLevels. */
export function maxSkillLevelForPrestige(prestigeLevel: number): number {
  const lv = Math.max(0, Math.floor(Number(prestigeLevel) || 0));
  return MAX_SKILL_LEVEL + lv * PRESTIGE_SKILL_BONUS_LEVELS;
}

// ── Engine 2026 constants ────────────────────────────────────────────────────
/** Precision di atas 100% jadi +4 flat attack per 1%. */
export const PRECISION_CAP = 100;
export const PRECISION_OVERFLOW_ATTACK = 4;
/** Crit chance total (skill + weapon) di-cap 100%; surplus jadi +4 crit damage. */
export const CRIT_CHANCE_CAP = 100;
export const CRIT_OVERFLOW_CRIT_DAMAGE = 4;
/** 300% skill + 150% helmet + 40% overflow. */
export const CRIT_DAMAGE_CAP = 490;
/** Firearm tanpa ammo turun ke level pisau. */
export const UNLOADED_WEAPON_ATTACK = 40;
/** Total battle bonus di-cap +95% (revolt +115%). */
export const BATTLE_BONUS_CAP = 95;
/** Health hilang per hit sebelum armor. */
export const BASE_HEALTH_COST_PER_HIT = 10;
/** Regen health/hunger 10% max per jam. */
export const REGEN_PER_HOUR_PERCENT = 10;

/**
 * Rank militer setelah v0.28.2 (2026-11-09) — bonus 2× lipat.
 * Tabel penuh 120 langkah; level 1-based mengikuti endpoint profile.
 */
export interface MilitaryRank {
  /** 1-based, sesuai field `militaryRank` dari endpoint profile. */
  level: number;
  name: string;
  bonus: number;
  lifetimeDamage: number;
}

export const MILITARY_RANKS: MilitaryRank[] = [
  { level: 1, name: 'Initiate', bonus: 0.00, lifetimeDamage: 0 },
  { level: 2, name: '1★ Initiate', bonus: 0.50, lifetimeDamage: 500 },
  { level: 3, name: '2★ Initiate', bonus: 1.00, lifetimeDamage: 1_000 },
  { level: 4, name: '3★ Initiate', bonus: 1.50, lifetimeDamage: 2_000 },
  { level: 5, name: 'Trainee', bonus: 2.50, lifetimeDamage: 4_000 },
  { level: 6, name: '1★ Trainee', bonus: 3.00, lifetimeDamage: 5_000 },
  { level: 7, name: '2★ Trainee', bonus: 3.50, lifetimeDamage: 6_000 },
  { level: 8, name: '3★ Trainee', bonus: 4.00, lifetimeDamage: 8_000 },
  { level: 9, name: 'Recruit', bonus: 5.00, lifetimeDamage: 10_000 },
  { level: 10, name: '1★ Recruit', bonus: 5.50, lifetimeDamage: 11_400 },
  { level: 11, name: '2★ Recruit', bonus: 6.00, lifetimeDamage: 12_700 },
  { level: 12, name: '3★ Recruit', bonus: 6.50, lifetimeDamage: 15_300 },
  { level: 13, name: 'Cadet', bonus: 7.50, lifetimeDamage: 18_000 },
  { level: 14, name: '1★ Cadet', bonus: 8.00, lifetimeDamage: 20_400 },
  { level: 15, name: '2★ Cadet', bonus: 8.50, lifetimeDamage: 22_700 },
  { level: 16, name: '3★ Cadet', bonus: 9.00, lifetimeDamage: 27_300 },
  { level: 17, name: 'Private', bonus: 10.00, lifetimeDamage: 32_000 },
  { level: 18, name: '1★ Private', bonus: 10.50, lifetimeDamage: 35_000 },
  { level: 19, name: '2★ Private', bonus: 11.00, lifetimeDamage: 38_000 },
  { level: 20, name: '3★ Private', bonus: 11.50, lifetimeDamage: 44_000 },
  { level: 21, name: 'Trooper', bonus: 12.50, lifetimeDamage: 50_000 },
  { level: 22, name: '1★ Trooper', bonus: 13.00, lifetimeDamage: 55_000 },
  { level: 23, name: '2★ Trooper', bonus: 13.50, lifetimeDamage: 60_000 },
  { level: 24, name: '3★ Trooper', bonus: 14.00, lifetimeDamage: 70_000 },
  { level: 25, name: 'Specialist', bonus: 15.00, lifetimeDamage: 80_000 },
  { level: 26, name: '1★ Specialist', bonus: 15.50, lifetimeDamage: 87_500 },
  { level: 27, name: '2★ Specialist', bonus: 16.00, lifetimeDamage: 95_000 },
  { level: 28, name: '3★ Specialist', bonus: 16.50, lifetimeDamage: 110_000 },
  { level: 29, name: 'Corporal', bonus: 17.50, lifetimeDamage: 125_000 },
  { level: 30, name: '1★ Corporal', bonus: 18.00, lifetimeDamage: 138_000 },
  { level: 31, name: '2★ Corporal', bonus: 18.50, lifetimeDamage: 150_000 },
  { level: 32, name: '3★ Corporal', bonus: 19.00, lifetimeDamage: 175_000 },
  { level: 33, name: 'Sergeant', bonus: 20.00, lifetimeDamage: 200_000 },
  { level: 34, name: '1★ Sergeant', bonus: 20.50, lifetimeDamage: 217_000 },
  { level: 35, name: '2★ Sergeant', bonus: 21.00, lifetimeDamage: 234_000 },
  { level: 36, name: '3★ Sergeant', bonus: 21.50, lifetimeDamage: 267_000 },
  { level: 37, name: 'Vanguard', bonus: 22.50, lifetimeDamage: 300_000 },
  { level: 38, name: '1★ Vanguard', bonus: 23.00, lifetimeDamage: 325_000 },
  { level: 39, name: '2★ Vanguard', bonus: 23.50, lifetimeDamage: 350_000 },
  { level: 40, name: '3★ Vanguard', bonus: 24.00, lifetimeDamage: 400_000 },
  { level: 41, name: 'Operative', bonus: 25.00, lifetimeDamage: 450_000 },
  { level: 42, name: '1★ Operative', bonus: 25.50, lifetimeDamage: 487_000 },
  { level: 43, name: '2★ Operative', bonus: 26.00, lifetimeDamage: 524_000 },
  { level: 44, name: '3★ Operative', bonus: 26.50, lifetimeDamage: 597_000 },
  { level: 45, name: 'Petty Officer', bonus: 27.50, lifetimeDamage: 670_000 },
  { level: 46, name: '1★ Petty Officer', bonus: 28.00, lifetimeDamage: 725_000 },
  { level: 47, name: '2★ Petty Officer', bonus: 28.50, lifetimeDamage: 780_000 },
  { level: 48, name: '3★ Petty Officer', bonus: 29.00, lifetimeDamage: 890_000 },
  { level: 49, name: 'Chief', bonus: 30.00, lifetimeDamage: 1_000_000 },
  { level: 50, name: '1★ Chief', bonus: 30.50, lifetimeDamage: 1_090_000 },
  { level: 51, name: '2★ Chief', bonus: 31.00, lifetimeDamage: 1_170_000 },
  { level: 52, name: '3★ Chief', bonus: 31.50, lifetimeDamage: 1_330_000 },
  { level: 53, name: 'Warrant Officer', bonus: 32.50, lifetimeDamage: 1_500_000 },
  { level: 54, name: '1★ Warrant Officer', bonus: 33.00, lifetimeDamage: 1_630_000 },
  { level: 55, name: '2★ Warrant Officer', bonus: 33.50, lifetimeDamage: 1_750_000 },
  { level: 56, name: '3★ Warrant Officer', bonus: 34.00, lifetimeDamage: 1_990_000 },
  { level: 57, name: 'Ensign', bonus: 35.00, lifetimeDamage: 2_230_000 },
  { level: 58, name: '1★ Ensign', bonus: 35.50, lifetimeDamage: 2_430_000 },
  { level: 59, name: '2★ Ensign', bonus: 36.00, lifetimeDamage: 2_620_000 },
  { level: 60, name: '3★ Ensign', bonus: 36.50, lifetimeDamage: 3_010_000 },
  { level: 61, name: 'Lieutenant', bonus: 37.50, lifetimeDamage: 3_400_000 },
  { level: 62, name: '1★ Lieutenant', bonus: 38.00, lifetimeDamage: 3_670_000 },
  { level: 63, name: '2★ Lieutenant', bonus: 38.50, lifetimeDamage: 3_940_000 },
  { level: 64, name: '3★ Lieutenant', bonus: 39.00, lifetimeDamage: 4_470_000 },
  { level: 65, name: 'Captain', bonus: 40.00, lifetimeDamage: 5_000_000 },
  { level: 66, name: '1★ Captain', bonus: 40.50, lifetimeDamage: 5_450_000 },
  { level: 67, name: '2★ Captain', bonus: 41.00, lifetimeDamage: 5_900_000 },
  { level: 68, name: '3★ Captain', bonus: 41.50, lifetimeDamage: 6_800_000 },
  { level: 69, name: 'Major', bonus: 42.50, lifetimeDamage: 7_700_000 },
  { level: 70, name: '1★ Major', bonus: 43.00, lifetimeDamage: 8_330_000 },
  { level: 71, name: '2★ Major', bonus: 43.50, lifetimeDamage: 8_950_000 },
  { level: 72, name: '3★ Major', bonus: 44.00, lifetimeDamage: 10_200_000 },
  { level: 73, name: 'Lt. Colonel', bonus: 45.00, lifetimeDamage: 11_500_000 },
  { level: 74, name: '1★ Lt. Colonel', bonus: 45.50, lifetimeDamage: 12_500_000 },
  { level: 75, name: '2★ Lt. Colonel', bonus: 46.00, lifetimeDamage: 13_400_000 },
  { level: 76, name: '3★ Lt. Colonel', bonus: 46.50, lifetimeDamage: 15_200_000 },
  { level: 77, name: 'Colonel', bonus: 47.50, lifetimeDamage: 17_000_000 },
  { level: 78, name: '1★ Colonel', bonus: 48.00, lifetimeDamage: 18_500_000 },
  { level: 79, name: '2★ Colonel', bonus: 48.50, lifetimeDamage: 20_000_000 },
  { level: 80, name: '3★ Colonel', bonus: 49.00, lifetimeDamage: 23_000_000 },
  { level: 81, name: 'Brigadier', bonus: 50.00, lifetimeDamage: 26_000_000 },
  { level: 82, name: '1★ Brigadier', bonus: 50.50, lifetimeDamage: 28_200_000 },
  { level: 83, name: '2★ Brigadier', bonus: 51.00, lifetimeDamage: 30_400_000 },
  { level: 84, name: '3★ Brigadier', bonus: 51.50, lifetimeDamage: 34_700_000 },
  { level: 85, name: 'Commodore', bonus: 52.50, lifetimeDamage: 39_000_000 },
  { level: 86, name: '1★ Commodore', bonus: 53.00, lifetimeDamage: 42_200_000 },
  { level: 87, name: '2★ Commodore', bonus: 53.50, lifetimeDamage: 45_400_000 },
  { level: 88, name: '3★ Commodore', bonus: 54.00, lifetimeDamage: 51_700_000 },
  { level: 89, name: 'Marshal', bonus: 55.00, lifetimeDamage: 58_000_000 },
  { level: 90, name: '1★ Marshal', bonus: 55.50, lifetimeDamage: 65_000_000 },
  { level: 91, name: '2★ Marshal', bonus: 56.00, lifetimeDamage: 72_000_000 },
  { level: 92, name: '3★ Marshal', bonus: 56.50, lifetimeDamage: 86_000_000 },
  { level: 93, name: 'Rear Admiral', bonus: 57.50, lifetimeDamage: 100_000_000 },
  { level: 94, name: '1★ Rear Admiral', bonus: 58.00, lifetimeDamage: 114_000_000 },
  { level: 95, name: '2★ Rear Admiral', bonus: 58.50, lifetimeDamage: 127_000_000 },
  { level: 96, name: '3★ Rear Admiral', bonus: 59.00, lifetimeDamage: 153_000_000 },
  { level: 97, name: 'Vice Admiral', bonus: 60.00, lifetimeDamage: 180_000_000 },
  { level: 98, name: '1★ Vice Admiral', bonus: 60.50, lifetimeDamage: 217_000_000 },
  { level: 99, name: '2★ Vice Admiral', bonus: 61.00, lifetimeDamage: 254_000_000 },
  { level: 100, name: '3★ Vice Admiral', bonus: 61.50, lifetimeDamage: 327_000_000 },
  { level: 101, name: 'Admiral', bonus: 62.50, lifetimeDamage: 400_000_000 },
  { level: 102, name: '1★ Admiral', bonus: 63.00, lifetimeDamage: 445_000_000 },
  { level: 103, name: '2★ Admiral', bonus: 63.50, lifetimeDamage: 489_000_000 },
  { level: 104, name: '3★ Admiral', bonus: 64.00, lifetimeDamage: 577_000_000 },
  { level: 105, name: 'Lt. General', bonus: 65.00, lifetimeDamage: 666_000_000 },
  { level: 106, name: '1★ Lt. General', bonus: 65.50, lifetimeDamage: 694_000_000 },
  { level: 107, name: '2★ Lt. General', bonus: 66.00, lifetimeDamage: 722_000_000 },
  { level: 108, name: '3★ Lt. General', bonus: 66.50, lifetimeDamage: 767_000_000 },
  { level: 109, name: '4★ Lt. General', bonus: 67.00, lifetimeDamage: 833_000_000 },
  { level: 110, name: '5★ Lt. General', bonus: 67.50, lifetimeDamage: 917_000_000 },
  { level: 111, name: 'General', bonus: 68.50, lifetimeDamage: 1_000_000_000 },
  { level: 112, name: '1★ General', bonus: 69.00, lifetimeDamage: 1_090_000_000 },
  { level: 113, name: '2★ General', bonus: 69.50, lifetimeDamage: 1_170_000_000 },
  { level: 114, name: '3★ General', bonus: 70.00, lifetimeDamage: 1_300_000_000 },
  { level: 115, name: '4★ General', bonus: 70.50, lifetimeDamage: 1_500_000_000 },
  { level: 116, name: '5★ General', bonus: 71.00, lifetimeDamage: 1_750_000_000 },
  { level: 117, name: 'Commander', bonus: 72.00, lifetimeDamage: 2_000_000_000 },
  { level: 118, name: 'High Commander', bonus: 73.00, lifetimeDamage: 3_000_000_000 },
  { level: 119, name: 'Chief Commander', bonus: 74.00, lifetimeDamage: 5_000_000_000 },
  { level: 120, name: 'Supreme Commander', bonus: 75.00, lifetimeDamage: 10_000_000_000 }
];

/** Rank aktif dari level endpoint (1-based). Level di luar range di-clamp. */
export function getMilitaryRankByLevel(level: number): MilitaryRank {
  const idx = Math.max(0, Math.min(MILITARY_RANKS.length - 1, Math.round(Number(level) || 0) - 1));
  return MILITARY_RANKS[idx];
}

/** Rank berikutnya, atau null kalau sudah rank tertinggi. */
export function getNextMilitaryRank(level: number): MilitaryRank | null {
  const idx = Math.max(0, Math.min(MILITARY_RANKS.length - 1, Math.round(Number(level) || 0) - 1));
  return MILITARY_RANKS[idx + 1] ?? null;
}

// Biaya poin: level ke-N butuh N poin. Total menuju level L = L*(L+1)/2.
// (Terverifikasi: profil level 45 -> totalSkillPoints 180 = 45*4,
//  spentSkillPoints 178 = Σ L(L+1)/2.)
export function skillPointCost(nextLevel: number): number {
  return Math.max(1, Math.round(nextLevel));
}
export function skillTotalCost(level: number, maxLevel = MAX_SKILL_LEVEL): number {
  // Level bonus dari prestige (di atas 10) tidak memakan poin.
  const lv = Math.min(MAX_SKILL_LEVEL, clampLevel(level, maxLevel));
  return (lv * (lv + 1)) / 2;
}
export function clampLevel(v: number, maxLevel = MAX_SKILL_LEVEL): number {
  return Math.max(0, Math.min(maxLevel, Math.round(v || 0)));
}
export function skillValue(def: SkillDef, level: number, maxLevel = MAX_SKILL_LEVEL): number {
  return def.base + def.perLevel * clampLevel(level, maxLevel);
}

// ============================================================================
// Gear
// ============================================================================

export type GearSlot =
  | 'weapon'
  | 'helmet'
  | 'chest'
  | 'pants'
  | 'boots'
  | 'gloves'
  | 'ammo'
  | 'food';

export type GearStatKey =
  | 'attack'
  | 'criticalChance'
  | 'criticalDamages'
  | 'armor'
  | 'dodge'
  | 'precision'
  | 'percentAttack'
  | 'healthRegenPercent';

export const STAT_LABELS: Record<GearStatKey, string> = {
  attack: 'Attack',
  criticalChance: 'Crit Chance',
  criticalDamages: 'Crit Dmg',
  armor: 'Armor',
  dodge: 'Dodge',
  precision: 'Precision',
  percentAttack: 'Attack %',
  healthRegenPercent: 'Heal %',
};

export interface GearPiece {
  code: string;
  name: string;
  slot: GearSlot;
  rarity: string;
  stats: Partial<Record<GearStatKey, number>>;
  ranges?: Partial<Record<GearStatKey, [number, number]>>;
  price: number;
  priceSource: 'market' | 'estimate';
  wear: number;
  healPercent?: number;
  buffPercent?: number;
}

export interface UnitGear {
  weapon?: GearPiece;
  helmet?: GearPiece;
  chest?: GearPiece;
  pants?: GearPiece;
  boots?: GearPiece;
  gloves?: GearPiece;
  ammo?: GearPiece;
  food?: GearPiece;
}

export const GEAR_SLOTS: { slot: GearSlot; label: string; itemCodes: string[] }[] = [
  { slot: 'weapon', label: 'Senjata', itemCodes: ['knife', 'gun', 'rifle', 'sniper', 'tank', 'jet'] },
  { slot: 'helmet', label: 'Helm', itemCodes: ['helmet1', 'helmet2', 'helmet3', 'helmet4', 'helmet5', 'helmet6'] },
  { slot: 'chest', label: 'Rompi', itemCodes: ['chest1', 'chest2', 'chest3', 'chest4', 'chest5', 'chest6'] },
  { slot: 'pants', label: 'Celana', itemCodes: ['pants1', 'pants2', 'pants3', 'pants4', 'pants5', 'pants6'] },
  { slot: 'boots', label: 'Sepatu', itemCodes: ['boots1', 'boots2', 'boots3', 'boots4', 'boots5', 'boots6'] },
  { slot: 'gloves', label: 'Sarung Tangan', itemCodes: ['gloves1', 'gloves2', 'gloves3', 'gloves4', 'gloves5', 'gloves6'] },
  { slot: 'ammo', label: 'Amunisi', itemCodes: ['lightAmmo', 'ammo', 'heavyAmmo'] },
  { slot: 'food', label: 'Makanan', itemCodes: ['bread', 'steak', 'cookedFish'] },
];

export const SLOT_LABEL: Record<GearSlot, string> = Object.fromEntries(
  GEAR_SLOTS.map((s) => [s.slot, s.label])
) as Record<GearSlot, string>;

// Estimasi harga gear (tidak dijual di Item Markt, jadi tidak ada harga pasar).
// Harga bisa diedit manual di UI.
// Source: WarEra War Planner defaults (TheGroxEmpire/warera-war-planner)
const RARITY_PRICE: Record<string, number> = {
  common: 2,
  uncommon: 7,
  rare: 27,
  epic: 70,
  legendary: 210,
  mythic: 650,
};
const WEAPON_PRICE: Record<string, number> = {
  knife: 2,
  gun: 8,
  rifle: 27,
  sniper: 70,
  tank: 200,
  jet: 650,
};
export const CONSUMABLE_ESTIMATES: Record<string, number> = {
  lightAmmo: 0.2,
  ammo: 0.7,
  heavyAmmo: 2.7,
  bread: 1.7,
  steak: 3.7,
  cookedFish: 7.6,
  cocain: 36,
};

function gearSlotOfItem(item: GameItem): GearSlot | null {
  if (item.usage === 'weapon') return 'weapon';
  if (['helmet', 'chest', 'pants', 'boots', 'gloves'].includes(item.usage ?? '')) {
    return item.usage as GearSlot;
  }
  if (item.flatStats?.healthRegenPercent) return 'food';
  if (item.flatStats?.percentAttack) return 'ammo';
  return null;
}

export function makeGearPiece(
  item: GameItem,
  marketPrices?: Record<string, number> | null,
  overrideStats?: Partial<Record<GearStatKey, number>>,
  overridePrice?: number
): GearPiece {
  const slot = gearSlotOfItem(item) ?? 'ammo';
  const stats: Partial<Record<GearStatKey, number>> = {};
  const ranges: Partial<Record<GearStatKey, [number, number]>> = {};

  if (item.dynamicStats) {
    (Object.entries(item.dynamicStats) as [GearStatKey, [number, number]][]).forEach(([k, range]) => {
      ranges[k] = range;
      stats[k] = Math.round((range[0] + range[1]) / 2);
    });
  }
  if (item.flatStats) {
    Object.entries(item.flatStats).forEach(([k, v]) => {
      if (k === 'percentAttack' || k === 'healthRegenPercent') stats[k as GearStatKey] = v;
    });
  }
  if (overrideStats) Object.assign(stats, overrideStats);

  let price: number;
  let priceSource: 'market' | 'estimate' = 'estimate';
  const mkt = marketPrices?.[item.code] ?? marketPrices?.[item.code.toLowerCase()];
  if (typeof mkt === 'number' && mkt > 0) {
    price = mkt;
    priceSource = 'market';
  } else {
    price =
      overridePrice ??
      (slot === 'weapon'
        ? WEAPON_PRICE[item.code] ?? RARITY_PRICE[item.rarity] ?? 100
        : slot === 'ammo' || slot === 'food'
          ? CONSUMABLE_ESTIMATES[item.code] ?? 1
          : RARITY_PRICE[item.rarity] ?? 100);
  }

  const piece: GearPiece = {
    code: item.code,
    name: item.name,
    slot,
    rarity: item.rarity,
    stats,
    ranges,
    price,
    priceSource,
    wear: slot === 'weapon' ? 2 : slot === 'ammo' || slot === 'food' ? 0 : 1,
  };
  if (slot === 'food') piece.healPercent = stats.healthRegenPercent;
  return piece;
}

export function buildGearOptions(
  marketPrices: Record<string, number> | null
): Record<GearSlot, GearPiece[]> {
  const items = getGameItems();
  const result = {
    weapon: [],
    helmet: [],
    chest: [],
    pants: [],
    boots: [],
    gloves: [],
    ammo: [],
    food: [],
  } as Record<GearSlot, GearPiece[]>;

  for (const { slot, itemCodes } of GEAR_SLOTS) {
    for (const code of itemCodes) {
      const item = items[code] || items[code.toLowerCase()];
      if (!item) continue;
      const piece = makeGearPiece(item, marketPrices);
      if (piece.price > 0) result[slot].push(piece);
    }
  }
  return result;
}

// ============================================================================
// Model Combat
// ============================================================================

export interface CombatSettings {
  militaryRankPercent: number; // bonus % damage dari rank militer (live: attack.militaryRankPercent)
  ammoPerHit: number;          // konsumsi amunisi per serangan (1)
  bountyPer1000: number;       // cc yang didapat per 1.000 damage (0 = off)
  pillEnabled: boolean;        // pill/cocain fase fresh: attack ×1.60
  regenPerHourPercent: number; // regen HP/hunger per jam (10)
  healthCostPerHit: number;    // HP yang hilang per serangan (10)
  armorDenom: number;          // 40 pada armor/(armor+40)
  dodgeDenom: number;          // 40 pada dodge/(dodge+40)
  dmgReductionCap: number;     // cap total armor DR (0.9)
  /** Bonus turnamen: flat attack points, +25 per level bonus. */
  tournamentAttackPoints: number;
  /** Total battle bonus dalam persen (multiplicative, cap +95). */
  battleBonusPercent: number;
  /** Harga pil/cocain per window; fallback saat market tidak tersedia. */
  pillPrice: number;
  /** Window simulasi regen per hari (default 8; 8 = window pill). */
  hoursPerDay: number;
  /** Level prestige user: tiap level menambah batas maksimal skill. */
  prestigeLevel: number;
  /**
   * Mode optimizer v2: prestige dialokasikan per skill.
   * Level efektif = base level + prestige skill ini.
   * Kalau tidak diisi, perilaku lama dipakai (prestige global = cap).
   */
  prestigeBySkill?: Partial<Record<CombatSkillKey, number>>;
  /**
   * Mode optimizer v2: crit hanya terjadi pada hit yang kena.
   * Default false dipakai caller lama (Discord) supaya output tidak berubah.
   */
  critOnLandedHit?: boolean;
  /**
   * Mode optimizer v2: pil ×1,60 selama 8 jam lalu ×0,40 selama cooldown.
   * Default false dipakai caller lama supaya output Discord tidak berubah.
   */
  twoPhasePill?: boolean;
  /** Cooldown tetap pil menurut codex (jam). */
  pillCooldownHours?: number;
  /** Attack multiplier saat cooldown pil. */
  pillCooldownMult?: number;
  /** Bonus strategic resource (alliance / negara). */
  strategicBonus: StrategicBonus;
}

export const DEFAULT_SETTINGS: CombatSettings = {
  militaryRankPercent: 0,
  ammoPerHit: 1,
  bountyPer1000: 0.08,
  pillEnabled: true,
  pillPrice: 36,
  regenPerHourPercent: REGEN_PER_HOUR_PERCENT,
  healthCostPerHit: BASE_HEALTH_COST_PER_HIT,
  armorDenom: 40,
  dodgeDenom: 40,
  dmgReductionCap: 0.9,
  tournamentAttackPoints: 0,
  battleBonusPercent: 75,
  hoursPerDay: 8,
  twoPhasePill: false,
  pillCooldownHours: 15.5,
  pillCooldownMult: 0.4,
  prestigeLevel: 0,
  strategicBonus: { ...EMPTY_STRATEGIC_BONUS },
};

export interface CombatStats {
  attackBase: number;
  attackBurst: number;
  attackAvg: number;
  precision: number;
  critChance: number;
  critDamage: number;
  armorTotal: number;
  dodgeTotal: number;
  maxHealth: number;
  maxHunger: number;
  armorDR: number;
  dodgeRate: number;
  healthLossPerHit: number;
  expectedHealthPerHit: number;
  critMult: number;
  normalProb: number;
  critProb: number;
  missProb: number;
  eDPHBurst: number;
  eDPH: number;
  /** eDPH fase cooldown pil (×0,40 relatif terhadap fase aktif). */
  eDPHCooldown: number;
  /** Hit yang dijalani selama cooldown pil dalam siklus 24 jam. */
  hitsCooldown: number;
  /** Damage 24 jam termasuk cooldown pil. Sama dengan dPD kalau twoPhasePill off. */
  dPDCycle: number;
  passiveHealthPerDay: number;
  foodPerDay: number;
  healthFromFoodPerDay: number;
  totalHealthPerDay: number;
  hitsPerDay: number;
  dPD: number;
  buildCost: number;
  ammoCostPerHit: number;
  foodCostPerHit: number;
  wearCostPerHit: number;
  pillCostPerHit: number;
  costPerHit: number;
  damagePerGold: number;
  netPerHit: number;
  paybackHits: number;
}

export function emptySkillLevels(): Record<CombatSkillKey, number> {
  return {
    attack: 0,
    precision: 0,
    criticalChance: 0,
    criticalDamages: 0,
    armor: 0,
    dodge: 0,
    health: 0,
    hunger: 0,
    lootChance: 0,
  };
}

export function sumSkillCost(
  levels: Partial<Record<CombatSkillKey, number>>,
  maxLevel = MAX_SKILL_LEVEL,
): number {
  return COMBAT_SKILLS.reduce((sum, def) => sum + skillTotalCost(levels[def.key] ?? 0, maxLevel), 0);
}

function gv(stats: Partial<Record<GearStatKey, number>> | undefined, key: GearStatKey): number {
  return stats?.[key] ?? 0;
}

/** Bulatkan ke N significant digit (game: effective armor 2 digit). */
export function roundSignificant(value: number, digits: number): number {
  if (!(value > 0) || !Number.isFinite(value)) return 0;
  const exp = Math.floor(Math.log10(value));
  const factor = Math.pow(10, digits - 1 - exp);
  return Math.round(value * factor) / factor;
}

export function computeCombatStats(
  skillLevels: Partial<Record<CombatSkillKey, number>>,
  gear: UnitGear,
  settings: CombatSettings
): CombatStats {
  const globalMaxLevel = maxSkillLevelForPrestige(settings.prestigeLevel);
  const bonus = settings.strategicBonus ?? EMPTY_STRATEGIC_BONUS;
  const maxFor = (k: CombatSkillKey): number =>
    settings.prestigeBySkill
      ? MAX_SKILL_LEVEL + Math.max(0, Math.round(settings.prestigeBySkill[k] ?? 0))
      : globalMaxLevel;
  const lv = (k: CombatSkillKey) => clampLevel(skillLevels[k] ?? 0, maxFor(k));

  const attackSkill = skillValue(SKILL_MAP.attack, lv('attack'), maxFor('attack'));
  const precisionSkill = skillValue(SKILL_MAP.precision, lv('precision'), maxFor('precision'));
  const critChanceSkill = skillValue(SKILL_MAP.criticalChance, lv('criticalChance'), maxFor('criticalChance'));
  const critDmgSkill = skillValue(SKILL_MAP.criticalDamages, lv('criticalDamages'), maxFor('criticalDamages'));
  const armorSkill = skillValue(SKILL_MAP.armor, lv('armor'), maxFor('armor'));
  const dodgeSkill = skillValue(SKILL_MAP.dodge, lv('dodge'), maxFor('dodge'));
  const maxHealth = skillValue(SKILL_MAP.health, lv('health'), maxFor('health')) + Math.max(0, bonus.health);
  const maxHunger = skillValue(SKILL_MAP.hunger, lv('hunger'), maxFor('hunger'));

  // Ammo & senjata: firearm tanpa ammo turun ke level pisau (40 attack) dan
  // kehilangan crit chance + precision bawaan senjata. Pisau tidak butuh ammo.
  const weaponCode = gear.weapon?.code ?? '';
  const isFirearm = Boolean(gear.weapon) && weaponCode !== 'knife';
  const hasAmmo = Boolean(gear.ammo);
  const unloadedFirearm = isFirearm && !hasAmmo;

  const weaponAttackRaw = gv(gear.weapon?.stats, 'attack');
  const weaponAttack = unloadedFirearm
    ? Math.min(weaponAttackRaw, UNLOADED_WEAPON_ATTACK)
    : weaponAttackRaw;
  const weaponCritChance = unloadedFirearm ? 0 : gv(gear.weapon?.stats, 'criticalChance');
  const weaponPrecision = unloadedFirearm ? 0 : gv(gear.weapon?.stats, 'precision');

  // Precision — cap 100, surplus x4 -> flat attack.
  // Bonus strategic resource (Coal) masuk sebelum cap, jadi bisa overflow.
  let precisionTotal =
    precisionSkill +
    gv(gear.gloves?.stats, 'precision') +
    weaponPrecision +
    Math.max(0, bonus.precision);
  const precisionOverflow = Math.max(0, precisionTotal - PRECISION_CAP);
  precisionTotal = Math.min(precisionTotal, PRECISION_CAP);

  // Crit chance — total cap 100 (skill max 60 + weapon max 50),
  // surplus x4 -> crit damage.
  let critChanceTotal = critChanceSkill + weaponCritChance;
  const critOverflow = Math.max(0, critChanceTotal - CRIT_CHANCE_CAP);
  critChanceTotal = Math.min(critChanceTotal, CRIT_CHANCE_CAP);

  // flat attack = skill + weapon + overflow + equipment/tournament
  const tournamentAttack = Math.max(0, settings.tournamentAttackPoints ?? 0);
  const attackBase =
    attackSkill +
    weaponAttack +
    precisionOverflow * PRECISION_OVERFLOW_ATTACK +
    tournamentAttack;

  const critDamage = Math.min(
    CRIT_DAMAGE_CAP,
    critDmgSkill +
      gv(gear.helmet?.stats, 'criticalDamages') +
      critOverflow * CRIT_OVERFLOW_CRIT_DAMAGE,
  );

  const ammoPercent = hasAmmo ? gv(gear.ammo?.stats, 'percentAttack') : 0;
  const rankMult = 1 + Math.max(0, settings.militaryRankPercent) / 100;

  // Pill: fresh = x1.60. (Fase cooldown x0.40 tidak dipakai sebagai default.)
  const hasPill = settings.pillEnabled;
  const pillMult = hasPill ? 1.6 : 1;

  // Battle bonus: satu faktor multiplicative, cap +95%.
  const battlePercent = Math.min(
    BATTLE_BONUS_CAP,
    Math.max(-100, settings.battleBonusPercent ?? 0),
  );
  const battleMult = 1 + battlePercent / 100;

  const attackBurst =
    attackBase * (1 + ammoPercent / 100) * rankMult * pillMult * battleMult;

  const armorTotal = armorSkill + gv(gear.chest?.stats, 'armor') + gv(gear.pants?.stats, 'armor');
  const dodgeTotal = dodgeSkill + gv(gear.boots?.stats, 'dodge');

  // Game membulatkan effective armor ke 2 significant digit; dodge smooth.
  const armorDR = Math.min(
    settings.dmgReductionCap,
    roundSignificant(armorTotal / (armorTotal + settings.armorDenom), 2),
  );
  const dodgeRate = Math.min(settings.dmgReductionCap, dodgeTotal / (dodgeTotal + settings.dodgeDenom));
  const healthLossPerHit = Math.max(1, settings.healthCostPerHit * (1 - armorDR));
  const expectedHealthPerHit = healthLossPerHit * (1 - dodgeRate);

  // Distribusi pukulan: crit hanya terjadi pada hit yang kena (precision).
  const hitProb = Math.min(1, precisionTotal / 100);
  const rawCritProb = Math.max(0, Math.min(1, critChanceTotal / 100));
  const critProb = settings.critOnLandedHit
    ? hitProb * rawCritProb
    : Math.min(hitProb, rawCritProb);
  const normalProb = hitProb - critProb;
  const missProb = Math.max(0, 1 - hitProb);

  const critMult = 1 + critDamage / 100;
  // eDPH = attack * (0.5 + 0.5*P + P*C*critDmg)
  const eDPHBurst = critProb * attackBurst * critMult + normalProb * attackBurst + missProb * (attackBurst / 2);

  // Sustain — bar dianggap PENUH di awal window, lalu dapat regen selama window.
  // 8h + 10%/jam -> multiplier 1 + 0.8 = 1.8 (HP dan hunger).
  const regenHours = Math.max(0, Math.min(24, settings.hoursPerDay ?? 24));
  const regenRate = settings.regenPerHourPercent / 100; // 0.10
  const fullBarMultiplier = 1 + regenHours * regenRate;
  const passiveHealthPerDay = maxHealth * fullBarMultiplier;
  const foodHealPct = gear.food?.healPercent ?? 0;
  const foodBonus = (foodHealPct / 100) * maxHealth;
  const foodRegenPerDay = gear.food ? maxHunger * fullBarMultiplier * foodBonus : 0;
  const totalHealthPerDay = passiveHealthPerDay + foodRegenPerDay;
  const hitsPerUnit = (maxHealth + (gear.food ? maxHunger * foodBonus : 0))
    / Math.max(1e-6, expectedHealthPerHit);
  const hitsPerDay = totalHealthPerDay / Math.max(1e-6, expectedHealthPerHit);

  const dPD = hitsPerDay * eDPHBurst;

  // Siklus 24 jam untuk perbandingan pill / non-pill. Kartu tetap memakai
  // `dPD` (window aktif), tapi ranking optimizer memakai `dPDCycle`.
  const fullDayMult = 1 + 24 * regenRate;
  let hitsCooldown = 0;
  let eDPHCooldown = eDPHBurst;
  let dPDCycle = hitsPerUnit * fullDayMult * eDPHBurst;
  if (settings.twoPhasePill && hasPill) {
    const activeHours = Math.min(8, 24);
    const cooldownHours = Math.max(
      0,
      Math.min(settings.pillCooldownHours ?? 15.5, 24 - activeHours),
    );
    const activeHits = hitsPerUnit * (1 + activeHours * regenRate);
    hitsCooldown = hitsPerUnit * (cooldownHours * regenRate);
    eDPHCooldown = eDPHBurst * ((settings.pillCooldownMult ?? 0.4) / pillMult);
    dPDCycle = activeHits * eDPHBurst + hitsCooldown * eDPHCooldown;
  }

  // Ekonomi per hari (matching war planner)
  const buildCost =
    (gear.weapon?.price ?? 0) +
    (gear.helmet?.price ?? 0) +
    (gear.chest?.price ?? 0) +
    (gear.pants?.price ?? 0) +
    (gear.boots?.price ?? 0) +
    (gear.gloves?.price ?? 0) +
    (gear.ammo?.price ?? 0) +
    (gear.food?.price ?? 0);

  // Ammo cost: price × ammoPerHit × hitsPerDay
  const ammoCostPerHit = gear.ammo ? (gear.ammo.price ?? 0) * settings.ammoPerHit : 0;
  const ammoCostPerDay = ammoCostPerHit * hitsPerDay;

  // Food cost: price × (bar hunger penuh + regen window)
  const foodCostPerDay = gear.food ? gear.food.price * maxHunger * fullBarMultiplier : 0;
  const foodCostPerHit = hitsPerDay > 0 ? foodCostPerDay / hitsPerDay : 0;

  // Pill cost: flat price per window
  const pillCostPerDay = hasPill ? Math.max(0, settings.pillPrice ?? DEFAULT_SETTINGS.pillPrice) : 0;
  const pillCostPerHit = hitsPerDay > 0 ? pillCostPerDay / hitsPerDay : 0;

  // Gear wear cost: weapon decay = price/100 × hits, armor decay = price/100 × hits × (1-dodge/(dodge+40))
  const armorDecayMultiplier = 1 - dodgeRate;
  const weaponDecayCost = gear.weapon ? (gear.weapon.price / 100) * hitsPerDay : 0;
  const armorDecayCost =
    ((gear.helmet ? gear.helmet.price : 0) +
     (gear.chest ? gear.chest.price : 0) +
     (gear.pants ? gear.pants.price : 0) +
     (gear.boots ? gear.boots.price : 0) +
     (gear.gloves ? gear.gloves.price : 0)) / 100 * hitsPerDay * armorDecayMultiplier;
  const wearCostPerHit = hitsPerDay > 0 ? (weaponDecayCost + armorDecayCost) / hitsPerDay : 0;

  const costPerHit = ammoCostPerHit + foodCostPerHit + pillCostPerHit + wearCostPerHit;
  const damagePerGold = costPerHit > 0 ? eDPHBurst / costPerHit : 0;
  const bountyPerHit = (settings.bountyPer1000 * eDPHBurst) / 1000;
  const netPerHit = bountyPerHit - costPerHit;
  const paybackHits = netPerHit > 0 ? buildCost / netPerHit : Infinity;

  return {
    attackBase,
    attackBurst,
    attackAvg: attackBurst,
    precision: precisionTotal,
    critChance: critChanceTotal,
    critDamage,
    armorTotal,
    dodgeTotal,
    maxHealth,
    maxHunger,
    armorDR,
    dodgeRate,
    healthLossPerHit,
    expectedHealthPerHit,
    critMult,
    normalProb,
    critProb,
    missProb,
    eDPHBurst,
    eDPH: eDPHBurst,
    eDPHCooldown,
    hitsCooldown,
    dPDCycle,
    passiveHealthPerDay,
    foodPerDay: foodRegenPerDay,
    healthFromFoodPerDay: foodRegenPerDay,
    totalHealthPerDay,
    hitsPerDay,
    dPD,
    buildCost,
    ammoCostPerHit,
    foodCostPerHit,
    wearCostPerHit,
    pillCostPerHit,
    costPerHit,
    damagePerGold,
    netPerHit,
    paybackHits,
  };
}

// ============================================================================
// Optimizer Skill
// ============================================================================

export type OptimizeObjective = 'dph' | 'dpd';

export interface OptimizeResult {
  levels: Record<CombatSkillKey, number>;
  spent: number;
  remaining: number;
}

export function optimizeSkills(opts: {
  skillLevels: Record<CombatSkillKey, number>;
  playerLevel: number;
  pointsPerLevel?: number;
  lockedNonCombatPoints?: number;
  objective: OptimizeObjective;
  gear: UnitGear;
  settings: CombatSettings;
  mode: 'respec' | 'incremental';
  exclude?: CombatSkillKey[];
}): OptimizeResult {
  const pp = opts.pointsPerLevel ?? DEFAULT_POINTS_PER_LEVEL;
  const totalPoints = Math.max(0, Math.round(opts.playerLevel * pp));
  const maxLevel = maxSkillLevelForPrestige(opts.settings.prestigeLevel);
  const exclude = new Set<CombatSkillKey>(opts.exclude ?? ['lootChance']);
  const current = { ...opts.skillLevels };
  const lockedNonCombat = opts.lockedNonCombatPoints ?? 0;

  let lockedLevels: Record<CombatSkillKey, number>;
  let budget: number;

  if (opts.mode === 'respec') {
    lockedLevels = emptySkillLevels();
    for (const k of exclude) lockedLevels[k] = clampLevel(current[k] ?? 0, maxLevel);
    budget = totalPoints - lockedNonCombat;
    for (const k of exclude) budget -= skillTotalCost(lockedLevels[k], maxLevel);
  } else {
    lockedLevels = { ...current };
    budget = totalPoints - lockedNonCombat - sumSkillCost(current, maxLevel);
  }
  budget = Math.max(0, budget);

  // War Planner approach: exact search with damage/sustain budget split
  // Damage skills: attack, precision, criticalChance, criticalDamages
  // Sustain skills: armor, dodge, health, hunger
  const damageKeys: CombatSkillKey[] = ['attack', 'precision', 'criticalChance', 'criticalDamages'];
  const sustainKeys: CombatSkillKey[] = ['armor', 'dodge', 'health', 'hunger'];

  // Check which skills are available at player level
  const availDamage = damageKeys.filter(k => opts.playerLevel >= SKILL_MAP[k].unlockAtLevel && !exclude.has(k));
  const availSustain = sustainKeys.filter(k => opts.playerLevel >= SKILL_MAP[k].unlockAtLevel && !exclude.has(k));

  // Precompute costs for all levels 0..maxLevel (naik dengan prestige)
  const costCache: number[] = [];
  for (let i = 0; i <= maxLevel; i++) costCache[i] = skillTotalCost(i);

  // Generate all possible skill level combinations within budget for a group
  type Pattern = { cost: number; levels: number[]; keys: CombatSkillKey[] };
  function genPatterns(keys: CombatSkillKey[], budgetLimit: number): Pattern[] {
    if (keys.length === 0) return [{ cost: 0, levels: [], keys: [] }];
    const results: Pattern[] = [];
    const helper = (idx: number, usedBudget: number, currentLevels: number[]) => {
      if (idx === keys.length) {
        results.push({ cost: usedBudget, levels: [...currentLevels], keys: [...keys] });
        return;
      }
      const key = keys[idx];
      const lockedLv = lockedLevels[key] ?? 0;
      for (let lv = lockedLv; lv <= maxLevel; lv++) {
        const added = costCache[lv] - costCache[lockedLv];
        if (usedBudget + added > budgetLimit) break;
        currentLevels.push(lv);
        helper(idx + 1, usedBudget + added, currentLevels);
        currentLevels.pop();
      }
    };
    helper(0, 0, []);
    return results;
  }

  // Generate all patterns within full budget
  const damagePatterns = genPatterns(availDamage, budget);
  const sustainPatterns = genPatterns(availSustain, budget);

  // Evaluate a combined skill set
  const evalSkills = (dmgPattern: Pattern, susPattern: Pattern): number => {
    const allLevels = { ...lockedLevels };
    for (let i = 0; i < dmgPattern.keys.length; i++) allLevels[dmgPattern.keys[i]] = dmgPattern.levels[i];
    for (let i = 0; i < susPattern.keys.length; i++) allLevels[susPattern.keys[i]] = susPattern.levels[i];
    const stats = computeCombatStats(allLevels, opts.gear, opts.settings);
    return opts.objective === 'dph' ? stats.eDPHBurst : stats.dPD;
  };

  // Find best combination
  let bestLevels = { ...lockedLevels };
  let bestValue = -Infinity;

  for (const dp of damagePatterns) {
    const remainBudget = budget - dp.cost;
    for (const sp of sustainPatterns) {
      if (sp.cost > remainBudget) continue;
      const val = evalSkills(dp, sp);
      if (val > bestValue) {
        bestValue = val;
        bestLevels = { ...lockedLevels };
        for (let i = 0; i < dp.keys.length; i++) bestLevels[dp.keys[i]] = dp.levels[i];
        for (let i = 0; i < sp.keys.length; i++) bestLevels[sp.keys[i]] = sp.levels[i];
      }
    }
  }

  return {
    levels: bestLevels,
    spent: sumSkillCost(bestLevels, maxLevel),
    remaining: budget - sumSkillCost(bestLevels, maxLevel) + sumSkillCost(lockedLevels, maxLevel),
  };
}

// ============================================================================
// Generator Build
// ============================================================================

export type BuildObjective = 'dph' | 'dpd' | 'roi';

export interface BuildCandidate {
  gear: UnitGear;
  stats: CombatStats;
  cost: number;
}

export function generateBuilds(opts: {
  skillLevels: Record<CombatSkillKey, number>;
  gearOptions: Record<GearSlot, GearPiece[]>;
  objective: BuildObjective;
  settings: CombatSettings;
  budget: number;
  /** @deprecated Dipakai caller lama. Filter rarity sekarang lewat rarityLocks/gearOptions. */
  maxRarity?: string;
  /** Lock rarity per slot. Slot tanpa lock boleh memakai rarity apa pun. */
  rarityLocks?: Partial<Record<GearSlot, string>>;
  topKPerSlot?: number;
  maxResults?: number;
  requireWeapon?: boolean;
  /** Custom scorer, dipakai optimizer v2 untuk goal ekonomi. Signature lama tetap didukung. */
  score?: (stats: CombatStats, gear: UnitGear) => number;
  /** Biaya operasional per 1k damage. Kalau ada, `budget` membatasi ini, bukan harga beli. */
  costPer1k?: (stats: CombatStats, gear: UnitGear) => number;
}): BuildCandidate[] {
  const K = opts.topKPerSlot ?? 3;
  const maxResults = opts.maxResults ?? 12;
  const requireWeapon = opts.requireWeapon ?? true;
  const skillLevels = opts.skillLevels;
  const gearOptions = opts.gearOptions;

  const metric = (stats: CombatStats, gear: UnitGear = {}): number => {
    if (opts.score) return opts.score(stats, gear);
    switch (opts.objective) {
      case 'dph':
        return stats.eDPHBurst;
      case 'dpd':
        return stats.dPD;
      case 'roi':
        return stats.damagePerGold;
      default:
        return stats.eDPHBurst;
    }
  };

  const slots: GearSlot[] = ['weapon', 'helmet', 'chest', 'pants', 'boots', 'gloves', 'ammo', 'food'];

  const rarityLocks = opts.rarityLocks ?? {};

  // Build referensi: semua slot terisi supaya firearm tidak dinilai tanpa ammo.
  // Tanpa ini, senjata bagus terbuang dari top-K karena kena penalty unloaded.
  const reference: UnitGear = {};
  const pickMax = (slot: GearSlot, key: keyof GearPiece['stats']): GearPiece | undefined =>
    (gearOptions[slot] ?? []).reduce<GearPiece | undefined>(
      (best, p) => (!best || (p.stats[key] ?? 0) > (best.stats[key] ?? 0) ? p : best),
      undefined,
    );
  reference.weapon = pickMax('weapon', 'attack');
  reference.ammo = pickMax('ammo', 'percentAttack');
  reference.food = pickMax('food', 'healthRegenPercent');
  reference.helmet = pickMax('helmet', 'criticalDamages');
  reference.chest = pickMax('chest', 'armor');
  reference.pants = pickMax('pants', 'armor');
  reference.boots = pickMax('boots', 'dodge');
  reference.gloves = pickMax('gloves', 'precision');

  // Ranking tiap slot dalam konteks build lengkap. Semua rarity boleh masuk;
  // rarity yang di-lock user jadi filter.
  const slotCandidates: { slot: GearSlot; options: GearPiece[] }[] = [];
  for (const slot of slots) {
    const options = (gearOptions[slot] ?? []).filter(
      (p) => !rarityLocks[slot] || p.rarity === rarityLocks[slot],
    );
    const scored = options
      .map((piece) => {
        const full = { ...reference, [slot]: piece } as UnitGear;
        return { piece, score: metric(computeCombatStats(skillLevels, full, opts.settings), full) };
      })
      .sort((a, b) => b.score - a.score);

    // Konsumable tetap semua; gear diambil top-K dari konteks build lengkap.
    const keep = slot === 'ammo' || slot === 'food' ? options : scored.slice(0, K).map((s) => s.piece);
    slotCandidates.push({ slot, options: keep });
  }

  const results: BuildCandidate[] = [];
  const gear: UnitGear = {};

  const recurse = (idx: number, costSoFar: number) => {
    if (idx === slotCandidates.length) {
      const stats = computeCombatStats(skillLevels, gear, opts.settings);
      if (opts.costPer1k && opts.budget > 0 && opts.costPer1k(stats, gear) > opts.budget) return;
      results.push({ gear: { ...gear }, stats, cost: stats.buildCost });
      return;
    }
    const { slot, options } = slotCandidates[idx];

    // Knife = melee weapon, tidak butuh ammo → skip slot ammo
    if (slot === 'ammo' && gear.weapon?.code === 'knife') {
      recurse(idx + 1, costSoFar);
      return;
    }

    // Setiap slot WAJIB diisi (tidak ada opsi "tanpa gear")
    for (const piece of options) {
      const c = costSoFar + piece.price;
      // Tanpa costPer1k, budget lama = harga beli. Dengan costPer1k, budget = biaya operasional.
      if (!opts.costPer1k && opts.budget > 0 && c > opts.budget) continue;
      gear[slot] = piece;
      recurse(idx + 1, c);
    }
    delete gear[slot];
  };

  recurse(0, 0);
  results.sort((a, b) => metric(b.stats, b.gear) - metric(a.stats, a.gear));
  return results.slice(0, maxResults);
}

// ============================================================================

export function fmtNum(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (abs >= 1e4) return `${(n / 1e3).toFixed(1)}k`;
  return n.toLocaleString('id-ID', { maximumFractionDigits: 1 });
}

// ============================================================================
// Combat Simulation
// ============================================================================

export interface SimSettings {
  numHits: number;
  bountyPer1000: number;
  case1Price: number;
  case2Price: number;
  scrapPrice: number;
  steelPrice: number;
  scrapConsumedPrice: number;
}

export const DEFAULT_SIM_SETTINGS: SimSettings = {
  numHits: 100,
  bountyPer1000: 0,
  // Harga diisi dari live market (getItemPrices) oleh caller. 0 = belum tersedia.
  case1Price: 0,
  case2Price: 0,
  scrapPrice: 0,
  steelPrice: 0,
  scrapConsumedPrice: 0,
};

export interface SimHit {
  outcome: 'normal' | 'crit' | 'miss' | 'dodge';
  damage: number;
  crit: boolean;
}

export interface SimResult {
  hits: SimHit[];
  totalHits: number;
  totalDamage: number;
  expectedDamage: number;
  normalHits: number;
  critHits: number;
  missHits: number;
  dodgeHits: number;
  critPct: number;
  missPct: number;
  dodgePct: number;
  avgDamage: number;
  burstDamage: number;
  costs: {
    weapon: number;
    armor: number;
    ammo: number;
    food: number;
    booster: number;
    total: number;
  };
  resources: {
    steelConsumed: number;
    scrapConsumed: number;
  };
  revenue: {
    bounty: number;
    case1Drops: number;
    case1Revenue: number;
    case2Drops: number;
    case2Revenue: number;
    scrapDrops: number;
    scrapRevenue: number;
    total: number;
  };
  costPer1kDmg: number;
  netProfit: number;
  roi: number;
}

export function simulateCombat(
  stats: CombatStats,
  gear: UnitGear,
  simSettings: SimSettings,
  combatSettings: CombatSettings,
  lootChanceLevel: number,
): SimResult {
  const N = Math.max(1, simSettings.numHits);
  const hits: SimHit[] = [];
  let totalDamage = 0;
  let normalHits = 0;
  let critHits = 0;
  let missHits = 0;
  let dodgeHits = 0;

  const hitProb = Math.min(1, stats.precision / 100);
  // Crit diroll dari semua attempt, independen dari miss. Miss yang bersamaan
  // dengan crit menang (critical tersembunyi) — sesuai patch note game.
  const critProb = stats.critChance / 100;
  const dodgeProb = stats.dodgeRate;

  const critMult = 1 + stats.critDamage / 100;

  for (let i = 0; i < N; i++) {
    // Dodge hanya statistik HP/wear; tidak membatalkan damage atau loot.
    const dodged = Math.random() < dodgeProb;
    const missed = Math.random() >= hitProb;
    const crit = Math.random() < critProb;
    const jitter = 0.9 + Math.random() * 0.2;

    let dmg: number;
    let outcome: SimHit['outcome'];
    if (missed) {
      dmg = stats.attackBurst * 0.5;
      outcome = 'miss';
    } else if (crit) {
      dmg = stats.attackBurst * critMult;
      outcome = 'crit';
    } else {
      dmg = stats.attackBurst;
      outcome = 'normal';
    }
    dmg = Math.round(dmg * jitter);

    hits.push({ outcome, damage: dmg, crit: outcome === 'crit' });
    totalDamage += dmg;
    if (dodged) dodgeHits++;
    if (outcome === 'miss') missHits++;
    else if (outcome === 'crit') critHits++;
    else normalHits++;
  }

  // Miss tetap damage setengah, tapi tidak loot (patch v0.24.1).
  const successfulHits = normalHits + critHits;

  // Costs — matching war planner model
  // Gear decay: weapon = price/100 × hits, armor = price/100 × hits × (1-dodge/(dodge+40))
  const armorDecayMult = 1 - stats.dodgeRate;
  const weaponCostPerHit = gear.weapon ? gear.weapon.price / 100 : 0;
  const armorCostPerHit =
    ((gear.helmet ? gear.helmet.price : 0) +
     (gear.chest ? gear.chest.price : 0) +
     (gear.pants ? gear.pants.price : 0) +
     (gear.boots ? gear.boots.price : 0) +
     (gear.gloves ? gear.gloves.price : 0)) / 100 * armorDecayMult;
  const ammoCostPerHit = gear.ammo ? gear.ammo.price * combatSettings.ammoPerHit : 0;

  // Food cost: bar hunger penuh + regen window.
  const hasPill = combatSettings.pillEnabled;
  const regenHours = Math.max(0, Math.min(24, combatSettings.hoursPerDay ?? 24));
  const fullBarMultiplier = 1 + regenHours * (combatSettings.regenPerHourPercent / 100);
  const foodCostPerDay = gear.food ? gear.food.price * stats.maxHunger * fullBarMultiplier : 0;
  const foodCostPerHit = stats.hitsPerDay > 0 ? foodCostPerDay / stats.hitsPerDay : 0;

  // Pill cost: flat price per window
  const pillCostPerDay = hasPill ? Math.max(0, combatSettings.pillPrice ?? DEFAULT_SETTINGS.pillPrice) : 0;
  const pillCostPerHit = stats.hitsPerDay > 0 ? pillCostPerDay / stats.hitsPerDay : 0;

  const weaponTotal = weaponCostPerHit * N;
  const armorTotal = armorCostPerHit * N;
  const ammoTotal = ammoCostPerHit * N;
  const foodTotal = foodCostPerHit * N;
  const boosterTotal = pillCostPerHit * N;
  const totalCosts = weaponTotal + armorTotal + ammoTotal + foodTotal + boosterTotal;

  // Loot chance: 5% di level 0, +2%/level + bonus strategis.
  // Tidak ada cap total: loot bisa >100% dan memberi multiple case.
  // Miss tidak loot (patch v0.24.1). Dodge tidak mengurangi loot.
  const lootBonusPercent =
    (combatSettings.strategicBonus?.lootChance ?? 0);
  const lootRate = Math.min(
    LOOT_CHANCE_CAP,
    0.05 + 0.02 * lootChanceLevel + lootBonusPercent / 100,
  );
  const successfulHitsForLoot = successfulHits;
  const case1Drops = lootRate * successfulHitsForLoot;
  const case2Drops = case1Drops * CASE2_DROP_RATE;
  // Scrap berasal dari durability gear yang terpakai, bukan dari loot rate.
  const qWeaponSim = Math.max(0.01, Math.round(N) / 100);
  const qArmorSim = Math.max(0.01, Math.round(N * armorDecayMult) / 100);
  const armorScrapSim =
    scrapForPiece(gear.helmet) + scrapForPiece(gear.chest) + scrapForPiece(gear.pants) +
    scrapForPiece(gear.boots) + scrapForPiece(gear.gloves);
  const scrapDrops =
    (scrapForPiece(gear.weapon) / 3) * qWeaponSim + (armorScrapSim / 3) * qArmorSim;

  const case1Revenue = case1Drops * simSettings.case1Price;
  const case2Revenue = case2Drops * simSettings.case2Price;
  const scrapRevenue = scrapDrops * simSettings.scrapPrice;

  // Bounty revenue
  const bountyRevenue = (simSettings.bountyPer1000 * totalDamage) / 1000;

  const totalRevenue = bountyRevenue + case1Revenue + case2Revenue + scrapRevenue;

  // Resources consumed (estimated based on gear)
  const steelConsumed = Math.round(N * (gear.weapon ? 0.18 : 0));
  const scrapConsumed = Math.round(N * (
    (gear.helmet ? 0.1 : 0) + (gear.chest ? 0.12 : 0) + (gear.pants ? 0.08 : 0) +
    (gear.boots ? 0.06 : 0) + (gear.gloves ? 0.05 : 0)
  ));

  const costPer1kDmg = totalDamage > 0 ? (totalCosts / totalDamage) * 1000 : 0;
  const netProfit = totalRevenue - totalCosts;
  const roi = totalCosts > 0 ? (netProfit / totalCosts) * 100 : 0;

  return {
    hits,
    totalHits: N,
    totalDamage,
    expectedDamage: Math.round(stats.eDPHBurst * N),
    normalHits,
    critHits,
    missHits,
    dodgeHits,
    critPct: N > 0 ? (critHits / N) * 100 : 0,
    missPct: N > 0 ? (missHits / N) * 100 : 0,
    dodgePct: N > 0 ? (dodgeHits / N) * 100 : 0,
    avgDamage: N > 0 ? Math.round(totalDamage / N) : 0,
    burstDamage: Math.round(stats.attackBurst),
    costs: {
      weapon: Math.round(weaponTotal * 1000) / 1000,
      armor: Math.round(armorTotal * 1000) / 1000,
      ammo: Math.round(ammoTotal * 1000) / 1000,
      food: Math.round(foodTotal * 1000) / 1000,
      booster: Math.round(boosterTotal * 1000) / 1000,
      total: Math.round(totalCosts * 1000) / 1000,
    },
    resources: { steelConsumed, scrapConsumed },
    revenue: {
      bounty: Math.round(bountyRevenue * 1000) / 1000,
      case1Drops,
      case1Revenue: Math.round(case1Revenue * 1000) / 1000,
      case2Drops,
      case2Revenue: Math.round(case2Revenue * 1000) / 1000,
      scrapDrops,
      scrapRevenue: Math.round(scrapRevenue * 1000) / 1000,
      total: Math.round(totalRevenue * 1000) / 1000,
    },
    costPer1kDmg: Math.round(costPer1kDmg * 1000) / 1000,
    netProfit: Math.round(netProfit * 1000) / 1000,
    roi: Math.round(roi * 10) / 10,
  };
}

// ============================================================================
// Ekonomi deterministik (expected value) — dipakai embed Discord & gear search.
// ============================================================================

/** Scrap per durability penuh: 6 × 3^(tier-1). */
export const SCRAP_BY_RARITY: Record<string, number> = {
  common: 6,
  uncommon: 18,
  rare: 54,
  epic: 162,
  legendary: 486,
  mythic: 1458,
};

function scrapForPiece(piece?: GearPiece): number {
  if (!piece) return 0;
  return SCRAP_BY_RARITY[piece.rarity] ?? 6;
}

export interface CombatEconomy {
  hours: number;
  hits: number;
  landedHits: number;
  damage: number;
  dph: number;
  gearCost: number;
  wearCost: number;
  ammoCost: number;
  foodCost: number;
  pillCost: number;
  totalCost: number;
  foodUnits: number;
  lootRate: number;
  scrapUnits: number;
  scrapPrice: number;
  scrapRevenue: number;
  case1Drops: number;
  case1Price: number;
  case2Drops: number;
  case2Price: number;
  caseRevenue: number;
  bountyRevenue: number;
  fixedIncome: number;
  totalRevenue: number;
  net: number;
  roi: number;
}

export function computeCombatEconomy(
  stats: CombatStats,
  gear: UnitGear,
  simSettings: SimSettings,
  combatSettings: CombatSettings,
  lootChanceLevel: number,
  fixedIncome = 0,
): CombatEconomy {
  const hours = Math.max(0, Math.min(24, combatSettings.hoursPerDay ?? 24));
  const hits = Math.max(0, stats.hitsPerDay);
  // Loot dihitung dari hit yang mendarat (non-miss). Dodge hanya menghemat
  // HP dan durability armor; tidak mengurangi damage maupun loot.
  const landedHits = hits * Math.min(1, stats.precision / 100);
  // Satu sumber angka damage: kartu, peringkat, dan net/1k memakai angka yang
  // sama persis. `hits` tetap dipakai untuk biaya.
  const dph = stats.eDPHBurst;
  const damage = stats.dPD;

  const armorMultiplier = 1 - stats.dodgeRate;
  const weaponCost = gear.weapon ? (gear.weapon.price / 100) * hits : 0;
  const armorPrice =
    (gear.helmet?.price ?? 0) +
    (gear.chest?.price ?? 0) +
    (gear.pants?.price ?? 0) +
    (gear.boots?.price ?? 0) +
    (gear.gloves?.price ?? 0);
  const armorCost = (armorPrice / 100) * hits * armorMultiplier;
  const ammoCost = gear.ammo ? gear.ammo.price * combatSettings.ammoPerHit * hits : 0;

  const regenHours = Math.max(0, Math.min(24, combatSettings.hoursPerDay ?? 24));
  const fullBarMultiplier = 1 + regenHours * (combatSettings.regenPerHourPercent / 100);
  const foodUnits = gear.food ? stats.maxHunger * fullBarMultiplier : 0;
  const foodCost = gear.food ? gear.food.price * foodUnits : 0;
  const pillCost = combatSettings.pillEnabled ? Math.max(0, combatSettings.pillPrice ?? DEFAULT_SETTINGS.pillPrice) : 0;
  const totalCost = weaponCost + armorCost + ammoCost + foodCost + pillCost;

  const qWeapon = Math.max(0.01, Math.round(hits) / 100);
  const qArmor = Math.max(0.01, Math.round(hits * armorMultiplier) / 100);
  const armorScrap =
    scrapForPiece(gear.helmet) + scrapForPiece(gear.chest) + scrapForPiece(gear.pants) +
    scrapForPiece(gear.boots) + scrapForPiece(gear.gloves);
  const scrapUnits =
    (scrapForPiece(gear.weapon) / 3) * qWeapon + (armorScrap / 3) * qArmor;
  const scrapRevenue = scrapUnits * simSettings.scrapPrice;

  const lootRate = Math.min(
    LOOT_CHANCE_CAP,
    0.05 + 0.02 * lootChanceLevel + (combatSettings.strategicBonus?.lootChance ?? 0) / 100,
  );
  const case1Drops = landedHits * lootRate;
  const case2Drops = case1Drops * CASE2_DROP_RATE;
  const caseRevenue =
    case1Drops * simSettings.case1Price + case2Drops * simSettings.case2Price;
  const bountyRevenue = (simSettings.bountyPer1000 * damage) / 1000;
  const totalRevenue = scrapRevenue + caseRevenue + bountyRevenue + fixedIncome;
  const net = totalRevenue - totalCost;

  return {
    hours,
    hits,
    landedHits,
    damage,
    dph,
    gearCost: stats.buildCost,
    wearCost: weaponCost + armorCost,
    ammoCost,
    foodCost,
    pillCost,
    totalCost,
    foodUnits,
    lootRate,
    scrapUnits,
    scrapPrice: simSettings.scrapPrice,
    scrapRevenue,
    case1Drops,
    case1Price: simSettings.case1Price,
    case2Drops,
    case2Price: simSettings.case2Price,
    caseRevenue,
    bountyRevenue,
    fixedIncome,
    totalRevenue,
    net,
    roi: totalCost > 0 ? (net / totalCost) * 100 : 0,
  };
}
