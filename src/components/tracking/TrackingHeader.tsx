import React from 'react';
import {
  Search,
  RefreshCw,
  TrendingUp,
  Wallet,
  Package,
  History,
  AlertCircle,
  ChevronRight,
  ChevronLeft,
  Radar,
  Coins,
  HandCoins,
} from 'lucide-react';
import CurrencyIcon from '../CurrencyIcon';
import ErrorBoundary from '../ErrorBoundary';
import ItemIcon, { hasItemImage } from '../ItemIcon';
import DonationIcon from '../DonationIcon';
import Avatar from './Avatar';
import {
  DAY_ID,
  GOV_ROLE_LABEL,
  KAS_INCOME_LABEL,
  KAS_SPEND_LABEL,
  MONTH_ID,
  compactWeekLabel,
  fmtWIB,
  formatDate,
  formatFullMoney,
  formatMoney,
  formatUnitPrice,
  getItemName,
  groupWarItemsByRegion,
  isoWeekKey,
  kasLabel,
  mondayOf,
  shiftWeek,
  weekLabel,
} from './helpers';
import type { TrackingViewModel } from './viewModel';
export default function TrackingHeader({ model }: { model: TrackingViewModel }) {
  const {
    countryId,
    weekStart,
    setWeekStart,
    isCurrentWeek,
    sub,
    setSub,
    show,
    refreshAll,
    donation,
    donLoading,
    donError,
    donorSearch,
    setDonorSearch,
    tax,
    taxLoading,
    taxError,
    ingesting,
    pollCount,
    fifoFlips,
    fifoRealized,
    fifoLoading,
    fifoWinRate,
    fifoGross,
    fifoRecent,
    openBuys,
    openSells,
    openBuyLocked,
    openSellExpected,
    pnl,
    pnlLoading,
    pnlError,
    loadPnl,
    donationMonth,
    loadDonations,
    donorName,
    avatarFor,
    filteredTopDonors,
    costs,
    costsLoading,
    costsError,
    costsIngesting,
    battleOrders,
    spendDays,
    openDay,
    setOpenDay,
    openWeek,
    setOpenWeek,
    warOpenWeek,
    setWarOpenWeek,
    warOpenDay,
    setWarOpenDay,
    oilOpen,
    setOilOpen,
    startCostsPoll,
    kasWeeks,
    kasLoading,
    kasError,
    kasBreakdown,
    wageTaxData,
    loadKas,
    kasWeek,
    kasPrevWeek,
    kasIncomeTotal,
    kasSpendTotal,
    kasCredits,
    kasDaily,
    warCompactRows,
    kasIncomeRows,
    kasSpendRows,
    kasDevPerDay,
  } = model;
  return (
      <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl p-3 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Tracking Negara</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="bg-[#0C0D13] border border-slate-800/50 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-300">
              Indonesia
            </span>
            <button
              onClick={refreshAll}
              disabled={donLoading}
              className="flex items-center gap-1.5 text-slate-400 hover:text-white text-xs px-2.5 py-1.5 rounded-lg border border-slate-800/50 hover:border-slate-700 transition duration-150 cursor-pointer disabled:text-slate-600 disabled:cursor-not-allowed"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${donLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>
        <div className="lg:hidden sticky top-0 z-10 -mx-1 px-1 py-1.5 bg-[#07080D]">
          <div className="flex gap-1 p-1 rounded-xl border border-slate-800/50 bg-[#0C0D13]">
            {([
              ['rincian', 'Rincian'],
              ['income', 'Income'],
              ['spending', 'Spending']
            ] as const).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setSub(id)}
                className={`flex-1 py-1.5 text-[11px] rounded-lg transition cursor-pointer ${sub === id ? 'bg-emerald-500/15 text-emerald-400 font-bold' : 'text-slate-400'
                  }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Navigator minggu Senin–Senin */}
        <div className="flex items-center justify-between gap-2 bg-[#08090C] border border-slate-800/50 rounded-xl px-2 py-1.5">
          <button
            onClick={() => setWeekStart((w) => shiftWeek(w, -1))}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/60 transition cursor-pointer"
            aria-label="Minggu sebelumnya"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="text-center min-w-0">
            <div className="text-xs font-bold text-slate-200 truncate hidden min-[420px]:block">{weekLabel(weekStart)}</div>
            <div className="text-xs font-bold text-slate-200 min-[420px]:hidden">{compactWeekLabel(weekStart)}</div>
            {!isCurrentWeek && (
              <button
                onClick={() => setWeekStart(mondayOf(new Date()))}
                className="text-[10px] text-sky-400 hover:text-sky-300 font-semibold transition cursor-pointer"
              >
                ← Kembali ke minggu ini
              </button>
            )}
          </div>
          <button
            onClick={() => !isCurrentWeek && setWeekStart((w) => shiftWeek(w, 1))}
            disabled={isCurrentWeek}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/60 transition cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
            aria-label="Minggu berikutnya"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
  );
}

