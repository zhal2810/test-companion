import React, { useEffect, useMemo, useState } from 'react';
import { Wrench, Sparkles, RefreshCw, ArrowRightLeft, ShieldAlert, Info, Check } from 'lucide-react';
import { useCompanyWorkforce } from '../../hooks/useCompanyWorkforce';
import OptimizerBreakdown from './OptimizerBreakdown';
import PlanEmployees from './PlanEmployees';
import { GAME_ITEMS } from '../../data/gameConfig';
import { computeCompanyDailyProduction, employeeDailyPP, PP_PER_PRODUCTION_POINT } from '../production';
import {
  optimizeLabor,
  getPausedActivePairs,
  OPT_DAYS,
  MIN_PLAN_GAIN_BTC,
  MIN_PLAN_GAIN_PER_DAY,
  type OptCompany,
  type OptResult,
  type PlanStep,
} from '../../services/optimizer/laborOptimizer';

interface FactoryToolsPanelProps {
  config: any;
}

interface StepGroup {
  label: string;
  steps: PlanStep[];
  setup?: boolean;
}

function stepIsSetup(step: PlanStep): boolean {
  return (step.goldDelta ?? 0) === 0;
}

function groupSteps(steps: PlanStep[]): StepGroup[] {
  const main = steps.filter((s) => !stepIsSetup(s));
  const setup = steps.filter((s) => stepIsSetup(s));
  const out: StepGroup[] = [];
  if (main.length > 0) out.push({ label: 'Langkah Utama', steps: main });
  if (setup.length > 0) out.push({ label: 'Langkah Setup (+0 G/hari)', steps: setup, setup: true });
  return out;
}

function planHash(steps: PlanStep[]): string {
  const text = steps
    .map(
      (s) =>
        `${s.order}:${s.kind}:${s.toolAction ?? ''}:${s.tool?.code ?? ''}:${s.name}:${s.from}:${s.to}`,
    )
    .join('|');
  let h = 5381;
  for (let i = 0; i < text.length; i++) {
    h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  }
  return `company-optimizer:done:${(h >>> 0).toString(36)}`;
}

