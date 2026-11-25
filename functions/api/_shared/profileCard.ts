// functions/api/_shared/profileCard.ts
// Render kartu profil Discord 1000x563 dengan Satori + resvg-wasm.
// Semua posisi pakai koordinat tetap (absolute), bukan config chart/datalabel.

import './processShim'; // harus sebelum satori
import satori from 'satori';
import { initWasm, Resvg } from '@resvg/resvg-wasm';
import resvgWasm from '@resvg/resvg-wasm/index_bg.wasm';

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

const CARD_WIDTH = 1000;
const CARD_HEIGHT = 563;
const FONT_NAME = 'Card';
const ALLOWED_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/svg+xml',
]);

let wasmReady: Promise<void> | null = null;
const fontCache = new Map<string, Promise<ArrayBuffer>>();

const ensureWasm = (): Promise<void> =>
  (wasmReady ??= initWasm(resvgWasm).catch((e) => {
    wasmReady = null;
    throw e;
  }));

function loadFont(url: string): Promise<ArrayBuffer> {
  let pending = fontCache.get(url);
  if (!pending) {
    pending = fetch(url, { headers: { Accept: 'font/woff' } })
      .then((res) => {
        if (!res.ok) throw new Error(`font HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .catch((e) => {
        fontCache.delete(url);
        throw e;
      });
    fontCache.set(url, pending);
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

// Objek elemen plain. Jangan pakai React.createElement (React 19 bikin Satori error).
type SatoriNode = Record<string, any>;
function h(type: string, props: Record<string, any> | null, ...children: any[]): SatoriNode {
  const flat = children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false);
  // Satori menganggap children array sebagai "more than one child", jadi array
  // hanya dipakai kalau benar-benar > 1 node.
  const normalized = flat.length === 0 ? undefined : flat.length === 1 ? flat[0] : flat;
  return {
    type,
    props: {
      ...(props || {}),
      ...(normalized === undefined ? {} : { children: normalized }),
    },
  };
}

function box(x: number, y: number, label: string, value: string, sub: string): SatoriNode {
  return h(
    'div',
    {
      style: {
        position: 'absolute',
        left: x,
        top: y,
        width: 440,
        height: 110,
        boxSizing: 'border-box',
        padding: '14px 20px',
        borderRadius: 12,
        background: 'rgba(255,255,255,0.05)',
        border: '1px solid rgba(0,247,255,0.35)',
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
      },
    },
    h('div', { style: { fontSize: 16, color: '#94a3b8', lineHeight: 1.2 } }, label),
    h('div', {
      style: { fontSize: 28, fontWeight: 700, color: '#00f7ff', lineHeight: 1.15, whiteSpace: 'nowrap' },
    }, value),
    h('div', { style: { fontSize: 15, color: '#cbd5e1', lineHeight: 1.2 } }, sub),
  );
}

function affiliationBox(x: number, y: number, country: string, mu: string, party: string): SatoriNode {
  return h(
    'div',
    {
      style: {
        position: 'absolute',
        left: x,
        top: y,
        width: 440,
        height: 110,
        boxSizing: 'border-box',
        padding: '14px 20px',
        borderRadius: 12,
        background: 'rgba(255,255,255,0.05)',
        border: '1px solid rgba(0,247,255,0.35)',
        display: 'flex',
        flexDirection: 'column',
        gap: 3,
      },
    },
    h('div', { style: { fontSize: 14, color: '#94a3b8', lineHeight: 1.2 } }, 'AFFILIATION'),
    h('div', {
      style: { fontSize: 22, fontWeight: 700, color: '#00f7ff', lineHeight: 1.2, whiteSpace: 'nowrap' },
    }, country),
    h('div', { style: { fontSize: 14, color: '#cbd5e1', lineHeight: 1.2 } }, `MU: ${mu}`),
    h('div', { style: { fontSize: 14, color: '#cbd5e1', lineHeight: 1.2 } }, `PARTY: ${party}`),
  );
}

function buildCardNode(data: ProfileCardData, avatar: string | null): SatoriNode {
  const initial = truncate(data.username || '?', 1).toUpperCase();
  const levelText = `L${nl(data.level ?? 0)}${Number(data.prestigeLevel) > 0 ? ` · P${data.prestigeLevel}` : ''}`;
  const status = data.isActive ? 'ACTIVE' : 'INACTIVE';

  const avatarNode = avatar
    ? h('img', {
        src: avatar,
        style: {
          position: 'absolute',
          left: 40,
          top: 40,
          width: 160,
          height: 160,
          borderRadius: 12,
          border: '3px solid #ff007f',
          objectFit: 'cover',
        },
      })
    : h(
        'div',
        {
          style: {
            position: 'absolute',
            left: 40,
            top: 40,
            width: 160,
            height: 160,
            borderRadius: 12,
            border: '3px solid #ff007f',
            background: 'linear-gradient(135deg, #ff007f 0%, #3b0764 100%)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          },
        },
        h('div', { style: { fontSize: 72, fontWeight: 700, color: '#fff' } }, initial),
      );

  return h(
    'div',
    {
      style: {
        position: 'relative',
        width: CARD_WIDTH,
        height: CARD_HEIGHT,
        overflow: 'hidden',
        display: 'flex',
        color: '#fff',
        fontFamily: FONT_NAME,
        background: 'linear-gradient(135deg, #1a0b2e 0%, #090a0f 100%)',
        border: '1px solid rgba(0,247,255,0.25)',
        boxSizing: 'border-box',
      },
    },
    h('div', {
      style: {
        position: 'absolute',
        left: 0,
        top: 0,
        width: CARD_WIDTH,
        height: 4,
        background: 'linear-gradient(90deg, #ff007f 0%, #00f7ff 100%)',
      },
    }),
    avatarNode,
    h(
      'div',
      {
        style: {
          position: 'absolute',
          left: 224,
          top: 58,
          width: 736,
          fontSize: 42,
          fontWeight: 700,
          lineHeight: 1.1,
          color: '#ffffff',
          whiteSpace: 'nowrap',
        },
      },
      truncate((data.username || 'Unknown').toUpperCase(), 20),
    ),
    h(
      'div',
      {
        style: {
          position: 'absolute',
          left: 226,
          top: 116,
          width: 734,
          fontSize: 22,
          lineHeight: 1.2,
          color: '#cbd5e1',
          whiteSpace: 'nowrap',
        },
      },
      truncate(`${data.rankName || 'Initiate'} · ${levelText}`, 42),
    ),
    h(
      'div',
      {
        style: {
          position: 'absolute',
          left: 226,
          top: 152,
          fontSize: 15,
          lineHeight: 1.2,
          color: data.isActive ? '#22c55e' : '#94a3b8',
        },
      },
      `STATUS  ${status}`,
    ),
    h('div', {
      style: {
        position: 'absolute',
        left: 40,
        top: 222,
        width: 920,
        height: 1,
        background: 'rgba(0,247,255,0.25)',
      },
    }),
    box(40, 250, 'DAMAGE', nl(data.damages), `RANK #${nl(data.rankDamages)}`),
    box(504, 250, 'WEALTH', money(data.wealth), `RANK #${nl(data.rankWealth)}`),
    box(
      40,
      380,
      'WEEKLY DAMAGE',
      nl(data.weeklyDamages),
      `WEEK #${nl(data.rankWeeklyDamages)} · GLOBAL #${nl(data.rankDamages)}`,
    ),
    affiliationBox(
      504,
      380,
      truncate(data.countryName || '—', 28),
      truncate(data.muName || '—', 26),
      truncate(data.partyName || '—', 26),
    ),
    h(
      'div',
      {
        style: {
          position: 'absolute',
          left: 40,
          top: 522,
          fontSize: 13,
          color: '#64748b',
          letterSpacing: 3,
        },
      },
      'WARERA  /  PROFILE INTEL',
    ),
  );
}

/** Render PNG 1000x563. Melempar error kalau font/WASM/avatar gagal. */
export async function renderProfileCard(data: ProfileCardData, assetBase: string): Promise<Uint8Array> {
  await ensureWasm();

  const fontUrl = `${assetBase.replace(/\/$/, '')}/assets/special-elite-latin-400-normal.woff`;
  const [font, avatar] = await Promise.all([loadFont(fontUrl), avatarDataUrl(data.avatarUrl)]);

  const svg = await satori(buildCardNode(data, avatar) as any, {
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    fonts: [
      { name: FONT_NAME, data: font, weight: 400, style: 'normal' },
      { name: FONT_NAME, data: font, weight: 700, style: 'normal' },
    ],
  });

  const rendered = new Resvg(svg, {
    font: { loadSystemFonts: false },
    background: '#090a0f',
  }).render();
  return rendered.asPng();
}
