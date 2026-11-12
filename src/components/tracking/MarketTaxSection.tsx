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
export default function MarketTaxSection({ model }: { model: TrackingViewModel }) {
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
        <div className={`bg-[#0C0D13] border border-slate-800/50 rounded-2xl overflow-hidden min-w-0 ${show('income')}`}>
          <div className="px-3 py-2.5 border-b border-slate-800/25 flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
              <Coins className="w-3.5 h-3.5 text-emerald-400" /> Pajak Market
            </h3>
            <span className="text-[10px] text-slate-500">
              {tax ? `${tax.aggregate.txCount.toLocaleString('id-ID')} penjualan` : '…'}
            </span>
          </div>

          {taxLoading && (
            <div className="p-8 flex flex-col items-center justify-center gap-2">
              <RefreshCw className="w-5 h-5 animate-spin text-sky-500" />
              <span className="text-xs text-slate-400">Mengumpulkan data pajak…</span>
            </div>
          )}
          {taxError && (
            <div className="m-3 bg-rose-950/20 border border-rose-500/30 rounded-xl p-4 flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div>
                <h4 className="text-sm font-bold text-rose-400">Gagal memuat pajak market</h4>
                <p className="text-xs text-rose-300/70 mt-1">{taxError}</p>
              </div>
            </div>
          )}

          {!taxLoading && !taxError && tax && (
            <div className="p-3 space-y-3">
              {ingesting && (
                <div className="bg-[#12141C] border border-sky-500/20 rounded-xl p-3">
                  <div className="flex items-center justify-between text-[11px] mb-1.5">
                    <span className="text-sky-300 font-semibold flex items-center gap-1.5">
                      <RefreshCw className="w-3 h-3 animate-spin" /> Mengumpulkan transaksi…
                    </span>
                    <span className="text-slate-500 font-mono">
                      {tax.ingest.oldestSeen ? `sampai ${formatDate(tax.ingest.oldestSeen)}` : ''} · {pollCount} batch
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                    <div className="h-full bg-sky-500 rounded-full animate-pulse" style={{ width: '60%' }} />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl p-3">
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                    <Wallet className="w-3 h-3" /> Pajak Masuk
                  </div>
                  <div className="text-lg font-black font-mono text-emerald-400 flex items-center gap-1 mt-1">
                    {formatMoney(tax.aggregate.totalTax)} <CurrencyIcon className="w-3.5 h-3.5" />
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">1% kas negara</div>
                </div>
                <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl p-3">
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                    <TrendingUp className="w-3 h-3" /> Volume
                  </div>
                  <div className="text-lg font-black font-mono text-slate-100 flex items-center gap-1 mt-1">
                    {formatMoney(tax.aggregate.totalVolume)} <CurrencyIcon className="w-3.5 h-3.5" />
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">nilai penjualan</div>
                </div>
                <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl p-3">
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                    <Package className="w-3 h-3" /> Transaksi
                  </div>
                  <div className="text-lg font-black font-mono text-slate-100 mt-1">
                    {tax.aggregate.txCount.toLocaleString('id-ID')}
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">penjualan gear</div>
                </div>
                <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl p-3">
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                    <Radar className="w-3 h-3" /> Penjual
                  </div>
                  <div className="text-lg font-black font-mono text-slate-100 mt-1">
                    {tax.aggregate.sellerCount.toLocaleString('id-ID')}
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">dari {tax.citizenCount} citizen</div>
                </div>
              </div>

              {tax.topSellers.length > 0 && (
                <>
                  <div className="hidden sm:block overflow-x-auto max-h-72 overflow-y-auto rounded-xl border border-slate-800/50">
                    <table className="w-full text-left text-xs min-w-[480px]">
                      <thead className="sticky top-0 bg-[#12141C]">
                        <tr className="text-[9px] uppercase tracking-wider text-slate-500 border-b border-slate-800/25">
                          <th className="px-3 py-2 font-bold">Top Seller</th>
                          <th className="px-3 py-2 font-bold text-right">Penjualan</th>
                          <th className="px-3 py-2 font-bold text-right">Pajak</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tax.topSellers.map((s) => (
                          <tr key={s.sellerId} className="border-b border-slate-800/25 hover:bg-slate-800/20">
                            <td className="px-3 py-2 font-semibold text-slate-200">
                              <div className="flex items-center gap-2">
                                <Avatar url={avatarFor(s.sellerId, s.avatarUrl)} name={s.name} />
                                <span>{s.name}</span>
                              </div>
                            </td>
                            <td className="px-3 py-2 text-right font-mono text-slate-300">{formatFullMoney(s.volume)}</td>
                            <td className="px-3 py-2 text-right font-mono font-bold text-emerald-400">
                              +{formatFullMoney(s.tax)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="sm:hidden max-h-72 overflow-y-auto space-y-1.5">
                    {tax.topSellers.map((s) => (
                      <div key={s.sellerId} className="flex items-center gap-2.5 bg-[#12141C] border border-slate-800/50 rounded-xl px-2.5 py-2">
                        <Avatar url={avatarFor(s.sellerId, s.avatarUrl)} name={s.name} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-semibold text-slate-200" title={s.name}>{s.name}</div>
                          <div className="font-mono text-[10px] text-slate-500">jual {formatFullMoney(s.volume)}</div>
                        </div>
                        <div className="shrink-0 text-right">
                          <div className="font-mono text-xs font-bold text-emerald-400">+{formatFullMoney(s.tax)}</div>
                          <div className="text-[9px] uppercase text-slate-600">pajak</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {tax.recent.length > 0 && (
                <div>
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider mb-1.5 flex items-center gap-1">
                    <History className="w-3 h-3" /> Penjualan kena pajak terbaru
                  </div>
                  <div className="hidden sm:block overflow-x-auto max-h-72 overflow-y-auto rounded-xl border border-slate-800/50">
                    <table className="w-full text-left text-xs min-w-[560px]">
                      <thead className="sticky top-0 bg-[#12141C]">
                        <tr className="text-[9px] uppercase tracking-wider text-slate-500 border-b border-slate-800/25">
                          <th className="px-3 py-2 font-bold">Waktu</th>
                          <th className="px-3 py-2 font-bold">Item</th>
                          <th className="px-3 py-2 font-bold">Seller</th>
                          <th className="px-3 py-2 font-bold text-right">Laku</th>
                          <th className="px-3 py-2 font-bold text-right">Pajak</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tax.recent.map((t) => (
                          <tr key={t.txId} className="border-b border-slate-800/25 hover:bg-slate-800/20">
                            <td className="px-3 py-2 text-slate-400 whitespace-nowrap">{formatDate(t.soldAt)}</td>
                            <td className="px-3 py-2">
                              <div className="flex items-center gap-2">
                                <div className="w-5 h-5 shrink-0 flex items-center justify-center">
                                  <ItemIcon itemCode={t.itemCode} size="sm" className="w-full h-full object-contain" />
                                </div>
                                <span className="font-semibold text-slate-200">{getItemName(t.itemCode)}</span>
                              </div>
                            </td>
                            <td className="px-3 py-2 text-slate-300">
                              <div className="flex items-center gap-2">
                                <Avatar url={avatarFor(t.sellerId, t.sellerAvatar)} name={t.sellerName} />
                                <span>{t.sellerName}</span>
                              </div>
                            </td>
                            <td className="px-3 py-2 text-right font-mono text-slate-300">{formatFullMoney(t.money)}</td>
                            <td className="px-3 py-2 text-right font-mono font-bold text-emerald-400">
                              +{formatFullMoney(t.tax)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="sm:hidden max-h-72 overflow-y-auto space-y-1.5">
                    {tax.recent.map((t) => (
                      <div key={t.txId} className="flex items-center gap-2.5 bg-[#12141C] border border-slate-800/50 rounded-xl px-2.5 py-2">
                        <div className="w-6 h-6 shrink-0 flex items-center justify-center">
                          <ItemIcon itemCode={t.itemCode} size="sm" className="w-full h-full object-contain" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-semibold text-slate-200" title={getItemName(t.itemCode)}>{getItemName(t.itemCode)}</div>
                          <div className="flex items-center gap-1.5 text-[10px] text-slate-500 min-w-0">
                            <Avatar url={avatarFor(t.sellerId, t.sellerAvatar)} name={t.sellerName} />
                            <span className="truncate">{t.sellerName}</span>
                            <span className="text-slate-600 shrink-0">· {formatDate(t.soldAt)}</span>
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          <div className="font-mono text-xs font-bold text-emerald-400">+{formatFullMoney(t.tax)}</div>
                          <div className="font-mono text-[9px] text-slate-500">laku {formatFullMoney(t.money)}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {tax.weeks.length > 0 && (
                <div>
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                    Arsip minggu
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {tax.weeks.map((w) => (
                      <button
                        key={w.weekStart}
                        onClick={() => setWeekStart(w.weekStart)}
                        className={`text-[11px] font-mono px-2.5 py-1 rounded-lg border transition cursor-pointer ${w.weekStart === weekStart
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : 'bg-[#12141C] text-slate-400 border-slate-800/50 hover:border-slate-600'
                          }`}
                      >
                        {w.weekStart.slice(8, 10)}/{(Number(w.weekStart.slice(5, 7)))} · {formatMoney(w.totalTax)}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
  );
}

