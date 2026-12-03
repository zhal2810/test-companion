// functions/api/_shared/profileCard.ts
// Adapter kartu /profil ke renderer khusus profile-v2.
// Layout ini berdiri sendiri supaya kartu Discord lain tidak ikut berubah.

import { fmtCompact } from './discordFormat';
import { COLOR, ROOT_STYLE } from './profileCardLayout';
import { h, type SatoriNode } from './satoriElements';

export interface ProfileCardData {
  username: string;
  avatarUrl?: string;
  rankName?: string;
  level?: number;
  prestigeLevel?: number;
  isActive?: boolean;
  damages: number;
  wealth: number;
  rankDamages: number;
  rankWealth: number;
  weeklyDamages: number;
  rankWeeklyDamages: number;
  countryName?: string;
  muName?: string;
  partyName?: string;
  /** 0–100, progres dari ambang rank saat ini ke ambang rank berikutnya. */
  progress?: number;
  /** Delta nilai live vs snapshot H-1 (D1). */
  valueDeltas?: { damages?: number | null; wealth?: number | null; weeklyDamages?: number | null };
  /** Delta rank: rank(H-1) − rank(live) dari rankingSnapshot.getHistory. */
  rankArrows?: { damages?: number | null; wealth?: number | null; weeklyDamages?: number | null };
  tiers?: { damages?: string; wealth?: string; weeklyDamages?: string };
  damageToday?: { total?: number; top?: Array<{ name?: string; damage?: number }> };
  wealthBreakdown?: {
    companies?: number;
    items?: number;
    money?: number;
    equipments?: number;
    weapons?: number;
  };
  baselineDate?: string | null;
}

const CARD_WIDTH = 1000;
const CARD_HEIGHT = 563;

const finite = (n: unknown): number | null => {
  const v = Number(n);
  return Number.isFinite(v) ? v : null;
};

const compact = (n: unknown): string => {
  const v = finite(n);
  return v === null ? '—' : fmtCompact(v);
};

const signedCompact = (n: unknown): string => {
  const v = finite(n);
  if (v === null) return '±0';
  const sign = v > 0 ? '+' : v < 0 ? '−' : '±';
  return `${sign}${fmtCompact(Math.abs(v))}`;
};

