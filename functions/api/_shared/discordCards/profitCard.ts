// functions/api/_shared/discordCards/profitCard.ts
import { h, type SatoriNode } from '../satoriElements';
import { renderSatoriPng } from './render';
import { COLOR, FONT_NAME } from '../profileCardLayout';
import type { ProfitReport } from '../profitRanking';

const W = 1000;
const fmt = (n: number) => {
  if (!Number.isFinite(n)) return '0';
  const abs = Math.abs(n);
  if (abs >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  return parseFloat(n.toFixed(2)).toString();
};
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export async function renderProfitCard(report: ProfitReport, assetBase: string): Promise<Uint8Array> {
  const rows = report.rows.slice(0, 15);
  const suggestions = report.suggestions.slice(0, 8);
  const topH = 210;
  const tableH = 34 + rows.length * 28;
  const sugH = suggestions.length > 0 ? 34 + suggestions.length * 24 : 24;
  const H = topH + tableH + sugH + 90;

  const children: SatoriNode[] = [];
  children.push(h('div', { style: { position: 'absolute', left: 0, top: 0, width: W, height: 4, background: `linear-gradient(90deg, ${COLOR.cyan}, ${COLOR.pink})` } }));
  children.push(h('div', { style: { position: 'absolute', left: 30, top: 24, fontSize: 32, fontWeight: 700, color: COLOR.white } }, `PROFIT/HARI · ${clip(report.username.toUpperCase(), 24)}`));
  children.push(h('div', { style: { position: 'absolute', left: 30, top: 60, fontSize: 14, color: COLOR.soft } }, `Company ${report.selectedCompanies}/${report.totalCompanies}${report.companyLimit > 0 ? ` (limit skill ${report.companyLimit})` : ''} · Mode ${report.mode} · PP ${Math.round(report.ppPerDay)}/hari · upah ${report.wagesPerDay.toFixed(2)} G/hari`));

  const stat = (x: number, label: string, value: string, sub: string, valueColor: string = COLOR.cyan) =>
    h('div', { style: { position: 'absolute', left: x, top: 92, width: 225, height: 74, borderRadius: 10, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(0,247,255,0.18)', padding: '10px 12px', display: 'flex', flexDirection: 'column' } }, [
      h('div', { style: { fontSize: 11, color: COLOR.muted } }, label),
      h('div', { style: { fontSize: 26, fontWeight: 700, color: valueColor, marginTop: 2 } }, value),
      h('div', { style: { fontSize: 11, color: COLOR.soft, marginTop: 2 } }, sub),
    ]);
  const best = report.rows[0];
  children.push(stat(30, 'TOP ITEM', best ? clip(best.name, 14) : '—', best ? `${best.mode.toUpperCase()} · ${fmt(best.profitPerDay)} G/hari` : '—', '#22c55e'));
  children.push(stat(265, 'TOP PROFIT', best ? `${fmt(best.profitPerDay)} G` : '—', `per ${report.selectedCompanies} company`, '#22c55e'));
  children.push(stat(500, 'GANTI PROD', report.switchCount > 0 ? `${report.switchCount} pabrik` : '0', report.switchCount > 0 ? `${report.switchCostConcrete} concrete (~${fmt(report.switchCostGold)} G)` : 'sudah optimal', COLOR.soft));
  children.push(stat(735, 'PAYBACK', report.paybackDays !== null ? `${report.paybackDays.toFixed(2)} hari` : '—', report.switchCount > 0 ? `delta ${fmt(report.suggestions.reduce((s, x) => s + x.deltaPerDay, 0))} G/hari` : 'tidak ada ganti', COLOR.cyan));

  const tableY = 184;
  children.push(h('div', { style: { position: 'absolute', left: 30, top: tableY, fontSize: 15, fontWeight: 700, color: COLOR.cyan } }, 'TOP PROFIT ITEM'));
  const headY = tableY + 24;
  const head = (x: number, w: number, t: string, align: any = 'left') =>
    h('div', { style: { position: 'absolute', left: x, top: headY, width: w, fontSize: 10, color: COLOR.muted, textAlign: align } }, t);
  children.push(head(30, 30, '#'), head(60, 180, 'ITEM'), head(250, 70, 'MODE'), head(330, 130, 'PROFIT/HARI', 'right'), head(470, 130, 'PER COMPANY', 'right'));
  rows.forEach((r, i) => {
    const y = headY + 18 + i * 28;
    const bg = i === 0 ? 'rgba(34,197,94,0.08)' : 'transparent';
    children.push(h('div', { style: { position: 'absolute', left: 30, top: y, width: 600, height: 28, display: 'flex', alignItems: 'center', fontSize: 13, background: bg, borderBottom: '1px solid rgba(255,255,255,0.04)' } }, [
      h('div', { style: { width: 30, color: COLOR.muted } }, String(i + 1)),
      h('div', { style: { width: 190, color: COLOR.white, fontWeight: i === 0 ? 700 : 400 } }, clip(r.name, 20)),
      h('div', { style: { width: 70, color: r.mode === 'internal' ? '#f59e0b' : COLOR.soft } }, r.mode.toUpperCase()),
      h('div', { style: { width: 140, textAlign: 'right', color: i === 0 ? '#22c55e' : COLOR.cyan, fontWeight: 700 } }, `${fmt(r.profitPerDay)} G`),
      h('div', { style: { width: 130, textAlign: 'right', color: COLOR.soft } }, `${fmt(r.profitPerCompany)} G`),
    ]));
  });

  const sugY = headY + 18 + rows.length * 28 + 18;
  children.push(h('div', { style: { position: 'absolute', left: 30, top: sugY, fontSize: 15, fontWeight: 700, color: COLOR.cyan } }, `SARAN PABRIK (${report.selectedCompanies} SLOT)`));
  if (suggestions.length === 0) {
    children.push(h('div', { style: { position: 'absolute', left: 30, top: sugY + 24, fontSize: 13, color: COLOR.muted } }, 'Tidak ada saran ganti (sudah optimal/limit).'));
  } else {
    suggestions.forEach((s, i) => {
      const y = sugY + 24 + i * 24;
      const action = s.disabled && s.fromName.startsWith('disable ') ? 'Swap' : s.disabled ? 'Enable' : 'Ganti';
      children.push(h('div', { style: { position: 'absolute', left: 30, top: y, width: 940, height: 24, display: 'flex', alignItems: 'center', fontSize: 12, borderBottom: '1px solid rgba(255,255,255,0.04)' } }, [
        h('div', { style: { width: 60, color: COLOR.soft } }, action),
        h('div', { style: { width: 620, color: COLOR.white } }, `${clip(s.fromName, 34)} -> ${clip(s.toName, 20)}`),
        h('div', { style: { width: 140, textAlign: 'right', color: '#22c55e', fontWeight: 700 } }, `+${fmt(s.deltaPerDay)} G/hari`),
      ]));
    });
  }

  children.push(h('div', { style: { position: 'absolute', left: 30, top: H - 28, fontSize: 11, color: COLOR.footer } }, 'sumber : trustme bro :) · WarEra Companion'));

  return renderSatoriPng(
    h('div', { style: { position: 'relative', width: W, height: H, display: 'flex', fontFamily: FONT_NAME, background: `linear-gradient(135deg, ${COLOR.bgStart} 0%, ${COLOR.bgEnd} 100%)`, color: COLOR.white, overflow: 'hidden' } }, children),
    assetBase, W, H, COLOR.bgEnd,
  );
}
