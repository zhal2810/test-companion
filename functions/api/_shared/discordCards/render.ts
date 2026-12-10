// functions/api/_shared/discordCards/render.ts
// Renderer umum kartu Discord 1000x563. Template statis berisi gradient,
// glow bar, divider, 4 box kosong, dan footer. Semua teks di-overlay.

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import '../processShim'; // harus sebelum satori
import * as SatoriMod from 'satori';
import { Resvg } from '@resvg/resvg-js';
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

function pickSatori(mod: any): any {
  if (typeof mod === 'function') return mod;
  if (mod && typeof mod === 'object') {
    if (typeof mod.default === 'function') return mod.default;
    if (typeof mod.default?.default === 'function') return mod.default.default;
    if (typeof mod.satori === 'function') return mod.satori;
  }
  return mod;
}
const satoriFn = pickSatori(SatoriMod as any);
const satori = ((node: any, options: any) => {
  if (typeof satoriFn !== 'function') {
    throw new TypeError(`satori export is not a function (got ${typeof satoriFn})`);
  }
  return satoriFn(node, options);
}) as (node: any, options: any) => Promise<string>;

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

const DEFAULT_ASSETS_DIR = '/opt/era/dist/assets';
const assetCache = new Map<string, Promise<Buffer>>();

function getAssetsDir(): string {
  const dir = typeof process !== 'undefined' ? process.env?.ASSETS_DIR : undefined;
  return (dir || DEFAULT_ASSETS_DIR).replace(/\/$/, '');
}

function loadAsset(filename: string): Promise<Buffer> {
  const filePath = path.join(getAssetsDir(), filename);
  let pending = assetCache.get(filePath);
  if (!pending) {
    pending = readFile(filePath).catch((e) => {
      assetCache.delete(filePath);
      throw e;
    });
    assetCache.set(filePath, pending);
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

/**
 * Deteksi tipe gambar dari magic bytes, bukan dari header Content-Type.
 * media.warera.io kadang menyajikan WebP dengan header image/jpeg; kalau
 * dipercaya, satori mencoba parse sebagai JPEG lalu melempar "Invalid JPEG"
 * dan seluruh kartu gagal dirender.
 */
function sniffImageType(bytes: Uint8Array): string | null {
  const at = (i: number) => bytes[i] ?? -1;
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) return 'image/png';
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 'image/jpeg';
  if (at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x38) return 'image/gif';
  if (
    at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46 &&
    at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50
  ) return 'image/webp';

  // SVG: hanya kalau benar-benar diawali <svg / <?xml ... <svg, bukan HTML error page.
  let i = 0;
  while (i < bytes.length && i < 64 && (bytes[i] === 0xef || bytes[i] === 0xbb || bytes[i] === 0xbf ||
    bytes[i] === 0x20 || bytes[i] === 0x09 || bytes[i] === 0x0a || bytes[i] === 0x0d)) i++;
  const head = new TextDecoder().decode(bytes.subarray(i, Math.min(bytes.length, i + 256))).toLowerCase();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml';
  return null;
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

    const headerType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length === 0) return null;

    // Percayai isi file, bukan header: WebP berlabel image/jpeg bikin satori crash.
    const actualType = sniffImageType(bytes);
    if (!actualType || !ALLOWED_IMAGE_TYPES.has(actualType)) {
      console.log(
        `[DISCORD CARD] avatar skip unsupported bytes (header=${headerType || 'none'}, actual=${actualType || 'unknown'}): ${url.pathname}`,
      );
      return null;
    }

    return dataUrl(actualType, bytes);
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
  _assetBase: string,
  width = CARD_WIDTH,
  height = CARD_HEIGHT,
  background = COLOR.bgEnd,
): Promise<Uint8Array> {
  const font = await loadAsset('special-elite-latin-400-normal.woff');
  const svg = await satori(node as any, {
    width,
    height,
    fonts: [
      { name: FONT_NAME, data: font, weight: 400, style: 'normal' },
      { name: FONT_NAME, data: font, weight: 700, style: 'normal' },
    ],
  });
  if (typeof svg !== 'string') {
    throw new TypeError(`satori returned ${typeof svg} instead of SVG string`);
  }
  return new Resvg(svg, {
    font: { loadSystemFonts: false },
    background,
  }).render().asPng();
}

/** Render PNG 1000x563. Melempar error kalau font/template gagal. */
export async function renderDiscordCard(
  data: DiscordCardData,
  assetBase: string,
): Promise<Uint8Array> {
  const templateBytes = await loadAsset('discord-card-default.png');
  return renderSatoriPng(
    buildCardNode(data, dataUrl('image/png', new Uint8Array(templateBytes))),
    assetBase,
    CARD_WIDTH,
    CARD_HEIGHT,
    COLOR.bgEnd,
  );
}
