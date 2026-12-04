import type {
  CompanySlot, CostFactors, EconomicSkillPlan, IncomeAssumptions,
  OptimizeScope, SkillPins, SkillPlan,
} from '../../../data/optimizerV2';
import type { UnitGear } from '../../../data/combatConfig';

const SAVED_KEY = 'warera_optimizer_v2_saved';
const RECENT_KEY = 'warera_optimizer_v2_recent';
const COOLDOWN_KEY = 'warera_optimizer_v2_import_cooldown';
const CAMPAIGN_KEY = 'warera_optimizer_v2_campaign_days';

export interface SavedBuildContext {
  level: number;
  prestige: number;
  militaryRankPct: number;
  battleBonusPct: number;
  engineLevel: number;
  plan: SkillPlan;
  economicPlan?: EconomicSkillPlan | null;
  assumptions: IncomeAssumptions;
  companies: CompanySlot[];
  pointsPerLevel: number;
  totalSkillPoints?: number | null;
  lockedNonCombatPoints: number;
  goal: string;
  windowHours?: number | null;
  pins?: SkillPins;
  costFactors?: CostFactors;
  targetDamage?: number | null;
  targetCases?: number | null;
  mode?: OptimizeScope;
}

export interface SavedBuild {
  id: string;
  title: string;
  savedAt: number;
  pill: boolean;
  gear: UnitGear;
  context: SavedBuildContext;
}

function read<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // localStorage bisa mati di mode private — abaikan.
  }
}

export function loadSavedBuilds(): SavedBuild[] {
  const rows = read<SavedBuild[]>(SAVED_KEY, []);
  return Array.isArray(rows) ? rows.slice(0, 20) : [];
}

export function persistSavedBuilds(rows: SavedBuild[]): void {
  write(SAVED_KEY, rows.slice(0, 20));
}

export interface RecentUser {
  username: string;
  userId: string;
}

export function loadRecentUsers(): RecentUser[] {
  const rows = read<RecentUser[]>(RECENT_KEY, []);
  return Array.isArray(rows) ? rows.slice(0, 3) : [];
}

export function rememberUser(username: string, userId: string): RecentUser[] {
  const clean = username.trim();
  if (!clean || !userId) return loadRecentUsers();
  const next = [
    { username: clean, userId },
    ...loadRecentUsers().filter((u) => u.userId !== userId && u.username.toLowerCase() !== clean.toLowerCase()),
  ].slice(0, 3);
  write(RECENT_KEY, next);
  return next;
}

export function getImportCooldown(): number {
  const until = read<number>(COOLDOWN_KEY, 0);
  return Number.isFinite(until) && until > Date.now() ? until : 0;
}

export function setImportCooldown(seconds: number): number {
  const until = seconds > 0 ? Date.now() + seconds * 1000 : 0;
  write(COOLDOWN_KEY, until);
  return until;
}

export function loadCampaignDays(): number {
  const value = read<number>(CAMPAIGN_KEY, 7);
  return Number.isFinite(value) ? Math.min(365, Math.max(1, Math.round(value))) : 7;
}

export function saveCampaignDays(days: number): void {
  write(CAMPAIGN_KEY, Math.min(365, Math.max(1, Math.round(days))));
}

export function newSavedBuild(
  title: string,
  gear: UnitGear,
  context: SavedBuildContext,
  pill: boolean,
): SavedBuild {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    title: title.slice(0, 60),
    savedAt: Date.now(),
    pill,
    gear: { ...gear },
    context,
  };
}
