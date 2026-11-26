// functions/api/_shared/discordCards/turnoverCard.ts
import { h, type SatoriNode } from '../satoriElements';
import { avatarDataUrl, renderSatoriPng } from './render';
import { COLOR, FONT_NAME } from '../profileCardLayout';

export interface TurnoverCardUser {
  userId: string;
  username: string;
  avatarUrl?: string;
  source?: 'mu' | 'country' | 'personal';
  country?: string;
  mu?: string;
  sourceName?: string;
  sourceAvatarUrl?: string;
  quantity: number;
  money: number;
  txCount: number;
}

export interface TurnoverCardData {
  itemName: string;
  itemCode: string;
  windowHours: number;
  totals: {
    money: number;
    quantity: number;
    txCount: number;
    avgPrice: number;
    uniqueBuyers: number;
    uniqueSellers: number;
  };
  topBuyers: TurnoverCardUser[];
  topSellers: TurnoverCardUser[];
  partial?: boolean;
}

const W = 1000;
const H = 760;

const fmtMoney = (n: number) => {
  if (!Number.isFinite(n)) return '0';
  if (Math.abs(n) >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  return n.toLocaleString('id-ID', { maximumFractionDigits: 2 });
};
const fmtNum = (n: number) => {
  if (!Number.isFinite(n)) return '0';
  if (Math.abs(n) >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  return Math.round(n).toLocaleString('id-ID');
};
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function statBox(label: string, value: string, sub: string, x: number): SatoriNode {
  return h('div', {
    style: {
      position: 'absolute', left: x, top: 92, width: 150, height: 72,
      borderRadius: 10, background: 'rgba(255,255,255,0.04)',
      border: '1px solid rgba(0,247,255,0.2)', padding: '10px 12px',
      display: 'flex', flexDirection: 'column',
    },
  }, [
    h('div', { style: { fontSize: 11, color: COLOR.muted, lineHeight: 1.2 } }, label),
    h('div', { style: { fontSize: 24, fontWeight: 700, color: COLOR.cyan, lineHeight: 1.2, marginTop: 2 } }, value),
    h('div', { style: { fontSize: 11, color: COLOR.soft, lineHeight: 1.2, marginTop: 2 } }, sub),
  ]);
}

async function rowNode(u: TurnoverCardUser, i: number, x: number, y: number, accent: string): Promise<SatoriNode> {
  const avatar = u.sourceAvatarUrl ? await avatarDataUrl(u.sourceAvatarUrl) : await avatarDataUrl(u.avatarUrl);
  const name = clip(u.username || 'Unknown', 14);
  const src = u.source === 'country' ? clip(u.sourceName || u.country || 'Country', 10)
    : u.source === 'mu' ? clip(u.sourceName || u.mu || 'MU', 10)
    : 'Pribadi';
  const avatarEl = avatar
    ? h('img', { src: avatar, style: { width: 22, height: 22, borderRadius: 6, objectFit: 'cover' } })
    : h('div', {
        style: {
          width: 22, height: 22, borderRadius: 6, background: 'rgba(255,255,255,0.08)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, color: COLOR.soft,
        },
      }, (name[0] || '?').toUpperCase());

  return h('div', {
    style: {
      position: 'absolute', left: x, top: y, width: 460, height: 30,
      display: 'flex', alignItems: 'center', fontSize: 12, color: COLOR.white,
      borderBottom: '1px solid rgba(255,255,255,0.05)',
    },
  }, [
    h('div', { style: { width: 22, color: COLOR.muted, fontSize: 11 } }, String(i + 1)),
    h('div', { style: { width: 28, display: 'flex', justifyContent: 'center' } }, avatarEl),
    h('div', { style: { width: 120, color: COLOR.white, whiteSpace: 'nowrap' } }, name),
    h('div', { style: { width: 72, color: COLOR.soft, fontSize: 11, whiteSpace: 'nowrap' } }, src),
    h('div', { style: { width: 78, color: accent, fontWeight: 700, textAlign: 'right' } }, `${fmtMoney(u.money)} G`),
    h('div', { style: { width: 72, color: COLOR.soft, textAlign: 'right' } }, fmtNum(u.quantity)),
    h('div', { style: { width: 48, color: COLOR.muted, textAlign: 'right' } }, `${u.txCount}tx`),
  ]);
}

export async function renderTurnoverCard(data: TurnoverCardData, assetBase: string): Promise<Uint8Array> {
  const top = Math.max(data.topBuyers.length, data.topSellers.length, 1);
  const height = Math.max(H, 230 + top * 30 + 40);
  const buyers = data.topBuyers.slice(0, 10);
  const sellers = data.topSellers.slice(0, 10);

  const children: SatoriNode[] = [
    h('div', { style: { position: 'absolute', left: 0, top: 0, width: W, height: 4, background: `linear-gradient(90deg, ${COLOR.cyan}, ${COLOR.pink})` } }),
    h('div', { style: { position: 'absolute', left: 30, top: 24, fontSize: 34, fontWeight: 700, color: COLOR.white } }, `${data.itemName.toUpperCase()} · TURNOVER`),
    h('div', { style: { position: 'absolute', left: 30, top: 62, fontSize: 14, color: COLOR.soft } }, `${data.itemCode} · ${data.windowHours}h · ${data.partial ? 'partial' : 'lengkap'}`),

    statBox('VOLUME', `${fmtMoney(data.totals.money)} G`, `${fmtNum(data.totals.quantity)} item`, 30),
    statBox('TRANSAKSI', fmtNum(data.totals.txCount), `${data.windowHours} jam`, 190),
    statBox('AVG PRICE', `${fmtMoney(data.totals.avgPrice)} G`, 'per item', 350),
    statBox('BUYERS', fmtNum(data.totals.uniqueBuyers), 'unik', 510),
    statBox('SELLERS', fmtNum(data.totals.uniqueSellers), 'unik', 670),

    h('div', { style: { position: 'absolute', left: 30, top: 185, fontSize: 16, fontWeight: 700, color: '#22c55e' } }, 'TOP BUYER'),
    h('div', { style: { position: 'absolute', left: 510, top: 185, fontSize: 16, fontWeight: 700, color: '#ef4444' } }, 'TOP SELLER'),
  ];

  const headerY = 210;
  const colHead = (x: number) => h('div', {
    style: { position: 'absolute', left: x, top: headerY, width: 460, height: 20, display: 'flex', fontSize: 10, color: COLOR.muted },
  }, [
    h('div', { style: { width: 22 } }, '#'),
    h('div', { style: { width: 28 } }, ''),
    h('div', { style: { width: 120 } }, 'USER'),
    h('div', { style: { width: 72 } }, 'SOURCE'),
    h('div', { style: { width: 78, textAlign: 'right' } }, 'GOLD'),
    h('div', { style: { width: 72, textAlign: 'right' } }, 'QTY'),
    h('div', { style: { width: 48, textAlign: 'right' } }, 'TX'),
  ]);
  children.push(colHead(30), colHead(510));

  for (let i = 0; i < 10; i++) {
    const y = 232 + i * 30;
    if (buyers[i]) children.push(await rowNode(buyers[i], i, 30, y, '#22c55e'));
    if (sellers[i]) children.push(await rowNode(sellers[i], i, 510, y, '#ef4444'));
  }

  children.push(h('div', {
    style: { position: 'absolute', left: 30, top: height - 28, fontSize: 11, color: COLOR.footer },
  }, 'sumber : trustme bro :) · WarEra Companion'));

  return renderSatoriPng(
    h('div', {
      style: {
        position: 'relative', width: W, height, display: 'flex', fontFamily: FONT_NAME,
        background: `linear-gradient(135deg, ${COLOR.bgStart} 0%, ${COLOR.bgEnd} 100%)`,
        color: COLOR.white, overflow: 'hidden',
      },
    }, children),
    assetBase,
    W,
    height,
    COLOR.bgEnd,
  );
}