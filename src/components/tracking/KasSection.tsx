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
export default function KasSection({ model }: { model: TrackingViewModel }) {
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
        <div className="bg-[#0C0D13] border border-slate-800/50 rounded-2xl overflow-hidden min-w-0 lg:col-span-2">
          <div className="px-3 py-2.5 border-b border-slate-800/25 flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
              <Wallet className="w-3.5 h-3.5 text-emerald-400" /> Kas Negara — Income & Spendings
            </h3>
            <span className="text-[10px] text-slate-500">
              {kasWeek
                ? `minggu ${kasWeek.yearWeek} · ${formatFullMoney(kasDaily.incomeTotal - kasDaily.spendTotal)} net · saldo ${formatFullMoney(Number(kasWeek.balance) || 0)}`
                : kasLoading
                  ? '…'
                  : ''}
            </span>
          </div>

          {kasLoading && (
            <div className="p-8 flex flex-col items-center justify-center gap-2">
              <RefreshCw className="w-5 h-5 animate-spin text-sky-500" />
              <span className="text-xs text-slate-400">Memuat kas negara…</span>
            </div>
          )}
          {kasError && (
            <div className="m-3 bg-rose-950/20 border border-rose-500/30 rounded-xl p-4 flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div>
                <h4 className="text-sm font-bold text-rose-400">Gagal memuat kas negara</h4>
                <p className="text-xs text-rose-300/70 mt-1">{kasError}</p>
              </div>
            </div>
          )}
          {!kasLoading && !kasError && !kasWeek && !kasDaily.hasAny && (
            <div className="p-8 text-center text-xs text-slate-500">
              Belum ada data untuk minggu ini — riwayat kas tersedia sejak 2025-01, atau minggu ini belum tercatat.
            </div>
          )}

          {!kasLoading && !kasError && !kasWeek && kasDaily.hasAny && (
            <div className="p-3 space-y-3">
              <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl overflow-hidden">
                <div className="px-3 py-2 border-b border-slate-800/25 text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                  Income
                </div>
                {kasDaily.income.map((r, i) => (
                  <div
                    key={`${r.label}-${i}`}
                    className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-slate-800/25 last:border-0"
                  >
                    <span className="text-xs text-slate-300">{r.label}</span>
                    <span className="text-xs font-mono text-emerald-400">
                      {r.ready ? formatFullMoney(r.value) : '—'}
                    </span>
                  </div>
                ))}
                <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-t border-slate-700 bg-emerald-500/5">
                  <span className="text-xs font-bold text-slate-200">Total</span>
                  <span className="text-xs font-bold font-mono text-emerald-400">
                    {formatFullMoney(kasDaily.incomeTotal)}
                  </span>
                </div>
              </div>

              <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl overflow-hidden">
                <div className="px-3 py-2 border-b border-slate-800/25 text-[10px] font-bold uppercase tracking-wider text-rose-400">
                  Spendings
                </div>
                {kasDaily.spending.map((r, i) => (
                  <div
                    key={`${r.label}-${i}`}
                    className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-slate-800/25 last:border-0"
                  >
                    <span className="text-xs text-slate-300">{r.label}</span>
                    <span className="text-xs font-mono text-rose-400">
                      {r.ready ? `-${formatFullMoney(r.value)}` : '—'}
                    </span>
                  </div>
                ))}
                <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-t border-slate-700 bg-rose-500/5">
                  <span className="text-xs font-bold text-slate-200">Total</span>
                  <span className="text-xs font-bold font-mono text-rose-400">
                    -{formatFullMoney(kasDaily.spendTotal)}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 px-3 py-2 bg-[#12141C] border border-slate-800/50 rounded-2xl">
                <span className="text-xs font-bold text-slate-300">Weekly balance</span>
                <span
                  className={`text-sm font-bold font-mono ${kasDaily.balance >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}
                >
                  {formatFullMoney(kasDaily.balance)}
                </span>
              </div>

              <div className="text-[10px] text-slate-600">
                Angka total per minggu · pajak wage {wageTaxData?.coverage?.daysCollected ?? 0} hari data ·{' '}
                {wageTaxData?.coverage?.factoriesCount ?? 0} pabrik terpetakan
              </div>
            </div>
          )}

          {!kasLoading && !kasError && kasWeek && (
            <div className="p-3 space-y-3">
              {/* KPI */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl p-3">
                  <div className="text-[10px] text-slate-500 uppercase tracking-wider">Total Income</div>
                  <div className="text-sm font-bold text-emerald-400 font-mono mt-0.5">{formatFullMoney(kasIncomeTotal)}</div>
                </div>
                <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl p-3">
                  <div className="text-[10px] text-slate-500 uppercase tracking-wider">Total Spendings</div>
                  <div className="text-sm font-bold text-rose-400 font-mono mt-0.5">-{formatFullMoney(kasSpendTotal)}</div>
                </div>
                <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl p-3">
                  <div className="text-[10px] text-slate-500 uppercase tracking-wider">Saldo Minggu Ini</div>
                  <div className={`text-sm font-bold font-mono mt-0.5 ${(Number(kasWeek.balance) || 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {formatFullMoney(Number(kasWeek.balance) || 0)}
                  </div>
                </div>
                <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl p-3">
                  <div className="text-[10px] text-slate-500 uppercase tracking-wider">Total</div>
                  <div className="text-sm font-bold text-slate-200 font-mono mt-0.5">{formatFullMoney(Number(kasWeek.total) || 0)}</div>
                  {kasPrevWeek && (
                    <div className="text-[10px] text-slate-600 mt-0.5">
                      Δ saldo: {formatFullMoney((Number(kasWeek.balance) || 0) - (Number(kasPrevWeek.balance) || 0))}
                    </div>
                  )}
                </div>
              </div>

              {/* Rincian formula Regions Development */}
              {kasBreakdown && (
                <div className="bg-[#12141C] border border-slate-800/50 rounded-xl px-3 py-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-500">
                  <span className="font-bold text-slate-400 uppercase tracking-wider">Rincian Regions Development</span>
                  <span>
                    Σ dev <b className="text-slate-300 font-mono">{formatFullMoney(kasBreakdown.sumDev)}</b>
                  </span>
                  <span>· {kasBreakdown.partyLabel}</span>
                  <span>· Rare Earths +{kasBreakdown.resourcePercent}%</span>
                  <span>
                    · estimasi{' '}
                    <b className="text-slate-300 font-mono">{formatFullMoney(kasBreakdown.estimatePerDay)}</b>/hari
                  </span>
                  <span>
                    · aktual{' '}
                    <b className="text-sky-300 font-mono">{formatFullMoney(kasDevPerDay)}</b>/hari ({kasCredits} kredit 00:00 UTC)
                  </span>
                </div>
              )}

              {/* Tabel income + spending (desktop 2 kolom, mobile menumpuk) */}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl overflow-hidden">
                  <div className="px-3 py-2 border-b border-slate-800/25 text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                    Income · {formatFullMoney(kasIncomeTotal)}
                  </div>
                  {kasIncomeRows.length === 0 && (
                    <div className="px-3 py-4 text-xs text-slate-600">Belum ada pemasukan minggu ini.</div>
                  )}
                  {kasIncomeRows.map(([k, v]) => (
                    <div key={k} className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-slate-800/25 last:border-0">
                      <span className="text-xs text-slate-300 truncate">
                        {kasLabel(KAS_INCOME_LABEL, k)}
                      </span>
                      <span className="text-xs font-mono font-bold text-emerald-400 shrink-0">
                        {formatFullMoney(Number(v) || 0)}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl overflow-hidden">
                  <div className="px-3 py-2 border-b border-slate-800/25 text-[10px] font-bold uppercase tracking-wider text-rose-400">
                    Spendings · -{formatFullMoney(kasSpendTotal)}
                  </div>
                  {kasSpendRows.length === 0 && (
                    <div className="px-3 py-4 text-xs text-slate-600">Belum ada pengeluaran minggu ini.</div>
                  )}
                  {kasSpendRows.map(([k, v]) => (
                    <div key={k} className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-slate-800/25 last:border-0">
                      <span className="text-xs text-slate-300 truncate">{kasLabel(KAS_SPEND_LABEL, k)}</span>
                      <span className="text-xs font-mono font-bold text-rose-400 shrink-0">
                        -{formatFullMoney(Math.abs(Number(v) || 0))}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="text-[10px] text-slate-600">
                Sumber: inventoryAccount.getInventoryAccounts (riwayat sejak 2025-01) · minggu game = Senin 00:00 UTC (Senin
                07:00 WIB) · update terakhir {kasWeek.updatedAt ? formatDate(kasWeek.updatedAt) : '-'}
              </div>
            </div>
          )}
        </div>
  );
}