const signedMoney = (n: unknown): string => {
  const v = finite(n);
  if (v === null || Math.abs(v) < 0.005) return '±0';
  const sign = v > 0 ? '+' : '−';
  return `${sign}${Math.abs(v).toLocaleString('id-ID', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
};

const TREND_COLOR = {
  up: COLOR.green,
  down: COLOR.pink,
  flat: COLOR.muted,
} as const;

const TIER_COLOR: Record<string, string> = {
  bronze: '#d9a066',
  silver: '#d7dde5',
  gold: '#fbbf24',
  platinum: '#34d399',
  diamond: '#38bdf8',
  master: '#c084fc',
};

const trendColor = (n: unknown): string => {
  const v = finite(n);
  return v === null || v === 0 ? TREND_COLOR.flat : v > 0 ? TREND_COLOR.up : TREND_COLOR.down;
};

const tierColor = (tier: unknown): string =>
  TIER_COLOR[String(tier || '').toLowerCase()] || COLOR.soft;

const truncate = (value: string, max: number): string =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;

/** Font kartu tidak punya glyph ⬆/⬇/★/●, jadi pakai SVG + div. */
const trendIcon = (x: number, y: number, value: unknown): SatoriNode => {
  const v = finite(value);
  const color = trendColor(v);
  if (v === null || v === 0) {
    return h('div', {
      style: {
        position: 'absolute',
        left: x + 3,
        top: y + 5,
        width: 8,
        height: 8,
        borderRadius: '50%',
        background: color,
      },
    });
  }
  return h(
    'svg',
    {
      width: 14,
      height: 14,
      viewBox: '0 0 16 16',
      style: { position: 'absolute', left: x, top: y },
    },
    h('path', {
      d: v > 0 ? 'M8 1 L15 14 L1 14 Z' : 'M8 15 L1 2 L15 2 Z',
      fill: color,
    }),
  );
};

const starIcon = (x: number, y: number, size = 14): SatoriNode =>
  h(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      style: { position: 'absolute', left: x, top: y },
    },
    h('path', {
      d: 'M12 2 L15 9 L22 9 L16.5 13.5 L18.5 21 L12 16.5 L5.5 21 L7.5 13.5 L2 9 L9 9 Z',
      fill: '#fbbf24',
    }),
  );

const rankLabel = (x: number, y: number, value: string): SatoriNode[] => {
  const match = value.match(/^(\d+)\s*★\s*(.+)$/);
  if (!match) {
    return [line(x, y, truncate(value, 28), { fontSize: 17, color: COLOR.soft })];
  }
  const count = Math.min(5, Math.max(0, Number(match[1]) || 0));
  const nodes: SatoriNode[] = [line(x, y, match[1], { fontSize: 17, color: COLOR.soft })];
  for (let i = 0; i < count; i += 1) nodes.push(starIcon(x + 14 + i * 16, y + 1, 14));
  nodes.push(line(x + 14 + count * 16 + 6, y, truncate(match[2], 24), {
    fontSize: 17,
    color: COLOR.soft,
  }));
  return nodes;
};

const line = (
  x: number,
  y: number,
  value: string,
  style: Record<string, any> = {},
): SatoriNode =>
  h(
    'div',
    {
      style: {
        position: 'absolute',
        left: x,
        top: y,
        whiteSpace: 'pre',
        ...style,
      },
    },
    value,
  );

const panel = (x: number, y: number, width: number, height: number): SatoriNode =>
  h('div', {
    style: {
      position: 'absolute',
      left: x,
      top: y,
      width,
      height,
      boxSizing: 'border-box',
      borderRadius: 12,
      background: 'rgba(255,255,255,0.05)',
      border: '1px solid rgba(0,247,255,0.35)',
    },
  });

const TOP_X = [40, 274, 508, 742];
const TOP_W = 218;
const TOP_Y = 200;
const TOP_H = 118;
const BLOCK_X = [40, 508];
const BLOCK_W = 452;
const BLOCK_Y = 352;
const BLOCK_H = 130;

export function buildProfileCardNode(
  data: ProfileCardData,
  avatar: string | null,
): SatoriNode {
  const progress = Math.min(100, Math.max(0, finite(data.progress) ?? 0));
  const statusColor = data.isActive ? COLOR.green : COLOR.muted;
  const statusText = data.isActive ? 'ACTIVE' : 'INACTIVE';

  const topCards = [
    {
      label: 'DAMAGE',
      value: `${compact(data.damages)} (${signedCompact(data.valueDeltas?.damages)})`,
      trend: data.rankArrows?.damages,
      tier: data.tiers?.damages,
      note: '',
    },
    {
      label: 'WEALTH',
      value: `${compact(data.wealth)} (${signedMoney(data.valueDeltas?.wealth)})`,
      trend: data.rankArrows?.wealth,
      tier: data.tiers?.wealth,
      note: '',
    },
    {
      label: 'WEEKLY DAMAGE',
      value: `${compact(data.weeklyDamages)} (${signedCompact(data.valueDeltas?.weeklyDamages)})`,
      trend: data.rankArrows?.weeklyDamages,
      tier: data.tiers?.weeklyDamages,
      note: '',
    },
    {
      label: 'DAMAGE HARI INI',
      value: compact(data.damageToday?.total ?? 0),
      sub: data.damageToday?.top?.[0]
        ? `${truncate(data.damageToday.top[0].name || '—', 20)} ${compact(data.damageToday.top[0].damage)}`
        : '—',
      note: data.damageToday?.top?.[1]
        ? `${truncate(data.damageToday.top[1].name || '—', 20)} ${compact(data.damageToday.top[1].damage)}`
        : '',
    },
  ];

  const affiliationLines = [
    `country : ${truncate(data.countryName || '—', 26)}`,
    `mu      : ${truncate(data.muName || '—', 24)}`,
    `party   : ${truncate(data.partyName || '—', 24)}`,
  ];
  const w = data.wealthBreakdown || {};
  const wealthLines = [
    ['Companies', w.companies],
    ['Items', w.items],
    ['Money', w.money],
    ['Equipments', w.equipments],
    ['Weapons', w.weapons],
  ].map(([label, value]) => `${String(label).padEnd(11, ' ')}: ${compact(value)}`);

  const children: SatoriNode[] = [
    h('div', {
      style: {
        position: 'absolute',
        left: 0,
        top: 0,
        width: CARD_WIDTH,
        height: 4,
        background: `linear-gradient(90deg, ${COLOR.pink} 0%, ${COLOR.cyan} 100%)`,
      },
    }),
    ...(avatar
      ? [
          h('img', {
            src: avatar,
            style: {
              position: 'absolute',
              left: 40,
              top: 34,
              width: 132,
              height: 132,
              borderRadius: 12,
              border: `3px solid ${COLOR.pink}`,
              objectFit: 'cover',
            },
          }),
        ]
      : []),
    line(40, 34, truncate((data.username || '?').charAt(0).toUpperCase(), 1), {
      display: avatar ? 'none' : 'flex',
      width: 132,
      height: 132,
      borderRadius: 12,
      border: `3px solid ${COLOR.pink}`,
      background: `linear-gradient(135deg, ${COLOR.pink} 0%, #3b0764 100%)`,
      fontSize: 64,
      fontWeight: 700,
      color: COLOR.white,
      textAlign: 'center',
    }),
    line(196, 44, `USERNAME : ${truncate(data.username || '—', 24)}`, {
      fontSize: 18,
      fontWeight: 700,
      color: COLOR.white,
    }),
    line(196, 74, `LEVEL    : ${finite(data.level) ?? 0}`, {
      fontSize: 17,
      color: COLOR.soft,
    }),
    line(196, 102, 'RANK     :', { fontSize: 17, color: COLOR.soft }),
    ...rankLabel(292, 102, data.rankName || 'Initiate'),
    h('div', {
      style: {
        position: 'absolute',
        left: 196,
        top: 136,
        width: 420,
        height: 10,
        borderRadius: 5,
        background: 'rgba(148,163,184,0.25)',
      },
    }),
    h('div', {
      style: {
        position: 'absolute',
        left: 196,
        top: 136,
        width: Math.round((420 * progress) / 100),
        height: 10,
        borderRadius: 5,
        background: COLOR.cyan,
      },
    }),
    h('div', {
      style: {
        position: 'absolute',
        left: 197,
        top: 163,
        width: 8,
        height: 8,
        borderRadius: '50%',
        background: statusColor,
      },
    }),
    line(212, 156, statusText, { fontSize: 15, color: statusColor }),
    h('div', {
      style: {
        position: 'absolute',
        left: 40,
        top: 184,
        width: 920,
        height: 1,
        background: 'rgba(0,247,255,0.25)',
      },
    }),
  ];

  TOP_X.forEach((x, i) => children.push(panel(x, TOP_Y, TOP_W, TOP_H)));
  BLOCK_X.forEach((x) => children.push(panel(x, BLOCK_Y, BLOCK_W, BLOCK_H)));

  children.push(
    h('div', {
      style: {
        position: 'absolute',
        left: 40,
        top: 340,
        width: 920,
        height: 1,
        background: 'rgba(0,247,255,0.25)',
      },
    }),
  );

  topCards.forEach((card, i) => {
    const x = TOP_X[i] + 14;
    children.push(line(x, TOP_Y + 12, truncate(card.label, 22), {
      width: TOP_W - 28,
      fontSize: 12,
      color: COLOR.muted,
    }));
    children.push(line(x, TOP_Y + 36, truncate(card.value, 22), {
      width: TOP_W - 28,
      fontSize: 19,
      fontWeight: 700,
      color: COLOR.cyan,
    }));
    if ('trend' in card) {
      children.push(trendIcon(x, TOP_Y + 66, card.trend));
      children.push(line(x + 20, TOP_Y + 68, truncate(String(card.tier || '—').toUpperCase(), 22), {
        width: TOP_W - 46,
        fontSize: 13,
        fontWeight: 700,
        color: tierColor(card.tier),
      }));
    } else {
      children.push(line(x, TOP_Y + 68, truncate(card.sub, 24), {
        width: TOP_W - 28,
        fontSize: 13,
        color: COLOR.soft,
      }));
    }
    if (card.note) {
      children.push(line(x, TOP_Y + 88, truncate(card.note, 24), {
        width: TOP_W - 28,
        fontSize: 12,
        color: COLOR.soft,
      }));
    }
  });

  children.push(line(BLOCK_X[0] + 16, BLOCK_Y + 12, 'AFFILIATION', {
    fontSize: 13,
    color: COLOR.muted,
  }));
  affiliationLines.forEach((value, i) => {
    children.push(line(BLOCK_X[0] + 16, BLOCK_Y + 38 + i * 19, value, {
      width: BLOCK_W - 32,
      fontSize: 13,
      color: COLOR.soft,
    }));
  });

  children.push(line(BLOCK_X[1] + 16, BLOCK_Y + 12, 'WEALTH', {
    fontSize: 13,
    color: COLOR.muted,
  }));
  wealthLines.forEach((value, i) => {
    children.push(line(BLOCK_X[1] + 16, BLOCK_Y + 38 + i * 17, value, {
      width: BLOCK_W - 32,
      fontSize: 13,
      color: COLOR.soft,
    }));
  });

  children.push(
    line(40, 518, `baseline ${data.baselineDate || '—'}`, {
      fontSize: 12,
      color: COLOR.footer,
      letterSpacing: 2,
    }),
  );

  return h('div', { style: ROOT_STYLE }, children);
}

export async function renderProfileCard(
  data: ProfileCardData,
  assetBase: string,
): Promise<Uint8Array> {
  const { avatarDataUrl, renderSatoriPng } = await import('./discordCards/render');
  const avatar = await avatarDataUrl(data.avatarUrl);
  return renderSatoriPng(
    buildProfileCardNode(data, avatar),
    assetBase,
    CARD_WIDTH,
    CARD_HEIGHT,
    COLOR.bgEnd,
  );
}
