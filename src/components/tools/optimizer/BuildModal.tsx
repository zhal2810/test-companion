import { useMemo, useState } from 'react';
import { Check, Copy, Download, Pencil, RefreshCw, X } from 'lucide-react';
import type { CombatSettings } from '../../../data/combatConfig';
import { DEFAULT_SETTINGS, fmtNum, computeCombatStats } from '../../../data/combatConfig';
import type { OptimizeGoal } from '../../../data/optimizerV2';
import { DEFAULT_INCOME, economyFor, effectiveLevels, settingsForPlan } from '../../../data/optimizerV2';
import { loadCampaignDays, saveCampaignDays } from './storage';
import type { SavedBuild } from './storage';
import CurrencyIcon from '../../CurrencyIcon';
import ItemIcon from '../../ItemIcon';
import { formatPrice } from '../../../utils/priceHelper';

interface Props {
  entry: SavedBuild;
  settings: CombatSettings;
  onClose: () => void;
  onRename: (title: string) => void;
  onSave: (entry: SavedBuild) => void;
  onSaveCopy: (entry: SavedBuild) => void;
  onLoad: (entry: SavedBuild) => void;
}

export default function BuildModal({ entry, settings, onClose, onRename, onSave, onSaveCopy, onLoad }: Props) {
  const [days, setDays] = useState(loadCampaignDays);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(entry.title);

  function updateDays(next: number | ((current: number) => number)) {
    setDays((current) => {
      const value = typeof next === 'function' ? next(current) : next;
      const clean = Math.min(365, Math.max(1, Math.round(value)));
      saveCampaignDays(clean);
      return clean;
    });
  }

  const ctx = useMemo(() => ({
    level: entry.context.level,
    pointsPerLevel: entry.context.pointsPerLevel ?? 4,
    totalSkillPoints: entry.context.totalSkillPoints ?? null,
    economicPlan: entry.context.economicPlan ?? null,
    lockedNonCombatPoints: entry.context.lockedNonCombatPoints ?? 0,
    prestigePoints: entry.context.prestige,
    settings: {
      ...DEFAULT_SETTINGS,
      ...settings,
      militaryRankPercent: entry.context.militaryRankPct,
      battleBonusPercent: entry.context.battleBonusPct,
      pillEnabled: entry.pill,
      prestigeLevel: entry.context.prestige,
    },
    gearOptions: {} as never,
    assumptions: entry.context.assumptions ?? DEFAULT_INCOME,
    companies: entry.context.companies ?? [],
    windowHours: entry.context.windowHours ?? null,
    pins: entry.context.pins ?? {},
    costFactors: entry.context.costFactors,
    targetDamage: entry.context.targetDamage ?? null,
    targetCases: entry.context.targetCases ?? null,
    goal: (entry.context.goal ?? 'soldier') as OptimizeGoal,
  }), [entry, settings]);

  const plan = entry.context.plan;
  const finalSettings = settingsForPlan(ctx, plan);
  const stats = useMemo(
    () => computeCombatStats(effectiveLevels(plan), entry.gear, finalSettings),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [plan, entry.gear, finalSettings],
  );
  // Kampanye pakai mode ekonomi (24h tanpa pill) supaya label /day benar.
  const eco = useMemo(
    () => economyFor(ctx, plan, entry.gear, stats),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ctx, plan, entry.gear, stats],
  );
  // Cost/1k mengikuti sesi DPH/DPD (8h saat pill aktif).
  const ecoCombat = useMemo(
    () => economyFor(ctx, plan, entry.gear, stats, 'combat'),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ctx, plan, entry.gear, stats],
  );
  const profitable = eco.net > 0;

  function patchContext(patch: Partial<SavedBuild['context']>) {
    onSave({ ...entry, context: { ...entry.context, ...patch } });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="my-auto w-full max-w-5xl rounded-2xl border border-slate-800 bg-[#14161D] shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-3 border-b border-slate-800 px-5 py-3">
          <div className="min-w-0">
            {editing ? (
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onBlur={() => { onRename(title.trim().slice(0, 60) || entry.title); setEditing(false); }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') { onRename(title.trim().slice(0, 60) || entry.title); setEditing(false); }
                  if (e.key === 'Escape') setEditing(false);
                }}
                autoFocus
                className="w-full rounded border border-rose-400/60 bg-[#0E1017] px-2 py-1 text-base font-semibold text-white outline-none"
              />
            ) : (
              <div className="flex items-center gap-2">
                <h2 className="truncate text-base font-semibold text-white">{entry.title}</h2>
                <button type="button" title="Rename" onClick={() => setEditing(true)} className="text-slate-500 hover:text-rose-400">
                  <Pencil className="size-3.5" />
                </button>
              </div>
            )}
            <p className="text-[10px] uppercase tracking-wider text-slate-500">Saved build</p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button type="button" onClick={() => onLoad(entry)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:border-rose-400/50">
              <Download className="size-3.5" /> Use in optimizer
            </button>
            <button type="button" onClick={() => onSaveCopy(entry)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:border-rose-400/50">
              <Copy className="size-3.5" /> Copy
            </button>
            <button type="button" onClick={onClose} title="Close" className="flex size-8 items-center justify-center rounded-lg text-slate-500 hover:bg-white/5 hover:text-white">
              <X className="size-5" />
            </button>
          </div>
        </div>

        <div className="grid gap-4 p-5 lg:grid-cols-2">
          <div className="space-y-3">
            <div className="rounded-xl border border-slate-800 bg-[#0E1017] p-3">
              <div className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-500">Build preview</div>
              <div className="grid grid-cols-3 gap-2 font-mono text-xs">
                <div><span className="block text-[9px] text-slate-500">DPH</span><b className="text-white">{fmtNum(stats.eDPH)}</b></div>
                <div><span className="block text-[9px] text-slate-500">DPD</span><b className="text-white">{fmtNum(stats.dPD)}</b></div>
                <div><span className="block text-[9px] text-slate-500">Cost/1k</span><b className="text-amber-400">{fmtNum(ecoCombat.costPer1k)}</b></div>
              </div>
              <div className="mt-2 flex flex-wrap gap-1">
                {(['weapon', 'helmet', 'gloves', 'chest', 'pants', 'boots', 'ammo', 'food'] as const).map((slot) => {
                  const piece = entry.gear[slot];
                  if (!piece) return null;
                  return (
                    <span key={slot} title={piece.name} className="flex size-7 items-center justify-center overflow-hidden rounded-md ring-1 ring-slate-700">
                      <ItemIcon itemCode={piece.code} className="size-full object-contain p-0.5" />
                    </span>
                  );
                })}
              </div>
            </div>

            {editing && (
              <div className="rounded-xl border border-slate-800 bg-[#0E1017] p-3">
                <div className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-500">Edit context</div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <label className="text-slate-400">Level<input type="number" min={1} value={entry.context.level} onChange={(e) => patchContext({ level: Math.max(1, Math.round(Number(e.target.value) || 1)) })} className="mt-0.5 w-full rounded border border-slate-700 bg-[#08090C] px-2 py-1 text-white" /></label>
                  <label className="text-slate-400">Prestige PP<input type="number" min={0} value={entry.context.prestige} onChange={(e) => patchContext({ prestige: Math.max(0, Math.round(Number(e.target.value) || 0)) })} className="mt-0.5 w-full rounded border border-slate-700 bg-[#08090C] px-2 py-1 text-white" /></label>
                  <label className="text-slate-400">Rank %<input type="number" step="0.25" value={entry.context.militaryRankPct} onChange={(e) => patchContext({ militaryRankPct: Number(e.target.value) || 0 })} className="mt-0.5 w-full rounded border border-slate-700 bg-[#08090C] px-2 py-1 text-white" /></label>
                  <label className="text-slate-400">Battle %<input type="number" value={entry.context.battleBonusPct} onChange={(e) => patchContext({ battleBonusPct: Number(e.target.value) || 0 })} className="mt-0.5 w-full rounded border border-slate-700 bg-[#08090C] px-2 py-1 text-white" /></label>
                  <label className="text-slate-400">Window (0 = auto)<input type="number" min={0} max={24} value={entry.context.windowHours ?? 0} onChange={(e) => { const v = Number(e.target.value) || 0; patchContext({ windowHours: v <= 0 ? null : Math.max(1, Math.min(24, Math.round(v))) }); }} className="mt-0.5 w-full rounded border border-slate-700 bg-[#08090C] px-2 py-1 text-white" /></label>
                  <label className="text-slate-400">Goal<select value={entry.context.goal ?? 'soldier'} onChange={(e) => patchContext({ goal: e.target.value })} className="mt-0.5 w-full rounded border border-slate-700 bg-[#08090C] px-2 py-1 text-white"><option value="soldier">Soldier</option><option value="profiteer">Profiteer</option></select></label>
                  <label className="text-slate-400">Target damage<input type="number" min={0} value={entry.context.targetDamage ?? ''} placeholder="maks" onChange={(e) => patchContext({ targetDamage: e.target.value === '' ? null : Math.max(0, Number(e.target.value)) })} className="mt-0.5 w-full rounded border border-slate-700 bg-[#08090C] px-2 py-1 text-white" /></label>
                  <label className="text-slate-400">Target cases<input type="number" min={0} value={entry.context.targetCases ?? ''} placeholder="maks" onChange={(e) => patchContext({ targetCases: e.target.value === '' ? null : Math.max(0, Number(e.target.value)) })} className="mt-0.5 w-full rounded border border-slate-700 bg-[#08090C] px-2 py-1 text-white" /></label>
                </div>
                <div className="mt-2 flex flex-wrap gap-2 text-[10px] text-slate-400">
                  <span className="uppercase tracking-wider text-slate-500">Pins</span>
                  {Object.entries(entry.context.pins ?? {}).filter(([, on]) => on).map(([key]) => (
                    <span key={key} className="rounded border border-amber-500/50 px-1.5 py-0.5 text-amber-300">{key}</span>
                  ))}
                  {!Object.values(entry.context.pins ?? {}).some(Boolean) && <span className="text-slate-600">none</span>}
                </div>
              </div>
            )}
          </div>

          <div className="space-y-3">
            <div className="rounded-xl border border-slate-800 bg-[#0E1017] p-3">
              <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">Campaign planner</div>
              <p className="mb-2 text-[11px] text-slate-500">Berapa lama kamu mau stay di front?</p>
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center rounded-lg border border-slate-700">
                  <button type="button" onClick={() => updateDays((d) => Math.max(1, d - 1))} className="px-2.5 py-1.5 text-slate-400 hover:text-rose-400">−</button>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={days}
                    onChange={(e) => updateDays(Math.min(365, Math.max(1, Math.round(Number(e.target.value) || 1))))}
                    className="no-spin w-14 border-x border-slate-700 bg-transparent py-1.5 text-center text-sm font-semibold text-white outline-none"
                  />
                  <button type="button" onClick={() => updateDays((d) => Math.min(365, d + 1))} className="px-2.5 py-1.5 text-slate-400 hover:text-rose-400">+</button>
                </div>
                <span className="text-xs text-slate-500">{days === 1 ? 'day' : 'days'} on the front</span>
                <div className="ml-auto flex gap-1">
                  {[1, 3, 7, 14, 30].map((d) => (
                    <button key={d} type="button" onClick={() => updateDays(d)} className={`rounded-md border px-2 py-0.5 text-xs ${days === d ? 'border-rose-400 bg-rose-500/10 text-rose-300' : 'border-slate-700 text-slate-500'}`}>{d}d</button>
                  ))}
                </div>
              </div>

              <div className={`mt-3 rounded-xl border p-3 ${profitable ? 'border-emerald-500/30 bg-emerald-500/10' : 'border-amber-500/30 bg-amber-500/10'}`}>
                <div className={`text-[11px] font-bold uppercase tracking-wider ${profitable ? 'text-emerald-300' : 'text-amber-300'}`}>
                  {profitable ? `Profit over ${days} ${days === 1 ? 'day' : 'days'}` : `Gold needed for ${days} ${days === 1 ? 'day' : 'days'}`}
                </div>
                <div className={`mt-1 flex items-center gap-1 text-2xl font-bold ${profitable ? 'text-emerald-300' : 'text-amber-300'}`}>
                  {formatPrice(Math.abs(eco.net) * days)} <CurrencyIcon />
                </div>
                <p className="mt-1 text-[11px] text-slate-400">
                  {fmtNum(eco.net)}g/day net × {days} {days === 1 ? 'day' : 'days'}
                </p>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2">
                <div className="rounded-lg border border-slate-800 p-2.5">
                  <div className="text-[9px] uppercase tracking-wider text-slate-500">Total damage</div>
                  <div className="font-mono text-lg font-bold text-rose-400">{fmtNum(eco.damage * days)}</div>
                  <div className="text-[9px] text-slate-600">{fmtNum(eco.damage)} / day (economy)</div>
                </div>
                <div className="rounded-lg border border-slate-800 p-2.5">
                  <div className="text-[9px] uppercase tracking-wider text-slate-500">Cost / 1k dmg</div>
                  <div className="flex items-center gap-1 font-mono text-lg font-bold text-amber-400">{fmtNum(ecoCombat.costPer1k)} <CurrencyIcon /></div>
                  <div className="text-[9px] text-slate-600">operational cost per 1,000 damage</div>
                </div>
              </div>

              <div className="mt-3">
                <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">Supplies to buy · {days} {days === 1 ? 'day' : 'days'}</div>
                {eco.supplies.length > 0 ? (
                  <ul className="space-y-1.5">
                    {eco.supplies.map((supply) => (
                      <li key={supply.code} className="flex items-center gap-2 text-xs">
                        <span className="flex size-7 items-center justify-center overflow-hidden rounded-md bg-slate-800 ring-1 ring-slate-700"><ItemIcon itemCode={supply.code} className="size-full object-contain p-0.5" /></span>
                        <span className="min-w-0 flex-1 truncate capitalize text-slate-300">{supply.code}</span>
                        <span className="font-mono font-bold text-white">×{Math.ceil(supply.units * days)}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-600">No consumable gear on this build.</p>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-800 px-5 py-3">
          <button type="button" onClick={onClose} className="rounded-lg px-3 py-2 text-sm text-slate-400 hover:text-white">Close</button>
          <button type="button" onClick={() => onSave(entry)} className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-500">
            <Check className="size-4" /> Save
          </button>
          <button type="button" onClick={() => onSaveCopy(entry)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-4 py-2 text-sm font-semibold text-slate-300 hover:border-rose-400/50">
            <RefreshCw className="size-4" /> Save as copy
          </button>
        </div>
      </div>
    </div>
  );
}
