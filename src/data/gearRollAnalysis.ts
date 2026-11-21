// src/data/gearRollAnalysis.ts
//
// Analisis roll gear dari riwayat transaksi itemMarket (/api/market/offers).
// Murni TypeScript: tidak bergantung React maupun API client.
// Trade dianggap valid bila punya harga (money/quantity) dan item.skills.

export interface GearRollPoint {
  statValue: number;
  price: number;
}

export interface StatRollRange {
  min: number;
  max: number;
}

export interface GearRollContext {
  /** Slot gear, mis. 'helmet' — dipakai untuk menebak stat utama. */
  slot?: string | null;
  /** Stat target untuk optimal/value, mis. 'criticalDamages'. */
  statKey?: string | null;
  /** Batasi stat yang masuk rollRange. Default: semua stat yang diamati. */
  statKeys?: readonly string[] | null;
  /** Nilai marginal build-aware per poin stat (dari caller). */
  valuePerPoint?: ((statValue: number) => number) | null;
}

export interface GearRollAnalysis {
  rollRange: Record<string, StatRollRange>;
  optimal: GearRollPoint | null;
  value: GearRollPoint | null;
  sampleCount: number;
}

//fallback stat utama per slot, mengikuti defaultPiece di optimizerV2.
const SLOT_DEFAULT_STAT: Record<string, string> = {
  weapon: 'attack',
  ammo: 'percentAttack',
  food: 'healthRegenPercent',
  helmet: 'criticalDamages',
  boots: 'dodge',
  gloves: 'precision',
  chest: 'armor',
  pants: 'armor',
};

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function priceOf(trade: Record<string, unknown>): number | null {
  const direct = toFiniteNumber(trade.price);
  if (direct !== null && direct > 0) return direct;

  const money = toFiniteNumber(trade.money);
  if (money === null || money <= 0) return null;

  const quantity = toFiniteNumber(trade.quantity);
  return quantity !== null && quantity > 0 ? money / quantity : money;
}

function skillsOf(trade: unknown): Record<string, number> | null {
  if (!trade || typeof trade !== 'object' || Array.isArray(trade)) return null;
  const t = trade as Record<string, unknown>;
  const item = t.item && typeof t.item === 'object' && !Array.isArray(t.item)
    ? (t.item as Record<string, unknown>)
    : null;
  const raw = item?.skills ?? t.skills;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;

  const skills: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const number = toFiniteNumber(value);
    if (number !== null) skills[key] = number;
  }
  return Object.keys(skills).length > 0 ? skills : null;
}

interface ValidTrade {
  skills: Record<string, number>;
  price: number;
}

function validTrades(trades: readonly unknown[]): ValidTrade[] {
  const out: ValidTrade[] = [];
  const seen = new Set<string>();

  for (const raw of trades || []) {
    const skills = skillsOf(raw);
    if (!skills) continue;
    const price = priceOf(raw as Record<string, unknown>);
    if (price === null || price <= 0) continue;

    const trade = raw as Record<string, unknown>;
    const key = JSON.stringify([
      trade._id ?? trade.id ?? null,
      trade.createdAt ?? null,
      trade.money ?? null,
      trade.quantity ?? null,
      skills,
    ]);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ skills, price });
  }
  return out;
}

