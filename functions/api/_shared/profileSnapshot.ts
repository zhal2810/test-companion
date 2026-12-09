// functions/api/_shared/profileSnapshot.ts
// Simpan snapshot harian profil (damage/wealth/weekly/rank) ke PostgreSQL lokal
// lewat PostgREST lalu hitung delta terhadap snapshot terakhir sebelum hari ini
// ("sejak kemarin").
//
// Aman kalau kredensial DB tidak tersedia: semua fungsi mengembalikan null dan
// pemanggil tetap bisa merender profil tanpa delta.

import { getTableCreds, sbSelect, sbUpsert } from './supabase';

export interface ProfileSnap {
  user_id: string;
  snapshot_date: string;
  damages: number;
  wealth: number;
  weekly_damages: number;
  rank_damages: number;
  rank_wealth: number;
}

export interface SnapshotInput {
  damages: number;
  wealth: number;
  weeklyDamages: number;
  rankDamages: number;
  rankWealth: number;
}

export function utcToday(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function utcYesterday(now: Date = new Date()): string {
  const d = new Date(now);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function safeNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

type EnvLike = Record<string, any> | undefined | null;

export async function getLatestBaseline(
  env: EnvLike,
  userId: string,
  today: string,
): Promise<ProfileSnap | null> {
  if (!env) return null;
  try {
    const creds = getTableCreds(env, 'profile_snapshots');
    if (!creds) return null;
    const rows = await sbSelect(
      creds,
      'profile_snapshots',
      `select=user_id,snapshot_date,damages,wealth,weekly_damages,rank_damages,rank_wealth` +
        `&user_id=eq.${encodeURIComponent(userId)}` +
        `&snapshot_date=lt.${encodeURIComponent(today)}` +
        `&order=snapshot_date.desc&limit=1`,
    );
    return (rows?.[0] as ProfileSnap) ?? null;
  } catch (e) {
    console.log(`[SNAPSHOT] baseline error: ${(e as any)?.message || e}`);
    return null;
  }
}

export async function upsertToday(
  env: EnvLike,
  userId: string,
  today: string,
  input: SnapshotInput,
): Promise<void> {
  if (!env) return;
  try {
    const creds = getTableCreds(env, 'profile_snapshots');
    if (!creds) return;
    await sbUpsert(
      creds,
      'profile_snapshots',
      [{
        user_id: userId,
        snapshot_date: today,
        damages: Math.round(safeNumber(input.damages)),
        wealth: safeNumber(input.wealth),
        weekly_damages: Math.round(safeNumber(input.weeklyDamages)),
        rank_damages: Math.round(safeNumber(input.rankDamages)),
        rank_wealth: Math.round(safeNumber(input.rankWealth)),
        updated_at: new Date().toISOString(),
      }],
      'user_id,snapshot_date',
    );
  } catch (e) {
    console.log(`[SNAPSHOT] upsert error: ${(e as any)?.message || e}`);
  }
}

const nl = (n: number): string => n.toLocaleString('id-ID');

export function fmtSignedInt(diff: number): string {
  const rounded = Math.round(diff);
  if (rounded === 0) return '±0';
  return `${rounded > 0 ? '+' : '−'}${nl(Math.abs(rounded))}`;
}

export function fmtSignedMoney(diff: number): string {
  if (Math.abs(diff) < 0.005) return '±0';
  return `${diff > 0 ? '+' : '−'}${Math.abs(diff).toLocaleString('id-ID', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function sinceLabel(baselineDate: string, today: string): string {
  const yesterday = utcYesterday(new Date(`${today}T00:00:00Z`));
  if (baselineDate === yesterday) return 'sejak kemarin';
  const d = new Date(`${baselineDate}T00:00:00Z`);
  const label = Number.isFinite(d.getTime())
    ? d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' })
    : baselineDate;
  return `sejak ${label}`;
}

/** 📈 untuk membaik, 📉 memburuk, ⚪ datar/tanpa data. */
export function trendDot(diff: number): string {
  if (!Number.isFinite(diff) || diff === 0) return '⚪';
  return diff > 0 ? '📈' : '📉';
}

export interface SnapshotDelta {
  damages: number | null;
  wealth: number | null;
  weeklyDamages: number | null;
  rankDamages: number | null;
  rankWealth: number | null;
  label: string;
}

/** Return delta vs baseline; null kalau baseline belum ada. */
export function computeDelta(
  current: SnapshotInput,
  baseline: ProfileSnap | null,
  today: string,
): SnapshotDelta | null {
  if (!baseline) return null;
  const prevRankDmg = safeNumber(baseline.rank_damages);
  const prevRankWealth = safeNumber(baseline.rank_wealth);
  return {
    damages: safeNumber(current.damages) - safeNumber(baseline.damages),
    wealth: safeNumber(current.wealth) - safeNumber(baseline.wealth),
    weeklyDamages: safeNumber(current.weeklyDamages) - safeNumber(baseline.weekly_damages),
    // Rank makin kecil = makin bagus.
    rankDamages:
      prevRankDmg > 0 && current.rankDamages > 0 ? prevRankDmg - current.rankDamages : null,
    rankWealth:
      prevRankWealth > 0 && current.rankWealth > 0 ? prevRankWealth - current.rankWealth : null,
    label: sinceLabel(baseline.snapshot_date, today),
  };
}
