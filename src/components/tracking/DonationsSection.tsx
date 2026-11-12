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
export default function DonationsSection({ model }: { model: TrackingViewModel }) {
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
        <div className={`bg-[#0C0D13] border border-slate-800/50 rounded-2xl overflow-hidden min-w-0 ${sub === 'income' ? 'block' : 'hidden'} lg:block`}>
            <div className="px-3 py-2.5 border-b border-slate-800/25 flex items-center justify-between">
              <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                <DonationIcon className="w-3.5 h-3.5 text-amber-400" /> Donasi Mingguan
              </h3>
              <span className="text-[10px] text-slate-500">
                {donation ? `${formatFullMoney(donation.week.total)} minggu ini · ${formatFullMoney(donation.month.total)} bulan ini` : '…'}
              </span>
            </div>

            {donLoading && (
              <div className="p-8 flex flex-col items-center justify-center gap-2">
                <RefreshCw className="w-5 h-5 animate-spin text-sky-500" />
                <span className="text-xs text-slate-400">Memuat donasi…</span>
              </div>
            )}
            {donError && (
              <div className="m-3 bg-rose-950/20 border border-rose-500/30 rounded-xl p-4 flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                <div>
                  <h4 className="text-sm font-bold text-rose-400">Gagal memuat donasi</h4>
                  <p className="text-xs text-rose-300/70 mt-1">{donError}</p>
                </div>
              </div>
            )}

            {!donLoading && !donError && donation && (
              <div className="p-3 space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl p-3">
                    <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                      <Wallet className="w-3 h-3" /> Total
                    </div>
                    <div className="text-lg font-black font-mono text-slate-100 flex items-center gap-1 mt-1">
                      {formatMoney(donation.week.total)} <CurrencyIcon className="w-3.5 h-3.5" />
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">minggu ini</div>
                  </div>
                  <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl p-3">
                    <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                      <History className="w-3 h-3" /> Donasi
                    </div>
                    <div className="text-lg font-black font-mono text-slate-100 mt-1">
                      {donation.week.count.toLocaleString('id-ID')}×
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">pemberian</div>
                  </div>
                  <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl p-3">
                    <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                      <HandCoins className="w-3 h-3" /> Donatur
                    </div>
                    <div className="text-lg font-black font-mono text-slate-100 mt-1">
                      {donation.week.donors.toLocaleString('id-ID')}
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">unik minggu ini</div>
                  </div>
                  <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl p-3">
                    <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                      <TrendingUp className="w-3 h-3" /> Bulan Ini
                    </div>
                    <div className="text-lg font-black font-mono text-slate-100 flex items-center gap-1 mt-1">
                      {formatMoney(donation.month.total)} <CurrencyIcon className="w-3.5 h-3.5" />
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">{donation.month.month}</div>
                  </div>
                </div>

                <div className="relative">
                  <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={donorSearch}
                    onChange={(e) => setDonorSearch(e.target.value)}
                    placeholder="Cari donatur…"
                    className="w-full bg-[#08090C] border border-slate-800/50 focus:border-sky-500/50 rounded-xl pl-9 pr-3 py-2 text-sm text-slate-200 outline-none placeholder:text-slate-600"
                  />
                </div>

                {filteredTopDonors.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    Belum ada donasi minggu ini.
                  </div>
                ) : (
                  <>
                    <div className="hidden sm:block overflow-x-auto max-h-80 overflow-y-auto rounded-xl border border-slate-800/50">
                      <table className="w-full text-left text-xs min-w-[520px]">
                        <thead className="sticky top-0 bg-[#12141C]">
                          <tr className="text-[9px] uppercase tracking-wider text-slate-500 border-b border-slate-800/25">
                            <th className="px-3 py-2 font-bold">Top Donatur</th>
                            <th className="px-3 py-2 font-bold text-right">Total</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredTopDonors.map((d) => (
                            <tr key={d.userId} className="border-b border-slate-800/25 hover:bg-slate-800/20">
                              <td className="px-3 py-2 font-semibold text-slate-200">
                                <div className="flex items-center gap-2">
                                  <Avatar url={avatarFor(d.userId, d.avatarUrl)} name={donorName(d.userId, d.username)} />
                                  <span>{donorName(d.userId, d.username)}</span>
                                </div>
                              </td>
                              <td className="px-3 py-2 text-right font-mono text-amber-300">
                                {formatFullMoney(d.total)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="sm:hidden max-h-80 overflow-y-auto space-y-1.5">
                      {filteredTopDonors.map((d) => (
                        <div key={d.userId} className="flex items-center gap-2.5 bg-[#12141C] border border-slate-800/50 rounded-xl px-2.5 py-2">
                          <Avatar url={avatarFor(d.userId, d.avatarUrl)} name={donorName(d.userId, d.username)} />
                          <span className="min-w-0 flex-1 truncate text-xs font-semibold text-slate-200">
                            {donorName(d.userId, d.username)}
                          </span>
                          <span className="shrink-0 font-mono text-xs text-amber-300">{formatFullMoney(d.total)}</span>
                        </div>
                      ))}
                    </div>

                    {(donation.recent?.length || 0) > 0 && (
                      <div className="mt-6 space-y-3">
                        <div className="flex items-center justify-between px-1">
                          <h4 className="text-[10px] font-bold text-slate-500 uppercase tracking-widest flex items-center gap-1.5">
                            <History className="w-3 h-3" /> Riwayat Donasi Terbaru
                          </h4>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-60 overflow-y-auto pr-1">
                          {donation.recent.map((e, i) => (
                            <div key={i} className="bg-[#12141C]/50 border border-slate-800/50 rounded-xl p-2.5 flex items-center gap-3">
                              <Avatar url={avatarFor(e.donorId, e.donorAvatar)} name={donorName(e.donorId, e.donorName)} />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[11px] font-bold text-slate-200 truncate">{donorName(e.donorId, e.donorName)}</span>
                                  <span className="text-[11px] font-black font-mono text-amber-400 shrink-0">+{formatMoney(e.money)}</span>
                                </div>
                                <div className="text-[9px] text-slate-500 mt-0.5">{fmtWIB(e.at)}</div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
  );
}

