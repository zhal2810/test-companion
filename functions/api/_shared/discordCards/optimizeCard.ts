// functions/api/_shared/discordCards/optimizeCard.ts
import { h, type SatoriNode } from '../satoriElements';
import { renderSatoriPng } from './render';
import { COLOR, FONT_NAME } from '../profileCardLayout';

export interface OptimizeCardInput {
  username: string;
  companies: number;
  activeCompanies: number;
  employees: number;
  activeEmployees: number;
  baselineProfit: number;
  finalProfit: number;
  gainPerDay: number;
  immediateGainPerDay: number;
  baselinePP: number;
  finalPP: number;
  stepCount: number;
  setupCount: number;
  steps: string[];
}

const W = 1000;
const fmt = (n: number) => {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return Math.round(n).toString();
};
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export async function renderOptimizeCard(input: OptimizeCardInput, assetBase: string): Promise<Uint8Array> {
  const steps = input.steps.slice(0, 14);
  const H = 260 + Math.max(60, steps.length * 24 + 40);
  const children: SatoriNode[] = [
    h('div', { style: { position: 'absolute', left: 0, top: 0, width: W, height: 4, background: `linear-gradient(90deg, ${COLOR.cyan}, ${COLOR.pink})` } }),
    h('div', { style: { position: 'absolute', left: 30, top: 24, fontSize: 32, fontWeight: 700, color: COLOR.white } }, `OPTIMASI PABRIK · ${clip(input.username.toUpperCase(), 22)}`),
    h('div', { style: { position: 'absolute', left: 30, top: 60, fontSize: 14, color: COLOR.soft } }, `${input.activeCompanies}/${input.companies} company aktif · ${input.activeEmployees}/${input.employees} karyawan aktif`),
  ];
  const stat = (x: number, l: string, v: string, s: string, c: string = COLOR.cyan) => h('div', { style: { position: 'absolute', left: x, top: 92, width: 225, height: 74, borderRadius: 10, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(0,247,255,0.18)', padding: '10px 12px', display: 'flex', flexDirection: 'column' } }, [
    h('div', { style: { fontSize: 11, color: COLOR.muted } }, l),
    h('div', { style: { fontSize: 24, fontWeight: 700, color: c, marginTop: 2 } }, v),
    h('div', { style: { fontSize: 11, color: COLOR.soft, marginTop: 2 } }, s),
  ]);
  children.push(stat(30, 'PROFIT AWAL', `${fmt(input.baselineProfit)} G`, 'per hari', COLOR.soft));
  children.push(stat(265, 'PROFIT AKHIR', `${fmt(input.finalProfit)} G`, 'per hari', COLOR.white));
  children.push(stat(500, 'GAIN / HARI', `+${fmt(input.gainPerDay)} G`, `30h +${fmt(input.gainPerDay * 30)} G`, '#22c55e'));
  children.push(stat(735, 'LANGKAH', String(input.stepCount), `${input.setupCount} setup · PP ${fmt(input.baselinePP)}→${fmt(input.finalPP)}`, COLOR.cyan));

  children.push(h('div', { style: { position: 'absolute', left: 30, top: 184, fontSize: 15, fontWeight: 700, color: COLOR.cyan } }, 'LANGKAH'));
  if (steps.length === 0) {
    children.push(h('div', { style: { position: 'absolute', left: 30, top: 210, fontSize: 13, color: COLOR.muted } }, 'Sudah optimal / tidak ada langkah.'));
  } else {
    steps.forEach((s, i) => {
      const y = 210 + i * 24;
      children.push(h('div', { style: { position: 'absolute', left: 30, top: y, width: 940, height: 24, display: 'flex', alignItems: 'center', fontSize: 12, borderBottom: '1px solid rgba(255,255,255,0.04)' } }, [
        h('div', { style: { width: 28, color: COLOR.muted } }, String(i + 1)),
        h('div', { style: { width: 900, color: COLOR.white } }, clip(s.replace(/\*\*/g, ''), 110)),
      ]));
    });
  }
  children.push(h('div', { style: { position: 'absolute', left: 30, top: H - 28, fontSize: 11, color: COLOR.footer } }, 'sumber : trustme bro :) · WarEra Companion'));
  return renderSatoriPng(h('div', { style: { position: 'relative', width: W, height: H, display: 'flex', fontFamily: FONT_NAME, background: `linear-gradient(135deg, ${COLOR.bgStart} 0%, ${COLOR.bgEnd} 100%)`, color: COLOR.white, overflow: 'hidden' } }, children), assetBase, W, H, COLOR.bgEnd);
}
