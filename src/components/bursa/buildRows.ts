import { GAME_ITEMS } from '../../data/gameConfig';
import { formatPrice } from '../../utils/priceHelper';
import type { BursaRow } from './types';

function formatItemName(key: string): string {
  return key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function formatChange(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`;
}

function formatQty(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const absolute = Math.abs(value);
  if (absolute >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`;
  if (absolute >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (absolute >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return Math.round(value).toLocaleString('id-ID');
}

function nullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function sumLevels(levels: { price?: unknown; quantity?: unknown }[]): { qty: number; value: number } {
  let qty = 0;
  let value = 0;
  for (const level of levels) {
    const price = Number(level?.price);
    const quantity = Number(level?.quantity);
    if (!(price > 0) || !(quantity > 0)) continue;
    qty += quantity;
    value += price * quantity;
  }
  return { qty, value };
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/**
 * Skor likuiditas 0–100 (semakin tinggi semakin mudah keluar-masuk posisi).
 * - 50% turnover 24 jam (uang)  : log-scale 1K → 5M
 * - 30% kedalaman order book    : log-scale 10K → 500K
 * - 20% sempitnya spread        : 0% = penuh, ≥2% = nol
 */
function liquidityScore(
  turnover24h: number,
  depthValue: number,
  spreadPct: number | null,
): number {
  const volScore = clamp01((Math.log10(turnover24h + 1) - 3) / (Math.log10(5_000_000) - 3));
  const depthScore = clamp01((Math.log10(depthValue + 1) - 4) / (Math.log10(500_000) - 4));
  const spreadScore = spreadPct === null ? 0.3 : clamp01(1 - spreadPct / 2);
  return Math.round(100 * (0.5 * volScore + 0.3 * depthScore + 0.2 * spreadScore));
}

export function buildRows(items: any[]): BursaRow[] {
  return (Array.isArray(items) ? items : [])
    .map((item: any): BursaRow | null => {
      const key = String(item?.itemCode || '');
      if (!key) return null;

      const configItem = GAME_ITEMS[key] || GAME_ITEMS[key.toLowerCase()];
      const price = Number(item?.price) || 0;
      const change24h = nullableNumber(item?.change24h);
      const change7d = nullableNumber(item?.change7d);
      const changeValue = change24h ?? 0;
      const spark = Array.isArray(item?.spark)
        ? item.spark.map(Number).filter((point: number) => Number.isFinite(point) && point > 0)
        : [];

      const bookBuy = Array.isArray(item?.bookBuy) ? item.bookBuy : [];
      const bookSell = Array.isArray(item?.bookSell) ? item.bookSell : [];
      const bidPrices = bookBuy.map((level: any) => Number(level?.price)).filter((value: number) => value > 0);
      const askPrices = bookSell.map((level: any) => Number(level?.price)).filter((value: number) => value > 0);
      const bestBid = bidPrices.length > 0 ? Math.max(...bidPrices) : null;
      const bestOffer = askPrices.length > 0 ? Math.min(...askPrices) : null;
      const buySummary = sumLevels(bookBuy);
      const sellSummary = sumLevels(bookSell);

      const buyOrderCount = Number(item?.buyOrderCount);
      const sellOrderCount = Number(item?.sellOrderCount);
      const buyQty = Number(item?.buyQty);
      const buyValue = Number(item?.buyValue);
      const sellQty = Number(item?.sellQty);
      const sellValue = Number(item?.sellValue);
      const bestBuyQty = bestBid !== null
        ? Number(bookBuy.find((level: any) => Number(level?.price) === bestBid)?.quantity) || 0
        : 0;
      const bestSellQty = bestOffer !== null
        ? Number(bookSell.find((level: any) => Number(level?.price) === bestOffer)?.quantity) || 0
        : 0;

      // volume24h dari bursa_candles sudah berupa omzet (money), bukan quantity.
      const turnover24h = Number(item?.volume24h) || 0;
      const depthValue = buySummary.value + sellSummary.value;
      const mid = bestBid !== null && bestOffer !== null ? (bestBid + bestOffer) / 2 : 0;
      const spreadPct = bestBid !== null && bestOffer !== null && mid > 0
        ? ((bestOffer - bestBid) / mid) * 100
        : null;
      const liquidity = liquidityScore(turnover24h, depthValue, spreadPct);

      return {
        item: key,
        name: configItem?.name || formatItemName(key),
        price,
        changeValue,
        change: formatChange(change24h),
        change24h,
        change7d,
        changeByRange: {
          all: changeValue,
          '24h': change24h,
          '7d': change7d,
          '30d': null,
          '90d': null,
        },
        volumeValue: Number(item?.volume24h) || 0,
        volume: Number(item?.volume24h) || 0,
        points: spark.length > 0 ? spark : undefined,
        topBuy: bestBid !== null ? `${formatPrice(bestBid)} × ${formatQty(bestBuyQty)}` : '—',
        topSell: bestOffer !== null ? `${formatPrice(bestOffer)} × ${formatQty(bestSellQty)}` : '—',
        bestBid,
        bestOffer,
        liquidityScore: liquidity,
        turnover24h,
        depthValue,
        spreadPct,
        bidVolume: buySummary.qty,
        offerVolume: sellSummary.qty,
        imbalanceRatio: sellSummary.qty > 0 ? buySummary.qty / sellSummary.qty : 0,
        buyOrderCount: Number.isFinite(buyOrderCount) ? buyOrderCount : bookBuy.length,
        buyQty: Number.isFinite(buyQty) ? buyQty : buySummary.qty,
        buyValue: Number.isFinite(buyValue) ? buyValue : buySummary.value,
        sellOrderCount: Number.isFinite(sellOrderCount) ? sellOrderCount : bookSell.length,
        sellQty: Number.isFinite(sellQty) ? sellQty : sellSummary.qty,
        sellValue: Number.isFinite(sellValue) ? sellValue : sellSummary.value,
      };
    })
    .filter((row): row is BursaRow => row !== null)
    .sort((a, b) => a.name.localeCompare(b.name));
}
