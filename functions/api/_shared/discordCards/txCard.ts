// functions/api/_shared/discordCards/txCard.ts
import { h, type SatoriNode } from '../satoriElements';
import { renderSatoriPng } from './render';
import { COLOR, FONT_NAME } from '../profileCardLayout';

export interface TxCardInput {
  modeLabel: string;
  durationLabel: string;
  dateRange: string;
  closedTrades: number;
  winTrades: number;
  lossTrades: number;
  breakevenTrades: number;
  winRate: number;
  totalRealizedProfit: number;
  totalInvested: number;
  topProfit?: { name: string; profit: number } | null;
  topLosing?: { name: string; profit: number } | null;
  inventory: Array<{ name: string; qty: number; avgCost: number; totalCost: number }>;
}

const W = 1000;
const fmt = (n: number) => {
  if (!Number.isFinite(n)) return '0';
  const abs = Math.abs(n);
  if (abs >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  return parseFloat(n.toFixed(2)).toString();
};
const signed = (n: number) => `${n >= 0 ? '+' : '-'}${fmt(Math.abs(n))} G`;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function box(x: number, y: number, w: number, bh: number, label: string, value: string, sub: string, valueColor: string = COLOR.cyan): SatoriNode {
  return h('div', { style: { position: 'absolute', left: x, top: y, width: w, height: bh, borderRadius: 10, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(0,247,255,0.18)', padding: '12px 14px', display: 'flex', flexDirection: 'column' } }, [
    h('div', { style: { fontSize: 11, color: COLOR.muted } }, label),
    h('div', { style: { fontSize: 28, fontWeight: 700, color: valueColor, marginTop: 4, lineHeight: 1.15 } }, value),
    h('div', { style: { fontSize: 12, color: COLOR.soft, marginTop: 4 } }, sub),
  ]);
}

export async function renderTxCard(input: TxCardInput, assetBase: string): Promise<Uint8Array> {
  const invRows = input.inventory.slice(0, 8);
  const invH = Math.max(110, 44 + invRows.length * 24 + 28);
  const H = 330 + invH;
  const children: SatoriNode[] = [
    h('div', { style: { position: 'relative', width: W, height: H, display: 'flex', fontFamily: FONT_NAME, background: `linear-gradient(135deg, ${COLOR.bgStart} 0%, ${COLOR.bgEnd} 100%)`, color: COLOR.white, overflow: 'hidden' } }, [
      h('div', { style: { position: 'absolute', left: 0, top: 0, width: W, height: 4, background: `linear-gradient(90deg, ${COLOR.cyan}, ${COLOR.pink})` } }),
      h('div', { style: { position: 'absolute', left: 30, top: 24, fontSize: 34, fontWeight: 700 } }, `TRANSAKSI ${input.modeLabel.toUpperCase()}`),
      h('div', { style: { position: 'absolute', left: 30, top: 62, fontSize: 14, color: COLOR.soft } }, `Periode ${input.durationLabel} · ${input.dateRange}`),

      box(30, 100, 225, 84, 'WIN RATE', `${input.winRate.toFixed(0)}%`, `${input.winTrades}/${input.closedTrades} closed`, COLOR.cyan),
      box(265, 100, 225, 84, 'NET PROFIT', signed(input.totalRealizedProfit), 'realized FIFO', input.totalRealizedProfit >= 0 ? '#22c55e' : '#ef4444'),
      box(500, 100, 225, 84, 'CLOSED TRADE', String(input.closedTrades), `W ${input.winTrades} · L ${input.lossTrades} · BE ${input.breakevenTrades}`, COLOR.white),
      box(735, 100, 235, 84, 'TOTAL INVESTED', `${fmt(input.totalInvested)} G`, 'sisa inventaris FIFO', COLOR.soft),

      box(30, 196, 460, 84, 'TOP PROFIT', input.topProfit ? clip(input.topProfit.name, 18) : '—', input.topProfit ? signed(input.topProfit.profit) : '—', '#22c55e'),
      box(510, 196, 460, 84, 'TOP LOSING', input.topLosing ? clip(input.topLosing.name, 18) : '—', input.topLosing ? signed(input.topLosing.profit) : '—', '#ef4444'),

      h('div', { style: { position: 'absolute', left: 30, top: 300, fontSize: 16, fontWeight: 700, color: COLOR.cyan } }, 'SISA INVENTARIS'),
      h('div', { style: { position: 'absolute', left: 30, top: 324, width: 940, height: invH, borderRadius: 10, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)', padding: '10px 14px', display: 'flex', flexDirection: 'column' } }, [
        ...(invRows.length === 0
          ? [h('div', { style: { fontSize: 13, color: COLOR.muted } }, 'Tidak ada sisa stok')]
          : invRows.map((it) => h('div', { style: { display: 'flex', fontSize: 13, height: 24, alignItems: 'center', borderBottom: '1px solid rgba(255,255,255,0.04)' } }, [
              h('div', { style: { width: 260, color: COLOR.white } }, clip(it.name, 24)),
              h('div', { style: { width: 160, color: COLOR.soft } }, `${fmt(it.qty)} qty`),
              h('div', { style: { width: 180, color: COLOR.soft } }, `@ ${fmt(it.avgCost)} G`),
              h('div', { style: { width: 180, color: COLOR.cyan, textAlign: 'right' } }, `${fmt(it.totalCost)} G`),
            ]))),
        h('div', { style: { display: 'flex', fontSize: 13, marginTop: 6, color: COLOR.white, fontWeight: 700 } }, [
          h('div', { style: { width: 600 } }, input.inventory.length > 8 ? `+${input.inventory.length - 8} item lain` : 'Total'),
          h('div', { style: { width: 180, textAlign: 'right', color: COLOR.cyan } }, `${fmt(input.totalInvested)} G`),
        ]),
      ]),
      h('div', { style: { position: 'absolute', left: 30, top: H - 28, fontSize: 11, color: COLOR.footer } }, 'sumber : trustme bro :) · WarEra Companion'),
    ]),
  ];
  return renderSatoriPng(children[0], assetBase, W, H, COLOR.bgEnd);
}

// Backward compat
export function txCardData(input: TxCardInput) { return input as any; }
