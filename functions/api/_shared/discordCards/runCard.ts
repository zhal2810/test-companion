// functions/api/_shared/discordCards/runCard.ts
import { h, type SatoriNode } from '../satoriElements';
import { renderSatoriPng } from './render';
import { COLOR, FONT_NAME } from '../profileCardLayout';

export interface RunCardInput {
  username: string;
  liveDamage: number;
  eightHourDamage: number;
  hpNow: number;
  hpMax: number;
  hungerNow: number;
  hungerMax: number;
  gearLines: string[];
  battleBonusPercent: number;
  foodCode: string;
}

const W = 1000;
const fmt = (n: number) => {
  if (!Number.isFinite(n)) return '—';
  const v = Math.max(0, n);
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 100_000) return `${Math.round(v / 1000)}K`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K`;
  return String(Math.round(v));
};
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function bar(now: number, max: number, color: string): SatoriNode {
  const ratio = max > 0 ? Math.max(0, Math.min(1, now / max)) : 0;
  const w = Math.round(ratio * 420);
  return h('div', { style: { width: 420, height: 16, borderRadius: 8, background: 'rgba(255,255,255,0.08)', overflow: 'hidden', display: 'flex' } }, [
    h('div', { style: { width: w, height: 16, background: color } }),
  ]);
}

export async function renderRunCard(input: RunCardInput, assetBase: string): Promise<Uint8Array> {
  const gear = input.gearLines.slice(0, 10);
  const H = 420 + gear.length * 24;
  const children: SatoriNode[] = [
    h('div', { style: { position: 'absolute', left: 0, top: 0, width: W, height: 4, background: `linear-gradient(90deg, ${COLOR.cyan}, ${COLOR.pink})` } }),
    h('div', { style: { position: 'absolute', left: 30, top: 24, fontSize: 32, fontWeight: 700, color: COLOR.white } }, `DAMAGE · ${clip(input.username.toUpperCase(), 28)}`),
    h('div', { style: { position: 'absolute', left: 30, top: 60, fontSize: 14, color: COLOR.soft } }, `battle ${input.battleBonusPercent}% · food ${input.foodCode}`),
  ];
  const stat = (x: number, l: string, v: string, s: string) => h('div', { style: { position: 'absolute', left: x, top: 95, width: 300, height: 80, borderRadius: 10, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(0,247,255,0.18)', padding: '12px 14px', display: 'flex', flexDirection: 'column' } }, [
    h('div', { style: { fontSize: 11, color: COLOR.muted } }, l),
    h('div', { style: { fontSize: 30, fontWeight: 700, color: COLOR.cyan, marginTop: 4 } }, v),
    h('div', { style: { fontSize: 12, color: COLOR.soft, marginTop: 4 } }, s),
  ]);
  children.push(stat(30, 'LIVE', fmt(input.liveDamage), 'damage live'));
  children.push(stat(350, '8H', fmt(input.eightHourDamage), 'damage 8 jam'));
  children.push(stat(670, 'HP / HUNGER', `${Math.round(input.hpNow)}/${Math.round(input.hpMax)}`, `${Math.round(input.hungerNow)}/${Math.round(input.hungerMax)} hunger`));

  children.push(h('div', { style: { position: 'absolute', left: 30, top: 195, fontSize: 13, color: COLOR.muted } }, 'HP'));
  children.push(h('div', { style: { position: 'absolute', left: 30, top: 214 } }, bar(input.hpNow, input.hpMax, '#22c55e')));
  children.push(h('div', { style: { position: 'absolute', left: 470, top: 212, fontSize: 13, color: COLOR.soft } }, `${Math.round(input.hpNow)} / ${Math.round(input.hpMax)}`));
  children.push(h('div', { style: { position: 'absolute', left: 30, top: 242, fontSize: 13, color: COLOR.muted } }, 'Hunger'));
  children.push(h('div', { style: { position: 'absolute', left: 30, top: 261 } }, bar(input.hungerNow, input.hungerMax, '#ef4444')));
  children.push(h('div', { style: { position: 'absolute', left: 470, top: 259, fontSize: 13, color: COLOR.soft } }, `${Math.round(input.hungerNow)} / ${Math.round(input.hungerMax)}`));

  children.push(h('div', { style: { position: 'absolute', left: 30, top: 300, fontSize: 15, fontWeight: 700, color: COLOR.cyan } }, 'GEAR'));
  gear.forEach((g, i) => {
    children.push(h('div', { style: { position: 'absolute', left: 30, top: 326 + i * 24, width: 940, height: 24, display: 'flex', alignItems: 'center', fontSize: 12, borderBottom: '1px solid rgba(255,255,255,0.04)', color: COLOR.white } }, clip(g, 120)));
  });
  children.push(h('div', { style: { position: 'absolute', left: 30, top: H - 28, fontSize: 11, color: COLOR.footer } }, 'sumber : trustme bro :) · WarEra Companion'));
  return renderSatoriPng(h('div', { style: { position: 'relative', width: W, height: H, display: 'flex', fontFamily: FONT_NAME, background: `linear-gradient(135deg, ${COLOR.bgStart} 0%, ${COLOR.bgEnd} 100%)`, color: COLOR.white, overflow: 'hidden' } }, children), assetBase, W, H, COLOR.bgEnd);
}
