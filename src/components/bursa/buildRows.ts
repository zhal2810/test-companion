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
