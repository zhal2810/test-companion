// functions/api/_shared/profileCard.ts
// Render kartu profil Discord 1000x563 dengan Satori + resvg-wasm.
// Background statis dibakar jadi PNG; overlay dinamis pakai koordinat dari
// profileCardLayout.ts (sama dengan generator background).

import './processShim'; // harus sebelum satori
import satori from 'satori';
import { initWasm, Resvg } from '@resvg/resvg-wasm';
import resvgWasm from '@resvg/resvg-wasm/index_bg.wasm';
import { h, type SatoriNode } from './satoriElements';
import {
  AFFILIATION_OFFSET,
  BOX_TEXT_OFFSET,
  CARD_HEIGHT,
  CARD_WIDTH,
  COLOR,
  FONT_NAME,
  LAYOUT,
  ROOT_STYLE,
} from './profileCardLayout';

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
}

const ALLOWED_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/svg+xml',
]);

let wasmReady: Promise<void> | null = null;
const assetCache = new Map<string, Promise<ArrayBuffer>>();

const ensureWasm = (): Promise<void> =>
  (wasmReady ??= initWasm(resvgWasm).catch((e) => {
    wasmReady = null;
    throw e;
  }));

function loadAsset(url: string, accept: string): Promise<ArrayBuffer> {
  let pending = assetCache.get(url);
  if (!pending) {
    pending = fetch(url, { headers: { Accept: accept } })
      .then((res) => {
        if (!res.ok) throw new Error(`asset HTTP ${res.status}: ${url}`);
        return res.arrayBuffer();
      })
      .catch((e) => {
        assetCache.delete(url);
        throw e;
      });
    assetCache.set(url, pending);
  }
  return pending;
}

const nl = (n: number | undefined): string =>
  typeof n === 'number' && Number.isFinite(n)
    ? Math.round(n).toLocaleString('id-ID')
    : '—';

const money = (n: number | undefined): string =>
  typeof n === 'number' && Number.isFinite(n)
    ? `${n.toLocaleString('id-ID', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })} G`
    : '—';

const truncate = (value: string, max: number): string =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** Avatar WarEra server-side di-fetch lalu jadi data URL. WebP dilewati (Satori tidak dukung). */
async function avatarDataUrl(raw: string | undefined): Promise<string | null> {
  if (!raw || !raw.startsWith('https://')) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:') return null;
    if (url.hostname !== 'media.warera.io' || !url.pathname.startsWith('/avatars/')) return null;

    const res = await fetch(url.toString(), {
      headers: {
        Accept: 'image/png,image/jpeg,image/gif,image/svg+xml',
        Origin: 'https://app.warera.io',
        Referer: 'https://app.warera.io/',
        'User-Agent': 'Mozilla/5.0 (compatible; WarEraProfileBot/1.0)',
      },
    });
    if (!res.ok) return null;

    const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!ALLOWED_IMAGE_TYPES.has(type)) return null;

    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!bytes.length) return null;
    return `data:${type};base64,${bytesToBase64(bytes)}`;
  } catch (e) {
    console.log(`[PROFILE CARD] avatar fetch skip: ${(e as any)?.message || e}`);
    return null;
  }
}

function overlayText(
  x: number,
  y: number,
  value: string,
  style: Record<string, any>,
): SatoriNode {
  return h(
    'div',
    {
      style: {
        position: 'absolute',
        left: x,
        top: y,
        width: LAYOUT.box.width - LAYOUT.box.paddingX * 2,
        whiteSpace: 'nowrap',
        ...style,
      },
    },
    value,
  );
}

function avatarNode(data: ProfileCardData, avatar: string | null): SatoriNode {
  const a = LAYOUT.avatar;
  const style = {
    position: 'absolute',
    left: a.x,
    top: a.y,
    width: a.width,
    height: a.height,
    borderRadius: 12,
    border: `${a.borderWidth}px solid ${COLOR.pink}`,
  };

  if (avatar) {
    return h('img', { src: avatar, style: { ...style, objectFit: 'cover' } });
  }

  return h(
    'div',
    {
      style: {
        ...style,
        boxSizing: 'border-box',
        background: `linear-gradient(135deg, ${COLOR.pink} 0%, #3b0764 100%)`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      },
    },
    h(
      'div',
      { style: { fontSize: 72, fontWeight: 700, color: COLOR.white } },
      truncate(data.username || '?', 1).toUpperCase(),
    ),
  );
}

