import { GameItem } from '../types';
import { getGameItems } from './gameConfigStore';
import { GAME_CONFIG_RULES } from './gameConfigRulesSnapshot';

// Data item otoritatif dari gameConfig.getGameConfig (API WarEra).
// Di-bundle lewat snapshot di gameConfigSnapshot.ts dan bisa di-refresh
// runtime lewat refreshGameConfig(token) (apiClient) / applyGameConfigItems().
//
// Proxy dipakai supaya setiap akses (termasuk Object.keys/Object.values)
// selalu membaca store terkini — komponen lama yang import GAME_ITEMS
// langsung otomatis melihat data real tanpa refactor.
export const GAME_ITEMS: Record<string, GameItem> = new Proxy({} as Record<string, GameItem>, {
  get: (_target, prop) => {
    if (typeof prop === 'string') {
      return getGameItems()[prop];
    }
    return undefined;
  },
  ownKeys: () => Reflect.ownKeys(getGameItems()),
  getOwnPropertyDescriptor: (_target, prop) => Reflect.getOwnPropertyDescriptor(getGameItems(), prop),
  has: (_target, prop) => prop in getGameItems(),
});

interface LevelEntry {
  value: number;
  stats?: Record<string, number>;
}

function orderLevels<T extends LevelEntry>(levels: Record<string, T>): T[] {
  return Object.keys(levels)
    .map(Number)
    .sort((a, b) => a - b)
    .map((level) => levels[String(level)]);
}

function levelValues(levels: Record<string, LevelEntry>): number[] {
  return orderLevels(levels).map((entry) => entry.value);
}

function levelStats(levels: Record<string, LevelEntry>, stat: string): number[] {
  return orderLevels(levels).map((entry) => entry.stats?.[stat] ?? 0);
}

const PRODUCTION_SKILL_LEVELS = orderLevels(
  GAME_CONFIG_RULES.skills.production.levels as unknown as Record<string, LevelEntry>
);

// Skill production values (Level 0 to 10) — sumber resmi gameConfig.skills.production.
export const PRODUCTION_SKILL_VALUES = levelValues(
  GAME_CONFIG_RULES.skills.production.levels as unknown as Record<string, LevelEntry>
);

// Automated engine daily production points (Level 1 to 7).
export const AUTOMATED_ENGINE_DAILY_PROD = levelStats(
  GAME_CONFIG_RULES.upgradesConfig.automatedEngine.levels as unknown as Record<string, LevelEntry>,
  'dailyProd'
);

// Storage capacities (Level 1 to 7).
export const STORAGE_CAPACITIES = levelStats(
  GAME_CONFIG_RULES.upgradesConfig.storage.levels as unknown as Record<string, LevelEntry>,
  'maxProduction'
);

// Biaya & durasi skill per level (0..10) untuk simulasi biaya upgrade.
export const PRODUCTION_SKILL_COSTS = PRODUCTION_SKILL_LEVELS.map(
  (entry) => (entry as unknown as { totalCost?: number }).totalCost ?? 0
);

// Aturan ekonomi resmi (gameConfig.company).
export const COMPANY_CONFIG = GAME_CONFIG_RULES.company;

// Aturan upgrade resmi (gameConfig.upgrade).
export const UPGRADE_CONFIG = GAME_CONFIG_RULES.upgrade;

// Level semua bangunan/upgrade perusahaan (gameConfig.upgradesConfig).
export const COMPANY_UPGRADES = GAME_CONFIG_RULES.upgradesConfig;

// Konfigurasi skill lengkap (gameConfig.skills).
export const SKILLS_CONFIG = GAME_CONFIG_RULES.skills;