/** min/max per stat dari semua transaksi yang diamati. */
export function computeGearRollRange(
  trades: readonly unknown[],
  statKeys?: readonly string[] | null,
): Record<string, StatRollRange> {
  const allowed = statKeys && statKeys.length > 0 ? new Set(statKeys) : null;
  const seen = new Set<string>();
  const range: Record<string, StatRollRange> = {};

  for (const { skills } of validTrades(trades)) {
    for (const [key, value] of Object.entries(skills)) {
      if (allowed && !allowed.has(key)) continue;
      const dedupe = `${key}:${value}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);

      const current = range[key];
      if (!current) {
        range[key] = { min: value, max: value };
      } else {
        if (value < current.min) current.min = value;
        if (value > current.max) current.max = value;
      }
    }
  }
  return range;
}

function observationsFor(trades: readonly unknown[], statKey: string): GearRollPoint[] {
  if (!statKey) return [];
  const seen = new Set<string>();
  const points: GearRollPoint[] = [];

  for (const { skills, price } of validTrades(trades)) {
    const statValue = toFiniteNumber(skills[statKey]);
    if (statValue === null) continue;
    const key = `${statValue}|${price}`;
    if (seen.has(key)) continue;
    seen.add(key);
    points.push({ statValue, price });
  }
  return points.sort((a, b) => a.statValue - b.statValue);
}

/** Satu harga per nilai stat (median) agar outlier tidak mendominasi kurva. */
function aggregateByStat(points: GearRollPoint[]): GearRollPoint[] {
  const groups = new Map<number, number[]>();
  for (const point of points) {
    const prices = groups.get(point.statValue) || [];
    prices.push(point.price);
    groups.set(point.statValue, prices);
  }

  return Array.from(groups.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([statValue, prices]) => {
      prices.sort((a, b) => a - b);
      const mid = Math.floor(prices.length / 2);
      const price = prices.length % 2 === 1
        ? prices[mid]
        : (prices[mid - 1] + prices[mid]) / 2;
      return { statValue, price };
    });
}

/**
 * Roll terbaik dari nilai / harga. Titik tengah antar observasi ikut dinilai
 * dengan harga terinterpolasi, bukan hanya harga yang pernah terjadi.
 */
export function findOptimalGearRoll(
  trades: readonly unknown[],
  statKey: string,
  valuePerPoint: (statValue: number) => number,
): GearRollPoint | null {
  if (!statKey || typeof valuePerPoint !== 'function') return null;
  const points = aggregateByStat(observationsFor(trades, statKey));
  if (points.length < 3) return null;

  const candidates: GearRollPoint[] = points.slice();
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const next = points[i];
    if (!(next.statValue > prev.statValue)) continue;
    candidates.push({
      statValue: (prev.statValue + next.statValue) / 2,
      price: (prev.price + next.price) / 2,
    });
  }

  let best: GearRollPoint | null = null;
  let bestScore = -Infinity;
  for (const candidate of candidates) {
    if (!(candidate.price > 0)) continue;
    const score = toFiniteNumber(valuePerPoint(candidate.statValue));
    if (score === null || score <= 0) continue;

    const efficiency = score / candidate.price;
    if (Number.isFinite(efficiency) && efficiency > bestScore) {
      bestScore = efficiency;
      best = candidate;
    }
  }
  return best;
}

/**
 * Knee kurva price-vs-stat: titik sebelum slope harga per poin naik tajam.
 * Memakai selisih slope terbesar (turunan kedua) pada data yang sudah
 * diagregasi per nilai stat.
 */
export function findGearValueKnee(
  trades: readonly unknown[],
  statKey: string,
): GearRollPoint | null {
  const points = aggregateByStat(observationsFor(trades, statKey));
  if (points.length < 3) return null;

  const slopes: number[] = [];
  for (let i = 1; i < points.length; i++) {
    const delta = points[i].statValue - points[i - 1].statValue;
    if (!(delta > 0)) continue;
    slopes.push((points[i].price - points[i - 1].price) / delta);
  }
  if (slopes.length < 2) return null;

  let maxJump = 0;
  let kneeIndex = -1;
  for (let i = 1; i < slopes.length; i++) {
    const jump = slopes[i] - slopes[i - 1];
    if (jump > maxJump) {
      maxJump = jump;
      kneeIndex = i;
    }
  }
  // slopes[i] adalah segmen points[i] -> points[i+1], jadi knee di points[i].
  return kneeIndex >= 0 ? points[kneeIndex] : null;
}

/** Satu entry point untuk tooltip: rollRange + optimal + value. */
export function analyzeGearRolls(
  trades: readonly unknown[],
  context: GearRollContext = {},
): GearRollAnalysis {
  const statKey =
    context.statKey
    || (context.slot ? SLOT_DEFAULT_STAT[context.slot] : null)
    || null;
  const points = statKey ? observationsFor(trades, statKey) : [];

  return {
    rollRange: computeGearRollRange(trades, context.statKeys),
    optimal: statKey && context.valuePerPoint
      ? findOptimalGearRoll(trades, statKey, context.valuePerPoint)
      : null,
    value: statKey ? findGearValueKnee(trades, statKey) : null,
    sampleCount: points.length,
  };
}