function buildCardNode(
  data: ProfileCardData,
  avatar: string | null,
  template: string,
): SatoriNode {
  const levelText = `L${nl(data.level ?? 0)}${Number(data.prestigeLevel) > 0 ? ` · P${data.prestigeLevel}` : ''}`;
  const status = data.isActive ? 'ACTIVE' : 'INACTIVE';
  const { boxes } = LAYOUT;

  const damageX = boxes.damage.x + BOX_TEXT_OFFSET.x;
  const wealthX = boxes.wealth.x + BOX_TEXT_OFFSET.x;
  const weeklyX = boxes.weekly.x + BOX_TEXT_OFFSET.x;
  const affiliationX = boxes.affiliation.x + AFFILIATION_OFFSET.x;

  return h(
    'div',
    { style: ROOT_STYLE },
    h('img', {
      src: template,
      style: {
        position: 'absolute',
        left: 0,
        top: 0,
        width: CARD_WIDTH,
        height: CARD_HEIGHT,
      },
    }),
    avatarNode(data, avatar),
    overlayText(
      LAYOUT.name.x,
      LAYOUT.name.y,
      truncate((data.username || 'Unknown').toUpperCase(), 20),
      {
        width: LAYOUT.name.width,
        fontSize: LAYOUT.name.fontSize,
        fontWeight: 700,
        lineHeight: 1.1,
        color: COLOR.white,
      },
    ),
    overlayText(
      LAYOUT.rank.x,
      LAYOUT.rank.y,
      truncate(`${data.rankName || 'Initiate'} · ${levelText}`, 42),
      {
        width: LAYOUT.rank.width,
        fontSize: LAYOUT.rank.fontSize,
        lineHeight: 1.2,
        color: COLOR.soft,
      },
    ),
    overlayText(LAYOUT.status.x, LAYOUT.status.y, `STATUS  ${status}`, {
      width: 400,
      fontSize: LAYOUT.status.fontSize,
      lineHeight: 1.2,
      color: data.isActive ? COLOR.green : COLOR.muted,
    }),
    overlayText(damageX, boxes.damage.y + BOX_TEXT_OFFSET.valueTop, nl(data.damages), {
      fontSize: LAYOUT.box.valueFontSize,
      fontWeight: 700,
      lineHeight: 1.15,
      color: COLOR.cyan,
    }),
    overlayText(damageX, boxes.damage.y + BOX_TEXT_OFFSET.subTop, `RANK #${nl(data.rankDamages)}`, {
      fontSize: LAYOUT.box.subFontSize,
      lineHeight: 1.2,
      color: COLOR.soft,
    }),
    overlayText(wealthX, boxes.wealth.y + BOX_TEXT_OFFSET.valueTop, money(data.wealth), {
      fontSize: LAYOUT.box.valueFontSize,
      fontWeight: 700,
      lineHeight: 1.15,
      color: COLOR.cyan,
    }),
    overlayText(wealthX, boxes.wealth.y + BOX_TEXT_OFFSET.subTop, `RANK #${nl(data.rankWealth)}`, {
      fontSize: LAYOUT.box.subFontSize,
      lineHeight: 1.2,
      color: COLOR.soft,
    }),
    overlayText(weeklyX, boxes.weekly.y + BOX_TEXT_OFFSET.valueTop, nl(data.weeklyDamages), {
      fontSize: LAYOUT.box.valueFontSize,
      fontWeight: 700,
      lineHeight: 1.15,
      color: COLOR.cyan,
    }),
    overlayText(
      weeklyX,
      boxes.weekly.y + BOX_TEXT_OFFSET.subTop,
      `WEEK #${nl(data.rankWeeklyDamages)} · GLOBAL #${nl(data.rankDamages)}`,
      {
        fontSize: LAYOUT.box.subFontSize,
        lineHeight: 1.2,
        color: COLOR.soft,
      },
    ),
    overlayText(
      affiliationX,
      boxes.affiliation.y + AFFILIATION_OFFSET.countryTop,
      truncate(data.countryName || '—', 28),
      {
        fontSize: LAYOUT.box.affiliationValueFontSize,
        fontWeight: 700,
        lineHeight: 1.2,
        color: COLOR.cyan,
      },
    ),
    overlayText(
      affiliationX,
      boxes.affiliation.y + AFFILIATION_OFFSET.muTop,
      `MU: ${truncate(data.muName || '—', 26)}`,
      {
        fontSize: LAYOUT.box.affiliationSubFontSize,
        lineHeight: 1.2,
        color: COLOR.soft,
      },
    ),
    overlayText(
      affiliationX,
      boxes.affiliation.y + AFFILIATION_OFFSET.partyTop,
      `PARTY: ${truncate(data.partyName || '—', 26)}`,
      {
        fontSize: LAYOUT.box.affiliationSubFontSize,
        lineHeight: 1.2,
        color: COLOR.soft,
      },
    ),
  );
}

/** Render PNG 1000x563. Melempar error kalau font/WASM/template/avatar gagal. */
export async function renderProfileCard(data: ProfileCardData, assetBase: string): Promise<Uint8Array> {
  await ensureWasm();

  const base = assetBase.replace(/\/$/, '');
  const [font, templateBytes, avatar] = await Promise.all([
    loadAsset(`${base}/assets/special-elite-latin-400-normal.woff`, 'font/woff'),
    loadAsset(`${base}/assets/profile-card-default.png`, 'image/png'),
    avatarDataUrl(data.avatarUrl),
  ]);

  const template = `data:image/png;base64,${bytesToBase64(new Uint8Array(templateBytes))}`;
  const svg = await satori(buildCardNode(data, avatar, template) as any, {
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    fonts: [
      { name: FONT_NAME, data: font, weight: 400, style: 'normal' },
      { name: FONT_NAME, data: font, weight: 700, style: 'normal' },
    ],
  });

  return new Resvg(svg, {
    font: { loadSystemFonts: false },
    background: COLOR.bgEnd,
  }).render().asPng();
}
