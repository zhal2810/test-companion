// functions/api/_shared/discordCards/orderCard.ts
import { h, type SatoriNode } from '../satoriElements';
import { renderSatoriPng } from './render';
import { COLOR, FONT_NAME } from '../profileCardLayout';
import { fmtCompact } from '../discordFormat';

export interface OrderCardItem {
  code: string;
  name: string;
  buys: string[];
  sells: string[];
  buyCount: number;
  sellCount: number;
}

export interface OrderCardInput {
  username: string;
  subtitle: string;
  totalBuys: number;
  totalSells: number;
  itemCount: number;
  items: OrderCardItem[];
}

const W = 1000;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export async function renderOrderCard(input: OrderCardInput, assetBase: string): Promise<Uint8Array> {
  const items = input.items.slice(0, 6);
  let y = 145;
  const blocks: SatoriNode[] = [];
  for (const it of items) {
    const lines = [
      ...it.buys.slice(0, 3).map((l) => ({ t: l, c: '#22c55e' })),
      ...it.sells.slice(0, 3).map((l) => ({ t: l, c: '#ef4444' })),
    ];
    const bh = 34 + lines.length * 20 + 10;
    blocks.push(h('div', { style: { position: 'absolute', left: 30, top: y, width: 940, height: bh, borderRadius: 10, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)', padding: '10px 14px', display: 'flex', flexDirection: 'column' } }, [
      h('div', { style: { fontSize: 14, fontWeight: 700, color: COLOR.cyan } }, `${it.name} (${it.code}) · ${it.buyCount} bid / ${it.sellCount} ask`),
      ...lines.map((l) => h('div', { style: { fontSize: 12, color: l.c, marginTop: 2, whiteSpace: 'nowrap' } }, clip(l.t, 110))),
    ]));
    y += bh + 10;
  }
  const H = Math.max(320, y + 40);
  const children: SatoriNode[] = [
    h('div', { style: { position: 'absolute', left: 0, top: 0, width: W, height: 4, background: `linear-gradient(90deg, ${COLOR.cyan}, ${COLOR.pink})` } }),
    h('div', { style: { position: 'absolute', left: 30, top: 24, fontSize: 32, fontWeight: 700, color: COLOR.white } }, `ORDER · ${clip(input.username.toUpperCase(), 28)}`),
    h('div', { style: { position: 'absolute', left: 30, top: 60, fontSize: 14, color: COLOR.soft } }, input.subtitle),
    h('div', { style: { position: 'absolute', left: 30, top: 92, display: 'flex', gap: 12 } }, [
      ...[['BID', fmtCompact(input.totalBuys), '#22c55e'], ['ASK', fmtCompact(input.totalSells), '#ef4444'], ['ITEM', fmtCompact(input.itemCount), COLOR.cyan]].map(([l, v, c]) =>
        h('div', { style: { width: 120, height: 40, borderRadius: 8, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)', display: 'flex', alignItems: 'center', padding: '0 12px', gap: 8 } }, [
          h('div', { style: { fontSize: 11, color: COLOR.muted } }, l),
          h('div', { style: { fontSize: 20, fontWeight: 700, color: c } }, v),
        ])
      ),
    ]),
    ...blocks,
    h('div', { style: { position: 'absolute', left: 30, top: H - 28, fontSize: 11, color: COLOR.footer } }, 'sumber : trustme bro :) · WarEra Companion'),
  ];
  return renderSatoriPng(h('div', { style: { position: 'relative', width: W, height: H, display: 'flex', fontFamily: FONT_NAME, background: `linear-gradient(135deg, ${COLOR.bgStart} 0%, ${COLOR.bgEnd} 100%)`, color: COLOR.white, overflow: 'hidden' } }, children), assetBase, W, H, COLOR.bgEnd);
}
