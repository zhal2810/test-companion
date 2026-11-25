// functions/api/_shared/discordCards/txCard.ts

import type { DiscordCardData } from './render';
import { COLOR } from '../profileCardLayout';

export interface TxCardInput {
  durationLabel: string;
  modeLabel: string;
  txCount: number;
  dateRange: string;
  totalRealizedProfit: number;
  totalInvested: number;
  netGold: number;
  buyGold: number;
  sellGold: number;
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
    title: 'FIFO TRADING',
    subtitle: `${input.durationLabel} · ${input.modeLabel}`,
    status: {
      text: `${input.txCount} TRANSAKSI · ${input.dateRange}`,
      color: COLOR.cyan,
    },
    sections: [
      {
        label: 'REALIZED',
        value: signed(input.totalRealizedProfit),
        sub: 'profit terealisasi',
      },
      {
        label: 'INVENTORY',
        value: `${fmtGold(input.totalInvested)} G`,
        sub: 'sisa stok trading',
      },
      {
        label: 'NET GOLD',
        value: signed(input.netGold),
        sub: `B ${fmtGold(input.buyGold)} · J ${fmtGold(input.sellGold)}`,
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
