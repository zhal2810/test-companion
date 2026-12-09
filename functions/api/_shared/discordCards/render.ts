// functions/api/_shared/discordCards/render.ts
// Renderer umum kartu Discord 1000x563. Template statis berisi gradient,
// glow bar, divider, 4 box kosong, dan footer. Semua teks di-overlay.

import '../processShim'; // harus sebelum satori
import satori from 'satori';
import { initWasm, Resvg } from '@resvg/resvg-wasm';
import { h, type SatoriNode } from '../satoriElements';
import {
  BOX_TEXT_OFFSET,
  CARD_HEIGHT,
  CARD_WIDTH,
  COLOR,
  FONT_NAME,
  LAYOUT,
  ROOT_STYLE,
} from '../profileCardLayout';

export interface DiscordCardSection {
  label: string;
  value: string;
  sub?: string;
  valueFontSize?: number;
}

export interface DiscordCardStatus {
  text: string;
  color?: string;
}

export interface DiscordCardData {
  title: string;
  subtitle?: string;
  status?: DiscordCardStatus;
  /** Data URL avatar. Kalau null, pakai inisial title. */
  avatar?: string | null;
  sections: DiscordCardSection[];
}

const ALLOWED_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/svg+xml',
]);

let wasmReady: Promise<void> | null = null;
const assetCache = new Map<string, Promise<ArrayBuffer>>();

// Node (VPS) membaca file .wasm dari node_modules; Cloudflare memakai import wasm.
async function loadResvgWasm(): Promise<any> {
  if (typeof process !== 'undefined' && process.versions?.node) {
    const { readFileSync } = await import('node:fs');
    const { createRequire } = await import('node:module');
    const bases = [process.argv[1], `${process.cwd()}/server.cjs`].filter(Boolean) as string[];
    let lastError: unknown;
    for (const base of bases) {
      try {
        const req = createRequire(base);
        const wasmPath = req.resolve('@resvg/resvg-wasm/index_bg.wasm');
        return readFileSync(wasmPath);
      } catch (e) {
        lastError = e;
      }
    }
    throw lastError ?? new Error('resvg wasm tidak ditemukan');
  }
  const mod: any = await import('@resvg/resvg-wasm/index_bg.wasm');
  return mod.default ?? mod;
}

const ensureWasm = (): Promise<void> =>
  (wasmReady ??= Promise.resolve()
    .then(loadResvgWasm)
    .then((wasm) => initWasm(wasm))
    .catch((e) => {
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

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function dataUrl(type: string, bytes: Uint8Array): string {
  return `data:${type};base64,${bytesToBase64(bytes)}`;
}

const truncate = (value: string, max: number): string =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;

/** Avatar WarEra server-side di-fetch lalu jadi data URL. WebP dilewati. */
export async function avatarDataUrl(raw: string | undefined): Promise<string | null> {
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
    return bytes.length > 0 ? dataUrl(type, bytes) : null;
  } catch (e) {
    console.log(`[DISCORD CARD] avatar fetch skip: ${(e as any)?.message || e}`);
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

function headerAvatar(avatar: string | null, title: string): SatoriNode {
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

  if (avatar) return h('img', { src: avatar, style: { ...style, objectFit: 'cover' } });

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
      truncate(title || '?', 1).toUpperCase(),
    ),
  );
}

function buildCardNode(data: DiscordCardData, template: string): SatoriNode {
  const boxes = [LAYOUT.boxes.damage, LAYOUT.boxes.wealth, LAYOUT.boxes.weekly, LAYOUT.boxes.affiliation];
  const sections = data.sections.slice(0, boxes.length);

  const children: SatoriNode[] = [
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
    headerAvatar(data.avatar ?? null, data.title),
    overlayText(LAYOUT.name.x, LAYOUT.name.y, truncate(data.title, 24), {
      width: LAYOUT.name.width,
      fontSize: LAYOUT.name.fontSize,
      fontWeight: 700,
      lineHeight: 1.1,
      color: COLOR.white,
    }),
    overlayText(LAYOUT.rank.x, LAYOUT.rank.y, truncate(data.subtitle || '', 44), {
      width: LAYOUT.rank.width,
      fontSize: LAYOUT.rank.fontSize,
      lineHeight: 1.2,
      color: COLOR.soft,
    }),
    overlayText(
      LAYOUT.status.x,
      LAYOUT.status.y,
      truncate(data.status?.text || '', 44),
      {
        width: 700,
        fontSize: LAYOUT.status.fontSize,
        lineHeight: 1.2,
        color: data.status?.color || COLOR.green,
      },
    ),
  ];

  sections.forEach((section, i) => {
    const box = boxes[i];
    const x = box.x + BOX_TEXT_OFFSET.x;
    if (section.label) {
      children.push(
        overlayText(x, box.y + BOX_TEXT_OFFSET.labelTop, truncate(section.label, 28), {
          fontSize: LAYOUT.box.labelFontSize,
          lineHeight: 1.2,
          color: COLOR.muted,
        }),
      );
    }
    children.push(
      overlayText(x, box.y + BOX_TEXT_OFFSET.valueTop, truncate(section.value, 30), {
        fontSize: section.valueFontSize ?? LAYOUT.box.valueFontSize,
        fontWeight: 700,
        lineHeight: 1.15,
        color: COLOR.cyan,
      }),
    );
    if (section.sub) {
      children.push(
        overlayText(x, box.y + BOX_TEXT_OFFSET.subTop, truncate(section.sub, 42), {
          fontSize: LAYOUT.box.subFontSize,
          lineHeight: 1.2,
          color: COLOR.soft,
        }),
      );
    }
  });

  return h('div', { style: ROOT_STYLE }, children);
}

export async function renderSatoriPng(
  node: SatoriNode,
  assetBase: string,
  width = CARD_WIDTH,
  height = CARD_HEIGHT,
  background = COLOR.bgEnd,
): Promise<Uint8Array> {
  await ensureWasm();
  const base = assetBase.replace(/\/$/, '');
  const font = await loadAsset(`${base}/assets/special-elite-latin-400-normal.woff`, 'font/woff');
  const svg = await satori(node as any, {
    width,
    height,
    fonts: [
      { name: FONT_NAME, data: font, weight: 400, style: 'normal' },
      { name: FONT_NAME, data: font, weight: 700, style: 'normal' },
    ],
  });
  return new Resvg(svg, {
    font: { loadSystemFonts: false },
    background,
  }).render().asPng();
}

/** Render PNG 1000x563. Melempar error kalau font/WASM/template gagal. */
export async function renderDiscordCard(
  data: DiscordCardData,
  assetBase: string,
): Promise<Uint8Array> {
  const base = assetBase.replace(/\/$/, '');
  const templateBytes = await loadAsset(`${base}/assets/discord-card-default.png`, 'image/png');
  return renderSatoriPng(
    buildCardNode(data, dataUrl('image/png', new Uint8Array(templateBytes))),
    assetBase,
    CARD_WIDTH,
    CARD_HEIGHT,
    COLOR.bgEnd,
  );
}