export default function FactoryToolsPanel({ config }: FactoryToolsPanelProps) {
  const userId = config?.userId || null;
  const { data, loading, error } = useCompanyWorkforce(userId);

  const [running, setRunning] = useState(false);
  const [plan, setPlan] = useState<OptResult | null>(null);
  const [done, setDone] = useState<Set<number>>(new Set());

  const baseline = useMemo(() => {
    if (!data) return { profit: 0, pp: 0, wages: 0 };
    const priceByItem: Record<string, number> = {};
    for (const it of data.marketItems) {
      const code = it?.item || it?.itemCode;
      const price = Number(it?.price);
      if (code && Number.isFinite(price)) priceByItem[code] = price;
    }

    let profit = 0;
    let pp = 0;
    let wages = 0;
    for (const comp of data.companies) {
      const id = String(comp?._id || comp?.id || '');
      const prod = computeCompanyDailyProduction({
        comp,
        roster: data.rosterByCompanyId[id],
        itemsConfig: GAME_ITEMS,
      });
      const price = priceByItem[prod.itemCode] ?? 0;
      let material = 0;
      const needs = (GAME_ITEMS as Record<string, any>)[prod.itemCode]?.productionNeeds as
        | Record<string, number>
        | undefined;
      if (needs) {
        for (const [rawCode, ratio] of Object.entries(needs)) {
          material += (Number(ratio) || 0) * (priceByItem[rawCode] ?? 0);
        }
      }
      const valuePerPP = prod.ppPerUnit > 0 ? (price - material) / prod.ppPerUnit : 0;
      pp += prod.totalPP || 0;
      wages += prod.wagesPerDay || 0;
      // Ringkasan in-game menghitung produksi KARYAWAN saja (engine otomatis
      // tidak masuk profit). Pakai employeesPPPerDay supaya angkanya cocok.
      profit += (prod.employeesPPPerDay || 0) * valuePerPP - (prod.wagesPerDay || 0);
    }
    return { profit, pp, wages };
  }, [data]);

  // Muat progress dari localStorage setiap plan berubah (hash deterministik).
  const storageKey = useMemo(() => (plan ? planHash(plan.steps) : null), [plan]);
  useEffect(() => {
    if (!storageKey) {
      setDone(new Set());
      return;
    }
    try {
      const raw = window.localStorage.getItem(storageKey);
      const arr = raw ? (JSON.parse(raw) as number[]) : [];
      setDone(new Set(arr));
    } catch {
      setDone(new Set());
    }
  }, [storageKey]);

  const persistDone = (next: Set<number>) => {
    setDone(next);
    if (!storageKey) return;
    try {
      if (next.size) window.localStorage.setItem(storageKey, JSON.stringify([...next]));
      else window.localStorage.removeItem(storageKey);
    } catch {
      // storage penuh / private mode: progress hanya di memori
    }
  };

  const toggleStep = (order: number) => {
    const next = new Set(done);
    if (next.has(order)) next.delete(order);
    else next.add(order);
    persistDone(next);
  };

  const runOptimizer = () => {
    if (!data) return;
    setRunning(true);
    setTimeout(() => {
      const priceByItem: Record<string, number> = {};
      const ppPerUnitByItem: Record<string, number> = {};
      const needsByItem: Record<string, Record<string, number>> = {};
      for (const it of data.marketItems) {
        const code = String(it?.item || it?.itemCode || '');
        const price = Number(it?.price);
        if (code && Number.isFinite(price)) priceByItem[code] = price;
      }
      for (const [code, meta] of Object.entries(GAME_ITEMS as Record<string, any>)) {
        priceByItem[code] = priceByItem[code] ?? 0;
        ppPerUnitByItem[code] = Number(meta?.productionPoints) || 1;
        if (meta?.productionNeeds) needsByItem[code] = meta.productionNeeds;
      }

      const companies: OptCompany[] = data.companies.map((comp: any) => {
        const id = String(comp?._id || comp?.id || '');
        const roster = data.rosterByCompanyId[id];
        const region = String(comp?.region || '');
        const country = data.countryByRegion[region] || region || 'unknown';
        const regionMeta = data.regionInfo?.[region];
        return {
          id,
          name: String(comp?.name || 'Company'),
          itemCode: String(comp?.itemCode || ''),
          region,
          country,
          countryCode: regionMeta?.countryCode || country,
          countryId: regionMeta?.countryId || country,
          isCoreRegion: Boolean(regionMeta?.core),
          disabled: Boolean(comp?.disabledAt || comp?.isDisabled || comp?.disabled),
          cap: typeof roster?.hourly?.cap === 'number' ? roster.hourly.cap : null,
          employees: Array.isArray(roster?.employees) ? roster.employees : [],
        };
      });

      setPlan(
        optimizeLabor(
          companies,
          {
            priceByItem,
            ppPerUnitByItem,
            countryByRegion: data.countryByRegion,
            regionInfo: data.regionInfo,
            needsByItem,
          },
          baseline.profit,
        ),
      );
      setRunning(false);
    }, 120);
  };

  if (!userId) {
    return (
      <div className="max-w-4xl mx-auto bg-slate-900/40 border border-slate-800/50 rounded-2xl p-8 text-center space-y-3">
        <ShieldAlert className="w-8 h-8 text-amber-400 mx-auto" />
        <h3 className="text-sm font-bold text-white uppercase">Akun Belum Terhubung</h3>
        <p className="text-xs text-slate-400 max-w-sm mx-auto">
          Hubungkan akun di pengaturan untuk menjalankan simulasi optimasi buruh & alat pabrik.
        </p>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-xs text-slate-500 gap-2">
        <RefreshCw className="w-5 h-5 animate-spin text-sky-500" />
        <span>Memuat data perusahaan dan roster...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="max-w-4xl mx-auto bg-rose-950/20 border border-rose-500/30 rounded-xl p-6 text-center text-xs text-rose-300">
        {error}
      </div>
    );
  }

  const steps = plan?.steps ?? [];
  const groups = groupSteps(steps);
  const progress = steps.length ? Math.min(100, (done.size / steps.length) * 100) : 0;
  const setupCount = steps.filter(stepIsSetup).length;
  const mainCount = steps.length - setupCount;
  const gainPerDay = plan?.gainPerDay ?? 0;
  const diag = plan?.diagnostics;
  const disabledCompanies = (data?.companies ?? []).filter((c: any) =>
    Boolean(c?.disabledAt || c?.isDisabled || c?.disabled),
  ).length;
  const disabledCompanyIds = new Set(
    (data?.companies ?? [])
      .filter((c: any) => Boolean(c?.disabledAt || c?.isDisabled || c?.disabled))
      .map((c: any) => String(c?._id || c?.id || '')),
  );
  const pausedRosters = [...disabledCompanyIds].map((id) => data?.rosterByCompanyId[id]);
  const pausedEmployees = pausedRosters.reduce(
    (n, r) => n + (Array.isArray(r?.employees) ? r.employees.length : 0),
    0,
  );
  const pausedPP = pausedRosters.reduce<number>(
    (sum, r) =>
      sum +
      (Array.isArray(r?.employees)
        ? r.employees.reduce((s: number, e: any) => {
            const estimate = employeeDailyPP(e);
            // estimate.production = 0 saat pabrik paused → pakai stat produksi.
            const fallback =
              ((Number(e?.base?.production) || 0) + (Number(e?.trained?.production) || 0)) *
              PP_PER_PRODUCTION_POINT *
              24;
            return s + (estimate > 0 ? estimate : fallback);
          }, 0)
        : 0),
    0,
  );
  const pausedMoves = steps.filter((s) => s.fromId && disabledCompanyIds.has(String(s.fromId))).length;
  const pausedEmployeeCount = diag ? diag.pausedEmployees : pausedEmployees;
  const pausedPPValue = diag ? diag.pausedPPPerDay : pausedPP;
  const pausedMoveCount = diag ? diag.pausedMoves : pausedMoves;

  // Saran swap: karyawan paused -> seat aktif (same country, net aktif terendah).
  const replacePairs =
    diag && pausedEmployeeCount > 0 ? getPausedActivePairs(plan?.employees ?? [], 5) : [];

  return (
    <div className="max-w-7xl mx-auto space-y-4">
      {/* HEADER */}
      <div className="bg-[#10121A] border border-slate-800/50 rounded-xl p-4 flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 bg-emerald-500/10 border border-emerald-500/30 rounded-lg flex items-center justify-center text-emerald-400">
            <Wrench className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-white uppercase tracking-wider">Pabrik & Perusahaan</h2>
            <p className="text-[11px] text-slate-400">
              Snapshot output, biaya, manajer, dan karyawan — beserta rencana mutasi terbaik.
              {disabledCompanies > 0 && (
                <span className="text-slate-500">
                  {' '}· {disabledCompanies} pabrik paused: produksi/upah dihitung 0, karyawannya tetap
                  diikutkan sebagai kandidat pindah.
                </span>
              )}
            </p>
          </div>
        </div>

        <button
          onClick={runOptimizer}
          disabled={running}
          className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold px-4 py-2 rounded-lg transition flex items-center gap-2 cursor-pointer shadow-lg shadow-emerald-950/30"
        >
          {running ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
          <span>{plan ? 'Jalankan Ulang Search' : 'Mulai Search Optimizer'}</span>
        </button>
      </div>

      {/* RENCANA + PROGRESS */}
      <div className="bg-[#10121A] border border-slate-800/50 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold text-slate-100 flex items-center gap-1.5">
              <ArrowRightLeft className="w-4 h-4 text-sky-400" />
              Your plan
            </h3>
            <p className="mt-0.5 text-[11px] text-slate-400">
              {steps.length
                ? 'Mutasi memakai staf yang sudah ada. Kerjakan berurutan di game lalu centang.'
                : plan
                  ? 'Semua karyawan sudah di seat paling menguntungkan.'
                  : 'Klik Mulai Search Optimizer untuk menghitung dari roster asli.'}
            </p>
            {disabledCompanies > 0 && (
              <p
                className={`mt-1 text-[10px] ${
                  pausedEmployeeCount === 0
                    ? 'text-amber-400/80'
                    : pausedEmployeeCount > 0 && pausedMoveCount === 0
                      ? 'text-slate-500'
                      : 'text-emerald-400/80'
                }`}
              >
                Pabrik paused: {disabledCompanies} · karyawan: {pausedEmployeeCount} · potensi{' '}
                {pausedPPValue.toFixed(1)} PP · dipindah: {pausedMoveCount}
                {pausedEmployeeCount === 0
                  ? ' — roster pabrik paused kosong/tidak terbaca, jadi tidak ada yang bisa dipindah dari sana.'
                  : pausedMoveCount === 0
                    ? ' — belum ada karyawan paused yang ikut swap/mutasi; pasangan ada di bawah.'
                    : ''}
              </p>
            )}
            {replacePairs.length > 0 && (
              <div className="mt-2 rounded-lg border border-amber-500/20 bg-amber-500/5 p-2.5 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-300/90">
                    Saran Swap Paused -&gt; Aktif
                  </p>
                  <span className="rounded border border-amber-500/20 bg-amber-500/10 px-1.5 py-0.5 text-[9px] text-amber-200/80">
                    Saran, bukan langkah otomatis
                  </span>
                </div>
                {replacePairs.map(({ paused, active }) => (
                  <div key={paused.wareraId} className="text-[10px] text-slate-400 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                    <span className="text-slate-200">{paused.name}</span>
                    <span className="text-slate-500">(paused, {paused.potentialProductionPerDay.toFixed(1)} pp)</span>
                    <span className="text-amber-300/80">⇄</span>
                    <span className="text-slate-200">{active.name}</span>
                    <span className="text-slate-500">(aktif, net {active.netProfitPerDay.toFixed(2)} G/hari)</span>
                    <span className="text-slate-600">·</span>
                    <span className="text-slate-300">{active.company}</span>
                  </div>
                ))}
                <p className="text-[9px] text-slate-500">
                  Swap langsung di game; tidak perlu menunggu kursi kosong.
                </p>
              </div>
            )}
            {(plan?.relocations?.length ?? 0) > 0 && (
              <div className="mt-2 rounded-lg border border-sky-500/20 bg-sky-500/5 p-2 space-y-1.5">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-sky-300/90">
                  Relokasi pabrik vs pecat
                </p>
                {plan!.relocations.map((r) => (
                  <div
                    key={`${r.companyId}:${r.homeCountry}`}
                    className="text-[10px] text-slate-400 border-b border-slate-800/40 pb-1.5 last:border-0 last:pb-0"
                  >
                    <p>
                      <span className="text-slate-200">{r.companyName}</span>
                      <span className="text-slate-500"> · {r.itemCode} · </span>
                      <span className="text-slate-300">{r.employees.join(', ')}</span>
                      <span className="text-slate-500"> ({r.currentCountry} → {r.homeCountry})</span>
                    </p>
                    <p className="mt-0.5">
                      Pindah pabrik ke <span className="text-slate-300">{r.targetRegion}</span>:{' '}
                      <span className={r.ppDelta >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                        {r.ppDelta >= 0 ? '+' : ''}
                        {r.ppDelta.toFixed(1)} PP/hari
                      </span>
                      {' · '}
                      <span className={r.relocateGainPerDay >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                        {r.relocateGainPerDay >= 0 ? '+' : ''}
                        {r.relocateGainPerDay.toFixed(2)} G/hari
                      </span>
                      <span className="text-slate-500">
                        {' '}
                        (net {OPT_DAYS}h {r.relocateNet30 >= 0 ? '+' : ''}
                        {r.relocateNet30.toFixed(2)} G, biaya {r.moveCost} G)
                      </span>
                    </p>
                    <p className="mt-0.5">
                      Pecat:{' '}
                      <span className={r.fireGainPerDay >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                        {r.fireGainPerDay >= 0 ? '+' : ''}
                        {r.fireGainPerDay.toFixed(2)} G/hari
                      </span>
                      <span className="text-slate-500">
                        {' '}
                        (net {OPT_DAYS}h {r.fireNet30 >= 0 ? '+' : ''}
                        {r.fireNet30.toFixed(2)} G)
                      </span>
                      {' · '}
                      <span
                        className={
                          r.verdict === 'relocate'
                            ? 'text-emerald-300 font-semibold'
                            : r.verdict === 'fire'
                              ? 'text-amber-300 font-semibold'
                              : 'text-slate-500'
                        }
                      >
                        {r.verdict === 'relocate'
                          ? 'Pindahkan pabrik'
                          : r.verdict === 'fire'
                            ? 'Pecat karyawan'
                            : 'Biarkan'}
                      </span>
                    </p>
                  </div>
                ))}
                <p className="text-[9px] text-slate-500">
                  Trait dihitung: patriot, expat, homesick. Region core = terhubung ibukota.
                  Relokasi dihitung untuk seluruh karyawan pabrik.
                </p>
              </div>
            )}
          </div>

          {plan && steps.length > 0 && (
            <div className="flex items-end gap-6">
              <div className="text-right">
                <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">Progress</div>
                <div className="text-sm font-semibold text-slate-100 tabular-nums">
                  {done.size} / {steps.length}
                  {done.size > 0 && (
                    <button
                      type="button"
                      onClick={() => persistDone(new Set())}
                      className="ml-1 text-[11px] font-normal text-slate-400 underline underline-offset-2 hover:text-slate-200 cursor-pointer"
                    >
                      reset
                    </button>
                  )}
                </div>
                <div className="text-[10px] text-slate-500">{mainCount} utama · {setupCount} setup</div>
              </div>
              <div className="text-right">
                <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">Gain / day</div>
                <div className="text-lg font-bold text-emerald-400 tabular-nums">+{gainPerDay.toFixed(2)}</div>
              </div>
            </div>
          )}
        </div>

        {plan && steps.length > 0 && (
          <div className="h-1 w-full overflow-hidden rounded-full bg-slate-800">
            <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${progress}%` }} />
          </div>
        )}

        {!plan ? (
          <div className="text-center py-10 text-xs text-slate-500">
            Belum ada hasil. Jalankan optimizer untuk melihat rencana.
          </div>
        ) : steps.length === 0 ? (
          <div className="text-center py-10 text-xs text-slate-500 space-y-1">
            <Info className="w-5 h-5 mx-auto text-slate-600" />
            <p>No moves needed. Tidak ada langkah yang menambah ≥ {MIN_PLAN_GAIN_BTC.toFixed(2)} BTC / {OPT_DAYS} hari.</p>
            <p className="text-[10px] text-slate-600">Ambang setara +{MIN_PLAN_GAIN_PER_DAY.toFixed(2)} gold/hari.</p>
            {diag && (
              <div className="pt-2 text-[10px] text-slate-500 space-y-1">
                <div className="font-mono">
                  {diag.employees} karyawan · {diag.companies} company ({diag.fullCompanies} penuh) ·{' '}
                  {diag.countries} negara · {diag.pricedItems} harga item · PP karyawan{' '}
                  {plan.baselinePPPerDay.toFixed(1)}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="max-h-[36rem] overflow-y-auto">
            {groups.map((group, gi) => (
              <div key={`${group.label}-${gi}`} className={gi > 0 ? 'border-t border-slate-800/25' : ''}>
                {groups.length > 1 && (
                  <h5 className="pt-3 pb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500 flex items-center gap-2">
                    <span>{group.label}</span>
                    {group.setup && (
                      <span className="rounded border border-slate-700/60 bg-slate-800/40 px-1.5 py-0.5 text-[9px] font-medium text-slate-400 normal-case tracking-normal">
                        Setup/rebalance
                      </span>
                    )}
                  </h5>
                )}
                <ol className="divide-y divide-slate-900/70">
                  {group.steps.map((step) => {
                    const isDone = done.has(step.order);
                    const isSetup = stepIsSetup(step);
                    const gain = step.goldDelta ?? 0;
                    return (
                      <li key={step.order} className="flex gap-3 py-3">
                        <button
                          type="button"
                          onClick={() => toggleStep(step.order)}
                          aria-pressed={isDone}
                          title={isDone ? 'Mark as not done' : 'Mark as done'}
                          className={`flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums ring-1 ring-inset transition-colors cursor-pointer ${
                            isDone
                              ? 'bg-emerald-600 text-white ring-emerald-600'
                              : 'text-slate-400 ring-slate-700 hover:ring-slate-500'
                          }`}
                        >
                          {isDone ? <Check className="size-3.5" /> : <span>{step.order}</span>}
                        </button>

                        <div className={`min-w-0 flex-1 ${isDone ? 'opacity-50' : ''}`}>
                          <div className="flex items-baseline justify-between gap-3">
                            <p className={`min-w-0 truncate text-[13px] font-medium ${isDone ? 'text-slate-400 line-through decoration-slate-600' : 'text-slate-100'}`}>
                              {step.kind === 'swap' ? (
                                <>
                                  {step.name} <span className="font-normal text-slate-500">⇄</span> {step.otherName}
                                </>
                              ) : step.kind === 'tool' ? (
                                <>
                                  {step.toolAction === 'takeOff' ? 'Take off ' : 'Hand over '}
                                  {step.tool?.label}
                                </>
                              ) : (
                                step.name
                              )}
                            </p>
                            <span
                              className={`shrink-0 text-[13px] tabular-nums ${
                                gain > 0 ? 'text-emerald-400' : gain < 0 ? 'text-rose-400' : 'text-slate-500'
                              }`}
                              title={isSetup ? 'Langkah setup/rebalance, tidak menambah gain langsung' : 'Perubahan gain/hari'}
                            >
                              {gain > 0 ? '+' : gain < 0 ? '−' : ''}{Math.abs(gain).toFixed(2)}{isSetup ? ' setup' : ''}
                            </span>
                          </div>

                          <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-slate-400">
                            <span className="rounded border border-slate-800 bg-slate-900/40 px-1.5 py-0 text-[9px] uppercase tracking-wide text-slate-500">
                              {step.kind === 'tool' ? (step.toolAction === 'takeOff' ? 'take off' : 'handover') : step.kind}
                            </span>
                            {step.kind === 'tool' ? (
                              <>
                                <span>{step.giverName}</span>
                                {step.toolAction !== 'takeOff' && (
                                  <>
                                    <span className="text-slate-600">→</span>
                                    <span>{step.name}</span>
                                  </>
                                )}
                                {step.from && step.to && (
                                  <>
                                    <span className="text-slate-600">·</span>
                                    <span className="text-slate-300">{step.from}</span>
                                    <span className="text-slate-500">→</span>
                                    <span className="text-slate-300">{step.to}</span>
                                  </>
                                )}
                              </>
                            ) : step.from || step.to ? (
                              <>
                                <span className="text-slate-300">{step.from}</span>
                                <span className="text-slate-500">{step.kind === 'swap' ? '⇄' : '→'}</span>
                                <span className="text-slate-300">{step.to}</span>
                                {step.ppAfter ? (
                                  <>
                                    <span className="text-slate-600">·</span>
                                    <span className="tabular-nums" title="Production per day in the new seat">
                                      {step.ppAfter.toFixed(1)} pp
                                    </span>
                                  </>
                                ) : null}
                              </>
                            ) : null}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* BREAKDOWN PERBANDINGAN */}
      <OptimizerBreakdown
        currentProfitPerDay={baseline.profit}
        optimizedProfitPerDay={plan ? plan.finalProfitPerDay : baseline.profit}
        currentPPPerDay={plan ? plan.baselinePPPerDay : baseline.pp}
        optimizedPPPerDay={plan ? plan.finalPPPerDay : baseline.pp}
        currentWagesPerDay={baseline.wages}
        optimizedWagesPerDay={baseline.wages}
        stepsCount={steps.length}
        totalGain30D={gainPerDay * OPT_DAYS}
        gainPerDay={gainPerDay}
        immediateGainPerDay={plan?.immediateGainPerDay ?? 0}
        activeCompanies={(data?.companies?.length ?? 0) - disabledCompanies}
        totalCompanies={data?.companies?.length ?? 0}
      />

      {/* EMPLOYEES */}
      <PlanEmployees employees={plan?.employees ?? []} />
    </div>
  );
}
