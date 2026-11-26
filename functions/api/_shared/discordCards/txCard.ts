// functions/api/_shared/discordCards/txCard.ts

import type { DiscordCardData } from './render';
import { COLOR } from '../profileCardLayout';

export interface TxCardInput {
  modeLabel: string;
  durationLabel: string;
  dateRange: string;
  closedTrades: number;
  winTrades: number;
  winRate: number;
  totalRealizedProfit: number;
  totalInvested: number;
  topProfit?: { name: string; profit: number } | null;
  topLosing?: { name: string; profit: number } | null;
}

const fmtGold = (n: number): string => {
  if (!Number.isFinite(n)) return '0';
  if (Math.abs(n) >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  return parseFloat(n.toFixed(2)).toString();
};

const signed = (n: number): string =>
  `${n >= 0 ? '+' : '−'}${fmtGold(Math.abs(n))} G`;

export function txCardData(input: TxCardInput): DiscordCardData {
  return {
    title: 'TRANSAKSI',
    subtitle: `${input.modeLabel} · ${input.durationLabel}`,
    status: {
      text: `${input.dateRange}`,
      color: COLOR.cyan,
    },
    sections: [
      {
        label: 'WIN RATE',
        value: `${input.winRate.toFixed(0)}%`,
        sub: `${input.winTrades}/${input.closedTrades} closed`,
      },
      {
        label: 'NET PROFIT',
        value: signed(input.totalRealizedProfit),
        sub: 'realized FIFO',
      },
      {
        label: 'CLOSED TRADE',
        value: String(input.closedTrades),
        sub: 'sell match FIFO',
      },
      {
        label: 'TOP PROFIT',
        value: input.topProfit?.name || '—',
        sub: input.topProfit ? signed(input.topProfit.profit) : '—',
        valueFontSize: 22,
      },
    ],
  };
}