import userProfileCsv from '../data/user_profile_pilihan.csv?raw';

export interface UserProfileRow {
  userId: string;
  username: string;
  countryId: string;
  level: number;
  prestigeLevel: number;
  militaryRank: number;
  damagesCount: number;
  avatarUrl: string;
  isActive: boolean;
  isPremium: boolean;
  premiumMonthsCount: number;
  lastConnectionAt: string;
  lastWorkAt: string;
  createdAt: string;
  rankDamageValue: number;
  rankDamageGlobal: number;
  rankDamageTier: string;
  rankWeeklyDamage: number;
  rankWeeklyGlobal: number;
  rankWealthValue: number;
  rankWealthGlobal: number;
  rankLevelGlobal: number;
  congressMemberOf: string;
  mu: string;
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        quoted = !quoted;
      }
    } else if (ch === ',' && !quoted) {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function parseProfiles(csv: string): UserProfileRow[] {
  const lines = csv.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length < 2) return [];
  const headers = splitCsvLine(lines[0]).map((h) => h.trim().replace(/^\uFEFF/, ''));
  const indexOf = (key: string) => headers.indexOf(key);

  const idx = {
    userId: indexOf('userId'),
    username: indexOf('username'),
    countryId: indexOf('countryId'),
    level: indexOf('level'),
    prestigeLevel: indexOf('prestigeLevel'),
    militaryRank: indexOf('militaryRank'),
    damagesCount: indexOf('damagesCount'),
    avatarUrl: indexOf('avatarUrl'),
    isActive: indexOf('isActive'),
    isPremium: indexOf('isPremium'),
    premiumMonthsCount: indexOf('premiumMonthsCount'),
    lastConnectionAt: indexOf('lastConnectionAt'),
    lastWorkAt: indexOf('lastWorkAt'),
    createdAt: indexOf('createdAt'),
    rankDamageValue: indexOf('rank_damage_value'),
    rankDamageGlobal: indexOf('rank_damage_global'),
    rankDamageTier: indexOf('rank_damage_tier'),
    rankWeeklyDamage: indexOf('rank_weekly_damage'),
    rankWeeklyGlobal: indexOf('rank_weekly_global'),
    rankWealthValue: indexOf('rank_wealth_value'),
    rankWealthGlobal: indexOf('rank_wealth_global'),
    rankLevelGlobal: indexOf('rank_level_global'),
    congressMemberOf: indexOf('congressMemberOf'),
    mu: indexOf('mu'),
  };

  return lines.slice(1).map((line) => {
    const cols = splitCsvLine(line);
    const cell = (i: number) => (i >= 0 ? (cols[i] || '').trim() : '');
    const num = (i: number) => {
      const raw = cell(i);
      if (!raw || raw === '-') return 0;
      const n = Number(raw);
      return Number.isFinite(n) ? n : 0;
    };
    const bool = (i: number) => cell(i).toLowerCase() === 'true';
    return {
      userId: cell(idx.userId),
      username: cell(idx.username),
      countryId: cell(idx.countryId),
      level: num(idx.level),
      prestigeLevel: num(idx.prestigeLevel),
      militaryRank: num(idx.militaryRank),
      damagesCount: num(idx.damagesCount),
      avatarUrl: cell(idx.avatarUrl),
      isActive: bool(idx.isActive),
      isPremium: bool(idx.isPremium),
      premiumMonthsCount: num(idx.premiumMonthsCount),
      lastConnectionAt: cell(idx.lastConnectionAt),
      lastWorkAt: cell(idx.lastWorkAt),
      createdAt: cell(idx.createdAt),
      rankDamageValue: num(idx.rankDamageValue),
      rankDamageGlobal: num(idx.rankDamageGlobal),
      rankDamageTier: cell(idx.rankDamageTier),
      rankWeeklyDamage: num(idx.rankWeeklyDamage),
      rankWeeklyGlobal: num(idx.rankWeeklyGlobal),
      rankWealthValue: num(idx.rankWealthValue),
      rankWealthGlobal: num(idx.rankWealthGlobal),
      rankLevelGlobal: num(idx.rankLevelGlobal),
      congressMemberOf: cell(idx.congressMemberOf),
      mu: cell(idx.mu),
    };
  }).filter((row) => row.userId || row.username);
}

export const USER_PROFILES: UserProfileRow[] = parseProfiles(userProfileCsv);

// Lookup O(1) untuk profil akun yang sedang terhubung.
const PROFILE_BY_ID = new Map<string, UserProfileRow>(
  USER_PROFILES.map((row) => [row.userId, row]),
);

export function getUserProfile(userId: string | null | undefined): UserProfileRow | null {
  if (!userId) return null;
  return PROFILE_BY_ID.get(userId) || null;
}

export function searchUserProfiles(query: string, limit = 8): UserProfileRow[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const out: UserProfileRow[] = [];
  for (const row of USER_PROFILES) {
    if (row.userId.toLowerCase().startsWith(q) || row.username.toLowerCase().includes(q)) {
      out.push(row);
      if (out.length >= limit) break;
    }
  }
  return out;
}
