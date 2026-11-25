// Generate background kartu Discord umum (tanpa data dinamis).
// Jalankan: npm run generate:card-bg

import fs from 'node:fs';
import path from 'node:path';
import satori from 'satori';
import { initWasm, Resvg } from '@resvg/resvg-wasm';
import { h } from '../functions/api/_shared/satoriElements';
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  COLOR,
  FONT_NAME,
  LAYOUT,
  ROOT_STYLE,
  boxStyle,
} from '../functions/api/_shared/profileCardLayout';

const root = process.cwd();
const fontPath = path.join(root, 'public/assets/special-elite-latin-400-normal.woff');
const wasmPath = path.join(root, 'node_modules/@resvg/resvg-wasm/index_bg.wasm');
const outputPath = path.join(root, 'public/assets/discord-card-default.png');

function backgroundNode() {
  const { boxes } = LAYOUT;

  return h(
    'div',
    { style: ROOT_STYLE },
    h('div', {
      style: {
        position: 'absolute',
        left: LAYOUT.glow.x,
        top: LAYOUT.glow.y,
        width: LAYOUT.glow.width,
        height: LAYOUT.glow.height,
        background: `linear-gradient(90deg, ${COLOR.pink} 0%, ${COLOR.cyan} 100%)`,
      },
    }),
    h('div', {
      style: {
        position: 'absolute',
        left: LAYOUT.divider.x,
        top: LAYOUT.divider.y,
        width: LAYOUT.divider.width,
        height: LAYOUT.divider.height,
        background: 'rgba(0,247,255,0.25)',
      },
    }),
    h('div', boxStyle(boxes.damage.x, boxes.damage.y), ''),
    h('div', boxStyle(boxes.wealth.x, boxes.wealth.y), ''),
    h('div', boxStyle(boxes.weekly.x, boxes.weekly.y), ''),
    h('div', boxStyle(boxes.affiliation.x, boxes.affiliation.y), ''),
    h(
      'div',
      {
        style: {
          position: 'absolute',
          left: LAYOUT.footer.x,
          top: LAYOUT.footer.y,
          fontSize: LAYOUT.footer.fontSize,
          color: COLOR.footer,
          letterSpacing: 3,
          whiteSpace: 'nowrap',
        },
      },
      'WARERA  /  PROFILE',
    ),
  );
}

async function main() {
  await initWasm(fs.readFileSync(wasmPath));
  const font = fs.readFileSync(fontPath);

  const svg = await satori(backgroundNode() as any, {
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    fonts: [
      { name: FONT_NAME, data: font, weight: 400, style: 'normal' },
      { name: FONT_NAME, data: font, weight: 700, style: 'normal' },
    ],
  });

  const png = new Resvg(svg, {
    font: { loadSystemFonts: false },
    background: COLOR.bgEnd,
  }).render().asPng();

  fs.writeFileSync(outputPath, png);
  console.log(`[card-bg] ${outputPath} ${png.length} bytes`);
}

main().catch((e) => {
  console.error(e?.stack || e);
  process.exit(1);
});
