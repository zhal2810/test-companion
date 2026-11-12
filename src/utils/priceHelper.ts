import { getCandleHistory } from '../api/apiClient';
import { logger } from '../core/logger';

/**
 * Format harga item: item kecil (di bawah 1) 4 digit (0.0805),
 * item besar 3 digit (7.502, 22.429, 36.291).
 */
export function formatPrice(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  const abs = Math.abs(n);
  if (abs < 1) return n.toFixed(4);
  return n.toFixed(3);
}

const PRICE_CACHE_KEY = 'warera_price_cache';
const CACHE_VALIDITY_MS = 30 * 1000; // 30 detik - realtime

interface CachedPrice {
  price: number;
  timestamp: number;
  source: 'candle' | 'api' | 'live' | 'snapshot';
  change24h?: number | null;
}

interface PriceCache {
  [itemCode: string]: CachedPrice;
}

/**
 * Get cached price if exists and still valid
 */
export function getCachedPrice(itemCode: string): CachedPrice | null {
  try {
    const cache: PriceCache = JSON.parse(
      localStorage.getItem(PRICE_CACHE_KEY) || '{}'
    );
    
    const cached = cache[itemCode];
    if (!cached) return null;

    const age = Date.now() - cached.timestamp;
    if (age > CACHE_VALIDITY_MS) {
      // Cache expired, clear it
      delete cache[itemCode];
      localStorage.setItem(PRICE_CACHE_KEY, JSON.stringify(cache));
      return null;
    }

    return cached;
  } catch (e) {
    return null;
  }
}

/**
 * Set price in cache
 */
export function setCachedPrice(
  itemCode: string,
  price: number,
  source: 'candle' | 'api' | 'live' | 'snapshot' = 'api'
): void {
  try {
    const cache: PriceCache = JSON.parse(
      localStorage.getItem(PRICE_CACHE_KEY) || '{}'
    );

    cache[itemCode] = {
      price,
      timestamp: Date.now(),
      source,
    };

    localStorage.setItem(PRICE_CACHE_KEY, JSON.stringify(cache));
  } catch (e) {
    // Ignore cache write errors
  }
}

/**
 * Get consistent price - realtime: live transaction > snapshot > candle > fallback
 * Cache cuma 30 detik biar live trade 3.589 langsung kepakai bukan 3.578
 */
export async function getConsistentPrice(
  itemCode: string,
  fallbackPrice: number
): Promise<{ price: number; source: 'candle' | 'cache' | 'api' | 'fallback' | 'live' | 'snapshot' }> {
  // Check cache first (30s)
  const cached = getCachedPrice(itemCode);
  if (cached) {
    return { price: cached.price, source: cached.source as any };
  }

  // 1. Coba live transaction terbaru (paling realtime) - /api/market/offers/:item
  try {
    const liveRes = await fetch(`/api/market/offers/${encodeURIComponent(itemCode)}?limit=1`);
    if (liveRes.ok) {
      const ct = liveRes.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        const json: any = await liveRes.json();
        const tx = Array.isArray(json?.data) ? json.data[0] : null;
        const livePrice = tx ? Number(tx.price || (tx.money && tx.quantity ? tx.money/tx.quantity : 0)) : 0;
        const liveTime = tx?.createdAt ? new Date(tx.createdAt).getTime() : 0;
        // pakai kalau transaksi < 15 menit dan harga valid
        if (Number.isFinite(livePrice) && livePrice > 0 && liveTime > 0 && (Date.now() - liveTime) < 15*60*1000) {
          setCachedPrice(itemCode, livePrice, 'live');
          return { price: livePrice, source: 'live' };
        }
        // fallback: kalau ada price tapi time jauh tetap pakai kalau beda jauh dari fallback (market bergerak)
        if (Number.isFinite(livePrice) && livePrice > 0 && Math.abs(livePrice - fallbackPrice)/fallbackPrice > 0.005) {
          setCachedPrice(itemCode, livePrice, 'live');
          return { price: livePrice, source: 'live' };
        }
      }
    }
  } catch (error) {
    logger.warn('SYS_ERROR', `live price lookup failed: ${itemCode}`, error);
  }

  // 2. Coba snapshot harga milik sendiri (real-time avg) - /api/tracker/prices
  try {
    const snapRes = await fetch('/api/tracker/prices');
    if (snapRes.ok) {
      const json: any = await snapRes.json();
      const snapData = json?.data ?? json;
      const snapPrices = snapData?.prices;
      if (snapPrices && typeof snapPrices === 'object') {
        const raw = (snapPrices as any)[itemCode] ?? (snapPrices as any)[itemCode.toLowerCase()];
        const snapPrice = typeof raw === 'number' ? raw : Number((raw as any)?.price ?? (raw as any)?.avg ?? 0);
        if (Number.isFinite(snapPrice) && snapPrice > 0) {
          // pakai snapshot kalau lebih fresh dari candle (beda >0.3%)
          if (Math.abs(snapPrice - fallbackPrice)/Math.max(fallbackPrice,1) > 0.003) {
            setCachedPrice(itemCode, snapPrice, 'snapshot');
            return { price: snapPrice, source: 'snapshot' };
          }
        }
      }
    }
  } catch (error) {
    logger.warn('SYS_ERROR', `snapshot price lookup failed: ${itemCode}`, error);
  }

  // 3. Fallback ke candle (week) - agregat 1H, bisa telat
  try {
    const candleRes = await getCandleHistory(itemCode, 'week');
    if (candleRes.success && candleRes.data.length > 0) {
      const sorted = [...candleRes.data].sort((a,b)=> Number(a.time)-Number(b.time));
      const lastCandle = sorted[sorted.length - 1];
      const candlePrice = Number(lastCandle.close) || fallbackPrice;
      setCachedPrice(itemCode, candlePrice, 'candle');
      return { price: candlePrice, source: 'candle' };
    }
  } catch (error) {
    logger.warn('SYS_ERROR', `candle price lookup failed: ${itemCode}`, error);
  }

  // 4. Final fallback
  setCachedPrice(itemCode, fallbackPrice, 'api');
  return { price: fallbackPrice, source: 'fallback' };
}

