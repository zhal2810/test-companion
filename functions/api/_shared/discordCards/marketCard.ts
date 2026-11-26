// functions/api/_shared/discordCards/marketCard.ts
import { h, type SatoriNode } from '../satoriElements';
import { renderSatoriPng } from './render';
import { COLOR, FONT_NAME } from '../profileCardLayout';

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

const W = 1000;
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
const fmtSpread = (n: number | null): string => fmtPrice(n);
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function shell(children: SatoriNode[], height: number): SatoriNode {
  return h('div', {
    style: {
      position: 'relative', width: W, height, display: 'flex', flexDirection: 'column',
      fontFamily: FONT_NAME, background: `linear-gradient(135deg, ${COLOR.bgStart} 0%, ${COLOR.bgEnd} 100%)`,
      color: COLOR.white, overflow: 'hidden',
    },
  }, [
    h('div', { style: { position: 'absolute', left: 0, top: 0, width: W, height: 4, background: `linear-gradient(90deg, ${COLOR.cyan}, ${COLOR.pink})` } }),
    ...children,
  ]);
}

function header(title: string, subtitle: string): SatoriNode[] {
  return [
    h('div', { style: { position: 'absolute', left: 30, top: 24, fontSize: 34, fontWeight: 700, color: COLOR.white } }, title),
    h('div', { style: { position: 'absolute', left: 30, top: 62, fontSize: 14, color: COLOR.soft } }, subtitle),
  ];
}

function pctColor(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return COLOR.muted;
  if (n > 0) return '#22c55e';
  if (n < 0) return '#ef4444';
  return COLOR.soft;
}

export async function renderMarketOverviewCard(rows: MarketCardRow[], assetBase: string): Promise<Uint8Array> {
  const rowH = 30;
  const top = 140;
  const height = Math.max(320, top + rows.length * rowH + 50);
  const cols = [
    { label: 'ITEM', x: 30, w: 170 },
    { label: 'PRICE', x: 200, w: 110, align: 'right' as const },
    { label: 'LIK', x: 320, w: 60, align: 'right' as const },
    { label: '24H', x: 390, w: 90, align: 'right' as const },
    { label: '7D', x: 490, w: 90, align: 'right' as const },
    { label: 'SPRD', x: 590, w: 90, align: 'right' as const },
    { label: 'VOL 24H', x: 690, w: 130, align: 'right' as const },
    { label: 'DEPTH', x: 830, w: 130, align: 'right' as const },
  ];
  const children: SatoriNode[] = [
    ...header('MARKET OVERVIEW', `${rows.length} item · urut volume 24h · Lik % · Sprd G`),
    h('div', { style: { position: 'absolute', left: 30, top: 105, width: 940, height: 28, display: 'flex', alignItems: 'center', fontSize: 11, color: COLOR.muted, borderBottom: '1px solid rgba(255,255,255,0.08)' } },
      cols.map((c) => h('div', { style: { position: 'absolute', left: c.x - 30, width: c.w, textAlign: c.align || 'left' } }, c.label))
    ),
  ];
  rows.forEach((r, i) => {
    const y = top + i * rowH;
    children.push(h('div', {
      style: { position: 'absolute', left: 30, top: y, width: 940, height: rowH, display: 'flex', alignItems: 'center', fontSize: 13, borderBottom: '1px solid rgba(255,255,255,0.04)' },
    }, [
      h('div', { style: { position: 'absolute', left: 0, width: 170, color: COLOR.white, fontWeight: 700 } }, clip(r.name, 16)),
      h('div', { style: { position: 'absolute', left: 170, width: 110, textAlign: 'right', color: COLOR.cyan } }, `${fmtPrice(r.price)} G`),
      h('div', { style: { position: 'absolute', left: 290, width: 60, textAlign: 'right', color: COLOR.soft } }, `${r.liquidity}%`),
      h('div', { style: { position: 'absolute', left: 360, width: 90, textAlign: 'right', color: pctColor(r.change24h) } }, fmtPct(r.change24h)),
      h('div', { style: { position: 'absolute', left: 460, width: 90, textAlign: 'right', color: pctColor(r.change7d) } }, fmtPct(r.change7d)),
      h('div', { style: { position: 'absolute', left: 560, width: 90, textAlign: 'right', color: COLOR.soft } }, fmtSpread(r.spreadAbs)),
      h('div', { style: { position: 'absolute', left: 660, width: 130, textAlign: 'right', color: COLOR.white } }, fmtMoney(r.volume24h)),
      h('div', { style: { position: 'absolute', left: 800, width: 130, textAlign: 'right', color: COLOR.muted } }, fmtMoney(r.depthValue)),
    ]));
  });
  children.push(h('div', { style: { position: 'absolute', left: 30, top: height - 28, fontSize: 11, color: COLOR.footer } }, 'sumber : trustme bro :) · WarEra Companion'));
  return renderSatoriPng(shell(children, height), assetBase, W, height, COLOR.bgEnd);
}

