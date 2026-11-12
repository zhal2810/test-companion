// Tipe profil user. Data TIDAK lagi dibaca dari CSV lokal —
// sumber tunggal: API resmi (profil) dan tabel BIGDATA `user_profiles` (pencarian).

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

export interface UserSearchResult {
  userId: string;
  username: string;
  avatarUrl: string;
  countryId: string;
  level: number;
  prestigeLevel: number;
}
