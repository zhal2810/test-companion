// functions/api/_shared/discordCards/searchCard.ts
import { h, type SatoriNode } from '../satoriElements';
import { renderSatoriPng } from './render';
import { COLOR, FONT_NAME } from '../profileCardLayout';

export interface SearchCardRow { when: string; qty: number; price: number; total: number; }
export interface SearchCardInput {
  targetLabel: string;
  targetType: string;
  itemLabel: string;
  totalQty: number;
  totalMoney: number;
  avgPrice: number;
  txCount: number;
  offset: number;
  rows: SearchCardRow[];
  hasMore: boolean;
}

const W = 1000;
const fmt = (n: number) => {
  if (!Number.isFinite(n)) return '0';
  const abs = Math.abs(n);
  if (abs >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  return parseFloat(n.toFixed(2)).toString();
};
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export async function renderSearchCard(input: SearchCardInput, assetBase: string): Promise<Uint8Array> {
  const rows = input.rows.slice(0, 8);
  const H = 340 + rows.length * 28;
  const children: SatoriNode[] = [
    h('div', { style: { position: 'absolute', left: 0, top: 0, width: W, height: 4, background: `linear-gradient(90deg, ${COLOR.cyan}, ${COLOR.pink})` } }),
    h('div', { style: { position: 'absolute', left: 30, top: 24, fontSize: 32, fontWeight: 700, color: COLOR.white } }, `PEMBELIAN ${clip(input.itemLabel.toUpperCase(), 28)}`),
    h('div', { style: { position: 'absolute', left: 30, top: 60, fontSize: 14, color: COLOR.soft } }, `${input.targetLabel} · ${input.targetType} · 30 hari`),
  ];
  const stat = (x: number, l: string, v: string, s: string) => h('div', { style: { position: 'absolute', left: x, top: 95, width: 225, height: 74, borderRadius: 10, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(0,247,255,0.18)', padding: '10px 12px', display: 'flex', flexDirection: 'column' } }, [
    h('div', { style: { fontSize: 11, color: COLOR.muted } }, l),
    h('div', { style: { fontSize: 26, fontWeight: 700, color: COLOR.cyan, marginTop: 2 } }, v),
    h('div', { style: { fontSize: 11, color: COLOR.soft, marginTop: 2 } }, s),
  ]);
  children.push(stat(30, 'TRANSAKSI', String(input.txCount), input.hasMore ? 'ada lanjutan' : '30 hari'));
  children.push(stat(265, 'QUANTITY', fmt(input.totalQty), 'total'));
  children.push(stat(500, 'TOTAL', `${fmt(input.totalMoney)} G`, `avg ${fmt(input.avgPrice)} G`));
  children.push(stat(735, 'HALAMAN', `${input.offset + 1}-${input.offset + rows.length}`, `${rows.length} baris`));

  const ty = 190;
  children.push(h('div', { style: { position: 'absolute', left: 30, top: ty, fontSize: 15, fontWeight: 700, color: COLOR.cyan } }, 'TRANSAKSI TERAKHIR'));
  const hy = ty + 24;
  ['WAKTU', 'QTY', 'HARGA', 'TOTAL'].forEach((t, i) => {
    const xs = [30, 360, 560, 760];
    const ws = [320, 180, 180, 180];
    const al = i === 0 ? 'left' : 'right';
    children.push(h('div', { style: { position: 'absolute', left: xs[i], top: hy, width: ws[i], fontSize: 10, color: COLOR.muted, textAlign: al as any } }, t));
  });
  rows.forEach((r, i) => {
    const y = hy + 20 + i * 28;
    const xs = [30, 360, 560, 760];
    const ws = [320, 180, 180, 180];
    const vals = [r.when, fmt(r.qty), `${fmt(r.price)} G`, `${fmt(r.total)} G`];
    const colors = [COLOR.soft, COLOR.white, COLOR.soft, COLOR.cyan];
    children.push(h('div', { style: { position: 'absolute', left: 30, top: y, width: 940, height: 28, borderBottom: '1px solid rgba(255,255,255,0.04)', display: 'flex', alignItems: 'center' } }, vals.map((v, j) =>
      h('div', { style: { position: 'absolute', left: xs[j] - 30, width: ws[j], fontSize: 13, color: colors[j], textAlign: (j === 0 ? 'left' : 'right') as any } }, v)
    )));
  });
  children.push(h('div', { style: { position: 'absolute', left: 30, top: H - 28, fontSize: 11, color: COLOR.footer } }, 'sumber : trustme bro :) · WarEra Companion'));
  return renderSatoriPng(h('div', { style: { position: 'relative', width: W, height: H, display: 'flex', fontFamily: FONT_NAME, background: `linear-gradient(135deg, ${COLOR.bgStart} 0%, ${COLOR.bgEnd} 100%)`, color: COLOR.white, overflow: 'hidden' } }, children), assetBase, W, H, COLOR.bgEnd);
}