/**
 * Clear all price cache
 */
export function clearPriceCache(): void {
  try {
    localStorage.removeItem(PRICE_CACHE_KEY);
  } catch (e) {
    // ignore
  }
}

/**
 * Get cache hit rate (for debugging)
 */
export function getCacheStats(): { total: number; hitRate: string } {
  try {
    const cache: PriceCache = JSON.parse(
      localStorage.getItem(PRICE_CACHE_KEY) || '{}'
    );
    return {
      total: Object.keys(cache).length,
      hitRate: `${Object.keys(cache).length} items cached`
    };
  } catch {
    return { total: 0, hitRate: '0 items cached' };
  }
}

/**
 * % perubahan rolling (mundur N detik dari candle terakhir).
 * Beda dengan computeAnchoredChange (anchor kalender 00:00 UTC yang bikin 0%
 * kalau hari berjalan baru ada 1 bucket — persis bug tabel +0.00% semua).
 * Dipakai untuk kolom 24H (86400) dan 7D (604800).
 */
export function computeRollingChange(
  candles: AnchorableCandle[],
  windowSeconds: number
): number | null {
  if (!Array.isArray(candles) || candles.length < 2) return null;
  const sorted = [...candles].sort((a, b) => Number(a.time) - Number(b.time));
  const last = sorted[sorted.length - 1];
  const lastClose = Number(last.close);
  if (!Number.isFinite(lastClose) || lastClose <= 0) return null;

  const cutoff = Number(last.time) - windowSeconds;
  let idx = sorted.findIndex((c) => Number(c.time) >= cutoff);
  if (idx === -1) idx = 0;
  // Kalau satu-satunya candle dalam window adalah candle terakhir itu sendiri
  // (item sepi), mundur 1 candle supaya tetap ada pembanding.
  if (sorted[idx] && Number(sorted[idx].time) === Number(last.time) && idx > 0) {
    idx = idx - 1;
  }
  const base = sorted[idx] ?? sorted[0];
  const baseClose = Number(base.close);
  if (!Number.isFinite(baseClose) || baseClose <= 0) return null;
  if (Number(base.time) === Number(last.time)) return 0;
  return ((lastClose - baseClose) / baseClose) * 100;
}
/**
 * Anchor kalender dalam UTC (reset in-game: 00:00 UTC = 07:00 WIB).
 * day  -> awal hari UTC berjalan (00:00 UTC)
 * week -> awal minggu ISO berjalan (Senin 00:00 UTC)
 * month-> awal bulan berjalan (tgl 1 00:00 UTC)
 */
export type AnchorPeriod = 'day' | 'week' | 'month';

export function getPeriodAnchor(candleTime: number, period: AnchorPeriod): number {
  const d = new Date(Number(candleTime) * 1000);
  const dayStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 1000;
  if (period === 'day') return dayStart;
  if (period === 'week') {
    const diffToMonday = (d.getUTCDay() + 6) % 7;
    return dayStart - diffToMonday * 86400;
  }
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000;
}

export interface AnchorableCandle {
  time: number | string;
  close: number;
}

/**
 * % perubahan dari anchor kalender (candle pertama di dalam periode
 * berjalan, mis. candle 00:00 UTC hari ini) hingga candle terakhir.
 */
export function computeAnchoredChange(
  candles: AnchorableCandle[],
  period: AnchorPeriod
): number | null {
  if (!Array.isArray(candles) || candles.length < 2) return null;
  const sorted = [...candles].sort((a, b) => Number(a.time) - Number(b.time));
  const last = sorted[sorted.length - 1];
  const lastClose = Number(last.close);
  if (!Number.isFinite(lastClose) || lastClose <= 0) return null;

  const anchor = getPeriodAnchor(Number(last.time), period);
  let base: AnchorableCandle | null = null;
  for (let i = 0; i < sorted.length; i++) {
    if (Number(sorted[i].time) >= anchor) {
      base = sorted[i];
      break;
    }
  }
  if (!base) base = sorted[0];
  const baseClose = Number(base.close);
  if (!Number.isFinite(baseClose) || baseClose <= 0) return null;
  return ((lastClose - baseClose) / baseClose) * 100;
}
