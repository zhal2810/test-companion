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
  countryCode?: string;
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
  title?: string;
  subtitle?: string;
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

function flagUrl(code?: string): string | null {
  const c = String(code || '').trim().toLowerCase();
  if (!/^[a-z]{2}$/.test(c)) return null;
  const iso = c === 'uk' ? 'gb' : c;
  return `https://flagcdn.com/w40/${iso}.png`;
}

async function rowNode(u: TurnoverCardUser, i: number, x: number, y: number, accent: string): Promise<SatoriNode> {
  const userAvatar = await avatarDataUrl(u.avatarUrl);
  const name = clip(u.username || 'Unknown', 13);

  let ownerLabel = 'Pribadi';
  let ownerIcon: SatoriNode | null = null;
  if (u.source === 'mu') {
    ownerLabel = clip(u.sourceName || u.mu || 'MU', 11);
    const muAv = await avatarDataUrl(u.sourceAvatarUrl);
    ownerIcon = muAv
      ? h('img', { src: muAv, style: { width: 18, height: 18, borderRadius: 4, objectFit: 'cover' } })
      : h('div', { style: { width: 18, height: 18, borderRadius: 4, background: 'rgba(255,255,255,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 9, color: COLOR.soft } }, 'M');
  } else if (u.source === 'country') {
    ownerLabel = clip(u.sourceName || u.country || 'Country', 11);
    const fUrl = flagUrl(u.countryCode);
    const fData = fUrl ? await avatarDataUrl(fUrl) : null;
    ownerIcon = fData
      ? h('img', { src: fData, style: { width: 20, height: 14, borderRadius: 2, objectFit: 'cover' } })
      : h('div', { style: { width: 20, height: 14, borderRadius: 2, background: 'rgba(255,255,255,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 8, color: COLOR.soft } }, (u.countryCode || '?').slice(0, 2));
  }

  const avatarEl = userAvatar
    ? h('img', { src: userAvatar, style: { width: 22, height: 22, borderRadius: 6, objectFit: 'cover' } })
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
    h('div', { style: { width: 108, color: COLOR.white, whiteSpace: 'nowrap' } }, name),
    h('div', { style: { width: 100, display: 'flex', alignItems: 'center', gap: 4, color: COLOR.soft, fontSize: 11, whiteSpace: 'nowrap' } }, [
      ...(ownerIcon ? [ownerIcon] : []),
      h('span', { style: { whiteSpace: 'nowrap' } }, ownerLabel),
    ]),
    h('div', { style: { width: 74, color: accent, fontWeight: 700, textAlign: 'right' } }, `${fmtMoney(u.money)} G`),
    h('div', { style: { width: 68, color: COLOR.soft, textAlign: 'right' } }, fmtNum(u.quantity)),
    h('div', { style: { width: 44, color: COLOR.muted, textAlign: 'right' } }, `${u.txCount}tx`),
  ]);
}

export async function renderTurnoverCard(data: TurnoverCardData, assetBase: string): Promise<Uint8Array> {
  const top = Math.max(data.topBuyers.length, data.topSellers.length, 1);
  const height = Math.max(H, 230 + top * 30 + 40);
  const buyers = data.topBuyers.slice(0, 10);
  const sellers = data.topSellers.slice(0, 10);

  const children: SatoriNode[] = [
    h('div', { style: { position: 'absolute', left: 0, top: 0, width: W, height: 4, background: `linear-gradient(90deg, ${COLOR.cyan}, ${COLOR.pink})` } }),
    h('div', { style: { position: 'absolute', left: 30, top: 24, fontSize: 34, fontWeight: 700, color: COLOR.white } }, data.title || `${data.itemName.toUpperCase()} · TURNOVER`),
    h('div', { style: { position: 'absolute', left: 30, top: 62, fontSize: 14, color: COLOR.soft } }, data.subtitle || `${data.itemCode} · ${data.windowHours}h · ${data.partial ? 'partial' : 'lengkap'}`),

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
    h('div', { style: { width: 108 } }, 'USER'),
    h('div', { style: { width: 100 } }, 'MILIK'),
    h('div', { style: { width: 74, textAlign: 'right' } }, 'GOLD'),
    h('div', { style: { width: 68, textAlign: 'right' } }, 'QTY'),
    h('div', { style: { width: 44, textAlign: 'right' } }, 'TX'),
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