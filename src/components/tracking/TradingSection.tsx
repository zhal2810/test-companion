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
export default function TradingSection({ model }: { model: TrackingViewModel }) {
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
        <div className={`bg-[#0C0D13] border border-slate-800/50 rounded-2xl overflow-hidden min-w-0 ${show('rincian')}`}>
          <div className="px-3 py-2.5 border-b border-slate-800/25 flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
              <TrendingUp className="w-3.5 h-3.5 text-sky-400" /> Trading INDONESIA
            </h3>
            <span className="text-[10px] text-slate-500">
              {pnl ? `minggu ${new Date(weekStart).toLocaleDateString('id-ID', {day: 'numeric', month: 'short'})} · ${pnl.txCount.toLocaleString('id-ID')} transaksi` : '…'}
            </span>
          </div>

          {pnlLoading && (
            <div className="p-8 flex flex-col items-center justify-center gap-2">
              <RefreshCw className="w-5 h-5 animate-spin text-sky-500" />
              <span className="text-xs text-slate-400">Memuat P&amp;L…</span>
            </div>
          )}
          {pnlError && (
            <div className="m-3 bg-rose-950/20 border border-rose-500/30 rounded-xl p-4 flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div>
                <h4 className="text-sm font-bold text-rose-400">Gagal memuat P&amp;L</h4>
                <p className="text-xs text-rose-300/70 mt-1">{pnlError}</p>
              </div>
            </div>
          )}

          {!pnlLoading && !pnlError && pnl && (
            <div className="p-3 space-y-3">
              <div className="grid grid-cols-3 gap-2.5">
                <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl p-3">
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                    <Wallet className="w-3 h-3" /> Belanja
                  </div>
                  <div className="text-lg font-black font-mono text-rose-400 flex items-center gap-1 mt-1">
                    {formatMoney(pnl.totalBuy)} <CurrencyIcon className="w-3.5 h-3.5" />
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">{pnl.buyCount.toLocaleString('id-ID')}× beli</div>
                </div>
                <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl p-3">
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                    <TrendingUp className="w-3 h-3" /> Pendapatan
                  </div>
                  <div className="text-lg font-black font-mono text-emerald-400 flex items-center gap-1 mt-1">
                    {formatMoney(pnl.totalSell)} <CurrencyIcon className="w-3.5 h-3.5" />
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">{pnl.sellCount.toLocaleString('id-ID')}× jual</div>
                </div>
                <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl p-3">
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                    <Package className="w-3 h-3" /> Net
                  </div>
                  <div className={`text-lg font-black font-mono mt-1 flex items-center gap-1 ${pnl.net >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {pnl.net >= 0 ? '+' : ''}{formatMoney(pnl.net)} <CurrencyIcon className="w-3.5 h-3.5" />
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">{pnl.net >= 0 ? 'surplus' : 'defisit'}</div>
                </div>
              </div>

              {/* FIFO REALIZED — hanya yang sudah laku (stok awal = 0) */}
              <div className="bg-[#12141C] border border-emerald-500/25 rounded-2xl p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div>
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Realized FIFO</div>
                  <div className={`text-xl font-black font-mono mt-0.5 ${fifoRealized >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {fifoLoading ? '…' : `${fifoRealized >= 0 ? '+' : ''}${formatMoney(fifoRealized)}`}
                  </div>
                </div>
                <div className="text-left sm:text-right text-[11px] font-mono space-y-0.5">
                  <div className="text-slate-400">{fifoFlips.length} flip · win {fifoWinRate.toFixed(0)}%</div>
                  <div className="text-slate-500">
                    <span className="text-emerald-400/80">+{formatMoney(fifoGross.win)} ({fifoGross.winCount})</span>
                    {' · '}
                    <span className="text-rose-400/80">-{formatMoney(fifoGross.loss)} ({fifoGross.lossCount})</span>
                  </div>
                </div>
              </div>

              {fifoFlips.length > 0 && (
                <div>
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                    Flip selesai (FIFO)
                  </div>
                  <div className="hidden sm:block overflow-x-auto max-h-30 overflow-y-auto rounded-xl border border-slate-800/50">
                    <table className="w-full text-left text-[11px] min-w-0">
                      <thead className="sticky top-0 bg-[#12141C]">
                        <tr className="text-[9px] uppercase tracking-wider text-slate-500 border-b border-slate-800/25">
                          <th className="px-2 py-1.5 font-bold">Item</th>
                          <th className="px-2 py-1.5 font-bold text-right">Beli</th>
                          <th className="px-2 py-1.5 font-bold text-right">Jual</th>
                          <th className="px-2 py-1.5 font-bold text-right">Qty</th>
                          <th className="px-2 py-1.5 font-bold text-right">Selesai</th>
                          <th className="px-2 py-1.5 font-bold text-right">Profit</th>
                        </tr>
                      </thead>
                      <tbody>
                        {fifoRecent.map((f, i) => (
                          <tr key={i} className="border-b border-slate-800/25 hover:bg-slate-800/20">
                            <td className="px-2 py-1.5">
                              <div className="flex items-center gap-1.5">
                                <div className="w-5 h-5 shrink-0 flex items-center justify-center">
                                  <ItemIcon itemCode={f.itemCode} size="sm" className="w-full h-full object-contain" />
                                </div>
                                <span className="font-semibold text-slate-200 truncate max-w-[110px]" title={getItemName(f.itemCode)}>{getItemName(f.itemCode)}</span>
                              </div>
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono text-amber-300 whitespace-nowrap">{formatUnitPrice(f.buyUnitPrice)}</td>
                            <td className="px-2 py-1.5 text-right font-mono text-sky-300 whitespace-nowrap">{formatUnitPrice(f.sellUnitPrice)}</td>
                            <td className="px-2 py-1.5 text-right font-mono text-slate-300 whitespace-nowrap">{f.buyQty.toLocaleString('id-ID')}</td>
                            <td className="px-2 py-1.5 text-right font-mono text-slate-400 whitespace-nowrap">{formatDate(new Date(f.sellTime).toISOString())}</td>
                            <td className={`px-2 py-1.5 text-right font-mono font-bold whitespace-nowrap ${f.profit >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {f.profit >= 0 ? '+' : ''}{formatFullMoney(f.profit)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="sm:hidden max-h-72 overflow-y-auto space-y-1.5">
                    {fifoRecent.map((f, i) => (
                      <div key={i} className="flex items-center gap-2.5 bg-[#12141C] border border-slate-800/50 rounded-xl px-2.5 py-2">
                        <div className="w-6 h-6 shrink-0 flex items-center justify-center">
                          <ItemIcon itemCode={f.itemCode} size="sm" className="w-full h-full object-contain" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-semibold text-slate-200" title={getItemName(f.itemCode)}>{getItemName(f.itemCode)}</div>
                          <div className="font-mono text-[10px] text-slate-500 truncate">
                            {f.buyQty.toLocaleString('id-ID')}u · <span className="text-amber-300">{formatUnitPrice(f.buyUnitPrice)}</span> → <span className="text-sky-300">{formatUnitPrice(f.sellUnitPrice)}</span>
                          </div>
                          <div className="font-mono text-[9px] text-slate-600">{formatDate(new Date(f.sellTime).toISOString())}</div>
                        </div>
                        <div className={`shrink-0 text-right font-mono text-xs font-bold ${f.profit >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {f.profit >= 0 ? '+' : ''}{formatFullMoney(f.profit)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {(openBuys.length > 0 || openSells.length > 0) && (
                <div>
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                    Antrian order
                  </div>
                  <div className="grid sm:grid-cols-2 gap-2.5 mb-2">
                    <div className="bg-[#12141C] border border-slate-800/50 rounded-xl p-2.5 flex items-center justify-between">
                      <span className="text-[11px] text-slate-400">Buy Orders Total :</span>
                      <span className="text-sm font-black font-mono text-sky-300">{formatFullMoney(openBuyLocked)}</span>
                    </div>
                    <div className="bg-[#12141C] border border-slate-800/50 rounded-xl p-2.5 flex items-center justify-between">
                      <span className="text-[11px] text-slate-400">Sell Orders Total : </span>
                      <span className="text-sm font-black font-mono text-slate-200">{formatFullMoney(openSellExpected)}</span>
                    </div>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-2.5">
                    {[
                      { title: 'Buy order', list: openBuys, accent: 'text-sky-400' },
                      { title: 'Sell order', list: openSells, accent: 'text-rose-400' },
                    ].map((tbl) => {
                      // Khusus blok ini: hanya tampilkan item yang punya gambar.
                      const rows = tbl.list.filter((o) => hasItemImage(o.itemCode)).slice(0, 20);
                      if (rows.length === 0) return null;
                      return (
                        <div key={tbl.title} className="overflow-x-auto max-h-64 overflow-y-auto rounded-xl border border-slate-800/50">
                          <table className="w-full text-left text-[11px] min-w-0">
                            <thead className="sticky top-0 bg-[#12141C]">
                              <tr className="text-[9px] uppercase tracking-wider text-slate-500 border-b border-slate-800/25">
                                <th className="px-2 py-1.5 font-bold" colSpan={3}>
                                  <span className={tbl.accent}>{tbl.title}</span>
                                  <span className="text-slate-600 font-mono"> · {rows.length}</span>
                                </th>
                              </tr>
                              <tr className="text-[9px] uppercase tracking-wider text-slate-600 border-b border-slate-800/25">
                                <th className="px-2 py-1 font-bold">Item</th>
                                <th className="px-2 py-1 font-bold text-right">Harga/u</th>
                                <th className="px-2 py-1 font-bold text-right">Qty</th>
                              </tr>
                            </thead>
                            <tbody>
                              {rows.map((o) => (
                                <tr key={o.id} className="border-b border-slate-800/25 hover:bg-slate-800/20">
                                  <td className="px-2 py-1.5">
                                    <div className="w-6 h-6 flex items-center justify-center" title={getItemName(o.itemCode)}>
                                      <ItemIcon itemCode={o.itemCode} size="sm" className="w-full h-full object-contain" />
                                    </div>
                                  </td>
                                  <td className="px-2 py-1.5 text-right font-mono text-slate-200 whitespace-nowrap">{formatUnitPrice(o.price)}</td>
                                  <td className="px-2 py-1.5 text-right font-mono text-slate-400 whitespace-nowrap">{o.quantity.toLocaleString('id-ID')}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {pnl.items.length > 0 && (
                <>
                  <div className="hidden sm:block overflow-x-auto max-h-30 overflow-y-auto rounded-xl border border-slate-800/50">
                    <table className="w-full text-left text-xs min-w-[520px]">
                      <thead className="sticky top-0 bg-[#12141C]">
                        <tr className="text-[9px] uppercase tracking-wider text-slate-500 border-b border-slate-800/25">
                          <th className="px-3 py-2 font-bold">Item</th>
                          <th className="px-3 py-2 font-bold text-right">Beli</th>
                          <th className="px-3 py-2 font-bold text-right">Jual</th>
                          <th className="px-3 py-2 font-bold text-right">Net</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pnl.items.map((it) => (
                          <tr key={it.itemCode} className="border-b border-slate-800/25 hover:bg-slate-800/20">
                            <td className="px-3 py-2">
                              <div className="flex items-center gap-2">
                                <div className="w-5 h-5 shrink-0 flex items-center justify-center">
                                  <ItemIcon itemCode={it.itemCode} size="sm" className="w-full h-full object-contain" />
                                </div>
                                <span className="font-semibold text-slate-200">{getItemName(it.itemCode)}</span>
                                <span className="text-[10px] text-slate-500 font-mono">{it.tx}×</span>
                              </div>
                            </td>
                            <td className="px-3 py-2 text-right font-mono text-rose-300">{formatFullMoney(it.buy)}</td>
                            <td className="px-3 py-2 text-right font-mono text-emerald-300">{formatFullMoney(it.sell)}</td>
                            <td className={`px-3 py-2 text-right font-mono font-bold ${it.net >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {it.net >= 0 ? '+' : ''}{formatFullMoney(it.net)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="sm:hidden max-h-72 overflow-y-auto space-y-1.5">
                    {pnl.items.map((it) => (
                      <div key={it.itemCode} className="flex items-center gap-2.5 bg-[#12141C] border border-slate-800/50 rounded-xl px-2.5 py-2">
                        <div className="w-6 h-6 shrink-0 flex items-center justify-center">
                          <ItemIcon itemCode={it.itemCode} size="sm" className="w-full h-full object-contain" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-semibold text-slate-200" title={getItemName(it.itemCode)}>{getItemName(it.itemCode)}</div>
                          <div className="font-mono text-[10px] text-slate-500">
                            {it.tx}× · beli <span className="text-rose-300">{formatFullMoney(it.buy)}</span> · jual <span className="text-emerald-300">{formatFullMoney(it.sell)}</span>
                          </div>
                        </div>
                        <div className={`shrink-0 text-right font-mono text-xs font-bold ${it.net >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {it.net >= 0 ? '+' : ''}{formatFullMoney(it.net)}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {(pnl.recent?.length || 0) > 0 && (
                <div>
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                    Riwayat transaksi
                  </div>
                  <div className="hidden sm:block overflow-x-auto max-h-30 overflow-y-auto rounded-xl border border-slate-800/50">
                    <table className="w-full text-left text-[11px] min-w-0">
                      <thead className="sticky top-0 bg-[#12141C]">
                        <tr className="text-[9px] uppercase tracking-wider text-slate-500 border-b border-slate-800/25">
                          <th className="px-2 py-1.5 font-bold">Waktu</th>
                          <th className="px-2 py-1.5 font-bold">Item</th>
                          <th className="px-2 py-1.5 font-bold">Tindakan</th>
                          <th className="px-2 py-1.5 font-bold">User</th>
                          <th className="px-2 py-1.5 font-bold text-right">Qty × Harga</th>
                          <th className="px-2 py-1.5 font-bold text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pnl.recent.map((t, i) => (
                          <tr key={`${t.at}-${i}`} className="border-b border-slate-800/25 hover:bg-slate-800/20">
                            <td className="px-2 py-1.5 text-slate-400 whitespace-nowrap">{formatDate(t.at)}</td>
                            <td className="px-2 py-1.5">
                              <div className="flex items-center gap-1.5">
                                <div className="w-5 h-5 shrink-0 flex items-center justify-center">
                                  <ItemIcon itemCode={t.itemCode} size="sm" className="w-full h-full object-contain" />
                                </div>
                                <span className="font-semibold text-slate-200 truncate max-w-[110px]" title={getItemName(t.itemCode)}>{getItemName(t.itemCode)}</span>
                              </div>
                            </td>
                            <td className="px-2 py-1.5">
                              {t.side === 'both' ? (
                                <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-slate-700 text-slate-200">B+J</span>
                              ) : t.side === 'sell' ? (
                                <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-rose-500/15 text-rose-400">JUAL</span>
                              ) : (
                                <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-emerald-500/15 text-emerald-400">BELI</span>
                              )}
                            </td>
                            <td className="px-2 py-1.5 text-slate-300 max-w-[110px] truncate" title={donorName(t.counterpartyId, t.counterpartyName)}>{donorName(t.counterpartyId, t.counterpartyName)}</td>
                            <td className="px-2 py-1.5 text-right font-mono text-slate-300 whitespace-nowrap">
                              {t.quantity.toLocaleString('id-ID')} × {formatUnitPrice(t.unitPrice)}
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono text-slate-200 whitespace-nowrap">{formatFullMoney(t.money)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="sm:hidden max-h-72 overflow-y-auto space-y-1.5">
                    {pnl.recent.map((t, i) => (
                      <div key={`${t.at}-${i}`} className="flex items-center gap-2.5 bg-[#12141C] border border-slate-800/50 rounded-xl px-2.5 py-2">
                        <div className="w-6 h-6 shrink-0 flex items-center justify-center">
                          <ItemIcon itemCode={t.itemCode} size="sm" className="w-full h-full object-contain" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="truncate text-xs font-semibold text-slate-200" title={getItemName(t.itemCode)}>{getItemName(t.itemCode)}</span>
                            {t.side === 'both' ? (
                              <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-slate-700 text-slate-200 shrink-0">B+J</span>
                            ) : t.side === 'sell' ? (
                              <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-rose-500/15 text-rose-400 shrink-0">JUAL</span>
                            ) : (
                              <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-emerald-500/15 text-emerald-400 shrink-0">BELI</span>
                            )}
                          </div>
                          <div className="truncate text-[10px] text-slate-500" title={donorName(t.counterpartyId, t.counterpartyName)}>{donorName(t.counterpartyId, t.counterpartyName)} · {formatDate(t.at)}</div>
                          <div className="font-mono text-[9px] text-slate-600">{t.quantity.toLocaleString('id-ID')} × {formatUnitPrice(t.unitPrice)}</div>
                        </div>
                        <span className="shrink-0 font-mono text-xs text-slate-200">{formatFullMoney(t.money)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
  );
}

