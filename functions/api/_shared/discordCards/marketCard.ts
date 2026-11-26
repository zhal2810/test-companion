// functions/api/_shared/discordCards/marketCard.ts

import type { DiscordCardData } from './render';
import { COLOR } from '../profileCardLayout';

export interface MarketCardRow {
  code: string;
  name: string;
  price: number;
  liquidity: number;
  change24h: number | null;
  change7d: number | null;
  spreadPct: number | null;
  spreadAbs: number | null;
  volume24h: number;
  depthValue: number;
  topBid: number | null;
  topAsk: number | null;
}

const fmtPrice = (n: number | null): string => {
  if (n === null || !Number.isFinite(n)) return '—';
  if (n >= 100) return n.toLocaleString('id-ID', { maximumFractionDigits: 0 });
  if (n >= 1) return n.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (n >= 0.01) return n.toFixed(3);
  return n.toFixed(5);
};

const fmtPct = (n: number | null): string =>
  n === null || !Number.isFinite(n) ? '—' : `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;

const fmtMoney = (n: number): string =>
  Number.isFinite(n)
    ? `${n.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} G`
    : '—';

const fmtSpread = (n: number | null): string => {
  if (n === null || !Number.isFinite(n)) return '—';
  if (n >= 100) return n.toLocaleString('id-ID', { maximumFractionDigits: 0 });
  if (n >= 1) return n.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (n >= 0.01) return n.toFixed(3);
  return n.toFixed(5);
};

export function marketOverviewCardData(rows: MarketCardRow[]): DiscordCardData {
  const top = rows[0];
  return {
    title: 'MARKET OVERVIEW',
    subtitle: `${rows.length} ITEM · URUT VOLUME 24H`,
    status: { text: 'LIVE MARKET', color: COLOR.cyan },
    sections: [
      {
        label: 'TOP VOLUME',
        value: top?.name || '—',
        sub: top ? `omzet ${fmtMoney(top.volume24h)}` : '—',
        valueFontSize: 22,
      },
      {
        label: 'PRICE',
        value: top ? `${fmtPrice(top.price)} G` : '—',
        sub: top?.code || '—',
      },
      {
        label: '24H / 7D',
        value: top ? `${fmtPct(top.change24h)} / ${fmtPct(top.change7d)}` : '—',
        sub: top?.code || '—',
        valueFontSize: 22,
      },
      {
        label: 'LIQUIDITY',
        value: top ? `${top.liquidity}%` : '—',
        sub: top ? `spread ${fmtSpread(top.spreadAbs)} G` : '—',
      },
    ],
  };
}

export function marketItemCardData(row: MarketCardRow): DiscordCardData {
  return {
    title: `${row.name} (${row.code})`,
    subtitle: 'MARKET · WARERA',
    status: { text: 'LIVE ORDER BOOK', color: COLOR.cyan },
    sections: [
      { label: 'PRICE', value: `${fmtPrice(row.price)} G`, sub: row.code },
      { label: 'LIQUIDITY', value: `${row.liquidity}%`, sub: `spread ${fmtSpread(row.spreadAbs)} G` },
      {
        label: '24H / 7D',
        value: `${fmtPct(row.change24h)} / ${fmtPct(row.change7d)}`,
        sub: 'perubahan harga',
        valueFontSize: 22,
      },
      {
        label: 'OMZET 24H',
        value: fmtMoney(row.volume24h),
        sub: `bid ${fmtPrice(row.topBid)} · ask ${fmtPrice(row.topAsk)}`,
        valueFontSize: 22,
      },
    ],
  };
}
