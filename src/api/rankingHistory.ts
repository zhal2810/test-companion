import { fetchWareraBatchGet, fetchWareraPost } from './apiClient';

// functions/api/players/[procedure].ts -> rankingSnapshot.getHistory
// Daily snapshots oldest first. Tidak ada snapshot untuk hari ini.
export interface RankingHistoryDay {
  day: string;
  rank: number;
  value: number;
  count: number;
}

export type RankingHistoryRange = '7d' | '30d' | '90d' | '1y';

export interface RankingHistoryInput {
  /** User, country, atau MU id. */
  entityId: string;
  /** Mis. userWealth, countryWealth, muWealth. */
  rankingType: string;
  range: RankingHistoryRange;
}

function toFiniteNumber(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function normalizeRankingHistory(rows: unknown): RankingHistoryDay[] {
  if (!Array.isArray(rows)) return [];
  const days: RankingHistoryDay[] = [];
  for (const row of rows) {
    const day = typeof row?.day === 'string' ? row.day : '';
    const rank = toFiniteNumber(row?.rank);
    const value = toFiniteNumber(row?.value);
    const count = toFiniteNumber(row?.count);
    if (!day || rank === null || value === null || count === null) continue;
    days.push({ day, rank, value, count });
  }
  return days.sort((a, b) => a.day.localeCompare(b.day));
}

export async function getRankingHistory(input: RankingHistoryInput): Promise<RankingHistoryDay[]> {
  const entityId = String(input?.entityId || '').trim();
  if (!entityId) return [];

  const res = await fetchWareraPost('rankingSnapshot.getHistory', {
    entityId,
    rankingType: String(input.rankingType || ''),
    range: input.range,
  });
  if (!res.success) return [];
  return normalizeRankingHistory(res.data);
}

// Satu request batch untuk banyak rankingType. Procedure yang gagal (mis.
// userGemsPurchased -> 403) jadi array kosong, tidak menggagal yang lain.
export async function getRankingHistoryBatch(input: {
  entityId: string;
  rankingTypes: string[];
  range: RankingHistoryRange;
}): Promise<Record<string, RankingHistoryDay[]>> {
  const entityId = String(input?.entityId || '').trim();
  const types = [...new Set((input?.rankingTypes || []).map((t) => String(t)).filter(Boolean))];
  if (!entityId || types.length === 0) return {};

  const res = await fetchWareraBatchGet(types.map((rankingType) => ({
    procedure: 'rankingSnapshot.getHistory',
    input: { entityId, rankingType, range: input.range },
  })));
  if (!res.success) return {};

  const out: Record<string, RankingHistoryDay[]> = {};
  types.forEach((type, index) => {
    out[type] = normalizeRankingHistory(res.results?.[index]);
  });
  return out;
}
