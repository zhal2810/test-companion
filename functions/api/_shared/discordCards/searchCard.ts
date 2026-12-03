// functions/api/_shared/discordCards/searchCard.ts
import { h, type SatoriNode } from '../satoriElements';
import { renderSatoriPng } from './render';
import { COLOR, FONT_NAME } from '../profileCardLayout';
import { fmtPriceUnit, fmtCompact } from '../discordFormat';

export interface SearchCardRow { when: string; qty: number; price: number; total: number; count?: number; }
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
const fmtC = (n: number) => { const v = fmtCompact(n); return v === '—' ? '0' : v; };
const fmtP = (n: number) => fmtPriceUnit(n);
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
  children.push(stat(30, 'TRANSAKSI', fmtC(input.txCount), input.hasMore ? 'ada lanjutan' : '30 hari'));
  children.push(stat(265, 'QUANTITY', fmtC(input.totalQty), 'total'));
  children.push(stat(500, 'TOTAL', `${fmtC(input.totalMoney)} G`, `avg ${fmtP(input.avgPrice)} G`));
  children.push(stat(735, 'HALAMAN', `${input.offset + 1}-${input.offset + rows.length}`, `${rows.length} baris`));

  const ty = 190;
  children.push(h('div', { style: { position: 'absolute', left: 30, top: ty, fontSize: 15, fontWeight: 700, color: COLOR.cyan } }, 'HARGA TERAKHIR'));
  const hy = ty + 24;
  const cols = [
    { x: 30, w: 240, label: 'HARGA', align: 'left' },
    { x: 290, w: 300, label: 'WAKTU', align: 'left' },
    { x: 610, w: 160, label: 'QTY TOTAL', align: 'right' },
    { x: 790, w: 180, label: 'TOTAL', align: 'right' },
  ];
  cols.forEach((col) => {
    children.push(h('div', { style: { position: 'absolute', left: col.x, top: hy, width: col.w, fontSize: 10, color: COLOR.muted, textAlign: col.align as any } }, col.label));
  });
  rows.forEach((r, i) => {
    const y = hy + 20 + i * 28;
    const count = r.count && r.count > 1 ? ` (${r.count}x)` : '';
    const vals = [`${fmtP(r.price)} G`, r.when, fmtC(r.qty), `${fmtC(r.total)} G${count}`];
    const colors = [COLOR.cyan, COLOR.soft, COLOR.white, COLOR.cyan];
    children.push(h('div', { style: { position: 'absolute', left: 30, top: y, width: 940, height: 28, borderBottom: '1px solid rgba(255,255,255,0.04)', display: 'flex', alignItems: 'center' } }, vals.map((v, j) =>
      h('div', { style: { position: 'absolute', left: cols[j].x - 30, width: cols[j].w, fontSize: 13, color: colors[j], textAlign: cols[j].align as any } }, v)
    )));
  });
  children.push(h('div', { style: { position: 'absolute', left: 30, top: H - 28, fontSize: 11, color: COLOR.footer } }, 'sumber : trustme bro :) · WarEra Companion'));
  return renderSatoriPng(h('div', { style: { position: 'relative', width: W, height: H, display: 'flex', fontFamily: FONT_NAME, background: `linear-gradient(135deg, ${COLOR.bgStart} 0%, ${COLOR.bgEnd} 100%)`, color: COLOR.white, overflow: 'hidden' } }, children), assetBase, W, H, COLOR.bgEnd);
}