export async function renderMarketItemCard(row: MarketCardRow, assetBase: string): Promise<Uint8Array> {
  const H = 360;
  const stats: Array<[string, string, string]> = [
    ['PRICE', `${fmtPrice(row.price)} G`, row.code],
    ['LIKUIDITAS', `${row.liquidity}%`, `spread ${fmtSpread(row.spreadAbs)} G`],
    ['24H / 7D', `${fmtPct(row.change24h)} / ${fmtPct(row.change7d)}`, 'perubahan harga'],
    ['OMZET 24H', fmtMoney(row.volume24h), `depth ${fmtMoney(row.depthValue)}`],
    ['TOP BID', row.topBid ? `${fmtPrice(row.topBid)} G` : '—', 'harga bid tertinggi'],
    ['TOP ASK', row.topAsk ? `${fmtPrice(row.topAsk)} G` : '—', 'harga ask terendah'],
  ];
  const children: SatoriNode[] = [
    ...header(`${row.name.toUpperCase()} (${row.code})`, 'Market item · WarEra Companion'),
  ];
  stats.forEach((s, i) => {
    const col = i % 3;
    const r = Math.floor(i / 3);
    const x = 30 + col * 320;
    const y = 105 + r * 95;
    children.push(h('div', {
      style: { position: 'absolute', left: x, top: y, width: 300, height: 80, borderRadius: 10, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(0,247,255,0.18)', padding: '12px 14px', display: 'flex', flexDirection: 'column' },
    }, [
      h('div', { style: { fontSize: 11, color: COLOR.muted } }, s[0]),
      h('div', { style: { fontSize: 28, fontWeight: 700, color: COLOR.cyan, marginTop: 4 } }, s[1]),
      h('div', { style: { fontSize: 12, color: COLOR.soft, marginTop: 4 } }, s[2]),
    ]));
  });
  children.push(h('div', { style: { position: 'absolute', left: 30, top: H - 28, fontSize: 11, color: COLOR.footer } }, 'sumber : trustme bro :) · WarEra Companion'));
  return renderSatoriPng(shell(children, H), assetBase, W, H, COLOR.bgEnd);
}

export async function renderMarketDepthCard(input: {
  itemName: string;
  itemCode: string;
  bid: { total: number; pct: number; levels: any[] };
  ask: { total: number; pct: number; levels: any[] };
}, assetBase: string): Promise<Uint8Array> {
  const W = 1000;
  const rowH = 24;
  const count = Math.max(input.bid.levels.length, input.ask.levels.length, 1);
  const H = 160 + count * rowH + 40;

  const fmt = (n: number) => {
    if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
    if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
    return Math.round(n).toLocaleString('id-ID');
  };
  const fmtP = (n: number) => {
    if (n >= 100) return n.toLocaleString('id-ID', { maximumFractionDigits: 0 });
    if (n >= 1) return n.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return n.toFixed(4);
  };

  const children: SatoriNode[] = [
    h('div', { style: { position: 'absolute', left: 0, top: 0, width: W, height: 4, background: `linear-gradient(90deg, #22c55e, #ef4444)` } }),
    h('div', { style: { position: 'absolute', left: 30, top: 20, width: 940, height: 32, borderRadius: 16, background: '#1e293b', overflow: 'hidden', display: 'flex', border: '1px solid rgba(255,255,255,0.1)' } }, [
      h('div', { style: { width: `${input.bid.pct}%`, height: '100%', background: '#22c55e', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 700, color: 'white' } }, `${input.bid.pct}% · ${fmt(input.bid.total)}`),
      h('div', { style: { width: `${input.ask.pct}%`, height: '100%', background: '#ef4444', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 700, color: 'white' } }, `${input.ask.pct}% · ${fmt(input.ask.total)}`),
    ]),
    h('div', { style: { position: 'absolute', left: 30, top: 65, fontSize: 24, fontWeight: 700, color: 'white' } }, `${input.itemName.toUpperCase()} · MARKET DEPTH`),
  ];

  const colHead = (x: number) => h('div', { style: { position: 'absolute', left: x, top: 105, width: 460, height: 20, display: 'flex', fontSize: 10, color: COLOR.muted, borderBottom: '1px solid rgba(255,255,255,0.1)' } }, [
    h('div', { style: { width: 80 } }, 'DEPTH'),
    h('div', { style: { width: 100, textAlign: 'right' } }, 'SIZE'),
    h('div', { style: { width: 100, textAlign: 'right' } }, 'PRICE'),
    h('div', { style: { width: 50, textAlign: 'right' } }, 'ORD'),
    h('div', { style: { width: 130, textAlign: 'right' } }, 'TOTAL'),
  ]);
  children.push(colHead(30), colHead(510));

  const maxTotal = Math.max(input.bid.total, input.ask.total, 1);

  for (let i = 0; i < count; i++) {
    const y = 130 + i * rowH;
    const b = input.bid.levels[i];
    const a = input.ask.levels[i];

    if (b) {
      const bW = Math.round((b.total / maxTotal) * 460);
      children.push(h('div', { style: { position: 'absolute', left: 30, top: y, width: 460, height: rowH, display: 'flex', alignItems: 'center', fontSize: 12 } }, [
        h('div', { style: { position: 'absolute', left: 0, top: 0, height: '100%', width: bW, background: 'rgba(34,197,94,0.1)' } }),
        h('div', { style: { width: 80, color: COLOR.muted } }, fmt(b.depth)),
        h('div', { style: { width: 100, textAlign: 'right', color: 'white' } }, fmt(b.size)),
        h('div', { style: { width: 100, textAlign: 'right', color: '#22c55e', fontWeight: 700 } }, fmtP(b.price)),
        h('div', { style: { width: 50, textAlign: 'right', color: COLOR.soft } }, b.orders),
        h('div', { style: { width: 130, textAlign: 'right', color: 'white' } }, fmt(b.total)),
      ]));
    }
    if (a) {
      const aW = Math.round((a.total / maxTotal) * 460);
      children.push(h('div', { style: { position: 'absolute', left: 510, top: y, width: 460, height: rowH, display: 'flex', alignItems: 'center', fontSize: 12 } }, [
        h('div', { style: { position: 'absolute', right: 0, top: 0, height: '100%', width: aW, background: 'rgba(239,68,68,0.1)' } }),
        h('div', { style: { width: 80, color: COLOR.muted } }, fmt(a.depth)),
        h('div', { style: { width: 100, textAlign: 'right', color: 'white' } }, fmt(a.size)),
        h('div', { style: { width: 100, textAlign: 'right', color: '#ef4444', fontWeight: 700 } }, fmtP(a.price)),
        h('div', { style: { width: 50, textAlign: 'right', color: COLOR.soft } }, a.orders),
        h('div', { style: { width: 130, textAlign: 'right', color: 'white' } }, fmt(a.total)),
      ]));
    }
  }

  children.push(h('div', { style: { position: 'absolute', left: 30, top: H - 28, fontSize: 11, color: COLOR.footer } }, 'sumber : trustme bro :) · WarEra Companion'));
  return renderSatoriPng(h('div', { style: { position: 'relative', width: W, height: H, display: 'flex', fontFamily: FONT_NAME, background: COLOR.bgEnd, color: 'white', overflow: 'hidden' } }, children), assetBase, W, H, COLOR.bgEnd);
}

// Backward-compat exports for existing imports (if any remain)
export function marketOverviewCardData(rows: MarketCardRow[]) { return { rows }; }
export function marketItemCardData(row: MarketCardRow) { return { row }; }
