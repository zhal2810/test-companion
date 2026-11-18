import React from 'react';
import { ArrowRight, TrendingUp, Sparkles, CheckCircle2 } from 'lucide-react';

interface OptimizerBreakdownProps {
  currentProfitPerDay: number;
  optimizedProfitPerDay: number;
  currentPPPerDay: number;
  optimizedPPPerDay: number;
  currentWagesPerDay: number;
  optimizedWagesPerDay: number;
  stepsCount: number;
  totalGain30D: number;
  gainPerDay: number;
  immediateGainPerDay: number;
  /** Jumlah pabrik aktif vs total; pabrik paused tidak dihitung ke profit. */
  activeCompanies?: number;
  totalCompanies?: number;
}

export default function OptimizerBreakdown({
  currentProfitPerDay,
  optimizedProfitPerDay,
  currentPPPerDay,
  optimizedPPPerDay,
  currentWagesPerDay,
  optimizedWagesPerDay,
  stepsCount,
  totalGain30D,
  gainPerDay,
  immediateGainPerDay,
  activeCompanies,
  totalCompanies,
}: OptimizerBreakdownProps) {
  const profitDelta = optimizedProfitPerDay - currentProfitPerDay;
  const ppDelta = optimizedPPPerDay - currentPPPerDay;
  const wagesDelta = optimizedWagesPerDay - currentWagesPerDay;

  return (
    <div className="bg-[#10121A] border border-slate-800/50 rounded-xl p-4 space-y-4">
      <div className="flex items-center justify-between border-b border-slate-800/25 pb-3">
        <div className="flex items-center gap-2">
          <Sparkles className="w-5 h-5 text-amber-400" />
          <h3 className="text-sm font-bold text-white uppercase tracking-wider">
            Optimasi Hasil & Profit
          </h3>
        </div>
        <div className="text-right">
          <span className="text-[10px] text-slate-500 block uppercase">Est. Gain / Hari</span>
          <span className="text-base font-black font-mono text-emerald-400">
            +{gainPerDay.toFixed(2)} /hari
          </span>
          <span className="block text-[10px] text-slate-500 font-mono">
            +{totalGain30D.toFixed(2)} BTC / 30 hari
          </span>
          <span className="block text-[10px] text-slate-500 font-mono">
            langsung (spec sekarang): {immediateGainPerDay >= 0 ? '+' : ''}
            {immediateGainPerDay.toFixed(2)} /hari
          </span>
        </div>
      </div>

      {/* METRIC COMPARISON CARDS */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 font-mono">
        {/* PROFIT PER DAY */}
        <div className="bg-slate-900/60 border border-slate-800/50 rounded-lg p-3">
          <div className="text-[10px] text-slate-400 font-sans uppercase mb-1 flex items-center justify-between">
            <span>Profit / Hari</span>
            <span className={`text-[10px] font-bold ${profitDelta >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
              {profitDelta >= 0 ? '+' : ''}{profitDelta.toFixed(2)}
            </span>
          </div>
          <div className="flex items-center justify-between text-xs sm:text-sm">
            <span className="text-slate-400">{currentProfitPerDay.toFixed(2)}</span>
            <ArrowRight className="w-3.5 h-3.5 text-slate-600" />
            <span className="text-emerald-400 font-bold">{optimizedProfitPerDay.toFixed(2)}</span>
          </div>
          {typeof totalCompanies === 'number' && totalCompanies > 0 && (
            <div className="mt-1 text-[9px] text-slate-500 font-sans">
              {activeCompanies ?? totalCompanies} pabrik aktif dari {totalCompanies}; produksi karyawan saja
              (engine tidak dihitung); pabrik paused = 0 PP & 0 upah
            </div>
          )}
        </div>

        {/* PP PER DAY */}
        <div className="bg-slate-900/60 border border-slate-800/50 rounded-lg p-3">
          <div className="text-[10px] text-slate-400 font-sans uppercase mb-1 flex items-center justify-between">
            <span>Production Points / Hari</span>
            <span className={`text-[10px] font-bold ${ppDelta >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
              {ppDelta >= 0 ? '+' : ''}{ppDelta.toFixed(1)} PP
            </span>
          </div>
          <div className="flex items-center justify-between text-xs sm:text-sm">
            <span className="text-slate-400">{currentPPPerDay.toFixed(1)}</span>
            <ArrowRight className="w-3.5 h-3.5 text-slate-600" />
            <span className="text-emerald-400 font-bold">{optimizedPPPerDay.toFixed(1)}</span>
          </div>
        </div>

        {/* WAGES PER DAY */}
        <div className="bg-slate-900/60 border border-slate-800/50 rounded-lg p-3">
          <div className="text-[10px] text-slate-400 font-sans uppercase mb-1 flex items-center justify-between">
            <span>Total Upah / Hari</span>
            <span className={`text-[10px] font-bold ${wagesDelta <= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
              {wagesDelta <= 0 ? '' : '+'}{wagesDelta.toFixed(2)}
            </span>
          </div>
          <div className="flex items-center justify-between text-xs sm:text-sm">
            <span className="text-slate-400">{currentWagesPerDay.toFixed(2)}</span>
            <ArrowRight className="w-3.5 h-3.5 text-slate-600" />
            <span className="text-slate-200 font-bold">{optimizedWagesPerDay.toFixed(2)}</span>
          </div>
        </div>
      </div>

      <div className="text-[11px] text-slate-400 bg-slate-900/40 border border-slate-800/50 rounded-lg p-2.5 flex items-center justify-between">
        <span className="flex items-center gap-1.5">
          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          Rencana optimasi siap dengan <b>{stepsCount} langkah</b> efisien.
        </span>
        <span className="text-[10px] text-slate-500">Asumsi spesialisasi max 20 poin (≈20 hari)</span>
      </div>
    </div>
  );
}
