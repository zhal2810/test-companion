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
export default function StateCostsSection({ model }: { model: TrackingViewModel }) {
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
        <div className={`bg-[#0C0D13] border border-slate-800/50 rounded-2xl overflow-hidden min-w-0 ${show('spending')}`}>
          <div className="px-3 py-2.5 border-b border-slate-800/25 flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
              <Coins className="w-3.5 h-3.5 text-orange-400" /> Biaya Negara
            </h3>
            <span className="text-[10px] text-slate-500">
              {costs ? `upkeep ${formatMoney(costs.upkeep.total)}/hari` : '…'}
            </span>
          </div>

          {costsLoading && (
            <div className="p-8 flex flex-col items-center justify-center gap-2">
              <RefreshCw className="w-5 h-5 animate-spin text-sky-500" />
              <span className="text-xs text-slate-400">Memuat biaya negara…</span>
            </div>
          )}
          {costsError && (
            <div className="m-3 bg-rose-950/20 border border-rose-500/30 rounded-xl p-4 flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div>
                <h4 className="text-sm font-bold text-rose-400">Gagal memuat biaya negara</h4>
                <p className="text-xs text-rose-300/70 mt-1">{costsError}</p>
              </div>
            </div>
          )}

          {!costsLoading && !costsError && costs && (
            <div className="p-3 space-y-3">
              {/* TOTAL PAPER HARI INI + kumulatif sejak 1 Okt */}
              {(() => {
                const todayKey = new Date().toISOString().slice(0, 10);
                const tg = spendDays.find((g) => g.day === todayKey);
                let todayLaw = 0;
                let todayOrder = 0;
                for (const r of tg?.rows || []) {
                  if (r.kind === 'law') {
                    if (typeof r.paper === 'number') todayLaw += r.paper;
                  } else {
                    todayOrder += r.paper;
                  }
                }
                const todaySpend = todayLaw + todayOrder;
                const todayTotal = costs.upkeep.total + todaySpend;
                const cumLaw = costs.spend.paper;
                const cumOrder = costs.spend.ordersPaper || 0;
                return (
                  <div className="bg-[#12141C] border border-amber-500/25 rounded-2xl p-3">
                    <div className="flex flex-col sm:flex-row items-center justify-between gap-3 text-center sm:text-left">

                      {/* Kolon Kiri: Info Utama */}
                      <div className="w-full sm:w-auto">
                        <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider flex items-center justify-center sm:justify-start">
                          Total paper hari ini
                        </div>
                        <div className="text-xl font-black font-mono text-amber-300 mt-0.5">
                          {formatMoney(todayTotal)}
                        </div>
                        <div className="text-[10px] text-slate-500 mt-0.5 truncate">
                          sejak 1 Okt: {formatMoney(cumLaw + cumOrder)}
                        </div>
                      </div>

                      {/* Kolom Kanan: Rincian Angka */}
                      <div className="w-full sm:w-auto text-center sm:text-right text-[11px] font-mono space-y-0.5 border-t sm:border-t-0 border-slate-800/25 pt-2 sm:pt-0">
                        <div className="text-slate-400">
                          upkeep <span className="text-slate-200 font-bold">{formatMoney(costs.upkeep.total)}/hari</span>
                        </div>
                        <div className="text-slate-400">
                          order hari ini <span className="text-slate-200 font-bold">{formatMoney(todaySpend)}</span>
                        </div>
                        <div className="text-slate-600 text-[10px]">
                          law {formatMoney(todayLaw)} + order {formatMoney(todayOrder)}
                        </div>
                      </div>

                    </div>
                  </div>

                );
              })()}
              {costsIngesting && (
                <div className="bg-[#12141C] border border-sky-500/20 rounded-xl p-3">
                  <div className="flex items-center gap-1.5 text-[11px] text-sky-300 font-semibold">
                    <RefreshCw className="w-3 h-3 animate-spin" /> Mengumpulkan event law…
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl p-3">
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Upkeep treaty</div>
                  <div className="text-lg font-black font-mono text-amber-300 flex items-center gap-1 mt-1">
                    {formatMoney(costs.upkeep.total)} <DonationIcon className="w-3.5 h-3.5" />
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">per hari</div>
                </div>
                <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl p-3">
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Oil maintenance</div>
                  <div className="text-lg font-black font-mono text-slate-100 mt-1">
                    {formatMoney(costs.oil.perHour)}/jam
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">{formatMoney(costs.oil.perDay)}/hari</div>
                </div>
                <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl p-3">
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Paper law (1 Okt)</div>
                  <div className="text-lg font-black font-mono text-slate-100 flex items-center gap-1 mt-1">
                    {formatMoney(costs.spend.paper)} <DonationIcon className="w-3.5 h-3.5" />
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">+ {formatMoney(costs.spend.coins)} coins</div>
                </div>
                <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl p-3">
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Dev / Pop</div>
                  <div className="text-lg font-black font-mono text-slate-100 mt-1">
                    {formatMoney(costs.inputs.averageDevelopment)}
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">{costs.inputs.activePopulation} aktif</div>
                </div>
              </div>

              {costs.government && (
                <div className="bg-[#12141C] border border-amber-500/25 rounded-2xl p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Gaji pemerintahan</div>
                    <div className="flex items-baseline gap-1">
                      <span className="text-lg font-black font-mono text-amber-300">{formatMoney(costs.government.total)}</span>
                      <span className="text-[10px] text-slate-500">/hari</span>
                    </div>
                  </div>
                  <div className="text-[9px] text-slate-600 mt-0.5">
                    core dev {formatMoney(costs.government.coreDevelopment)}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 mt-2.5">
                    {costs.government.roles.map((r) => (
                      <div key={r.role} className="bg-[#0C0D13] border border-slate-800/50 rounded-xl p-2 min-w-0">
                        <div className="text-[9px] text-slate-500 uppercase font-bold truncate">{GOV_ROLE_LABEL[r.role] || r.role}</div>
                        <div className="text-[11px] font-semibold text-slate-200 truncate mt-0.5" title={r.username || '—'}>
                          {r.userId ? r.username || r.userId.slice(0, 8) : 'kosong'}
                        </div>
                        <div className={`text-[11px] font-mono mt-0.5 ${r.userId ? 'text-amber-300' : 'text-slate-600'}`}>
                          {r.userId ? formatMoney(r.wage) : '—'}
                        </div>
                        <div className="text-[9px] text-slate-600 font-mono">{r.percent}% dev</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-3 gap-2.5 text-center">
                <div className="bg-[#12141C] border border-slate-800/50 rounded-xl p-2">
                  <div className="text-[9px] text-slate-500 uppercase font-bold">Aliansi</div>
                  <div className="text-sm font-black font-mono text-slate-200">{formatMoney(costs.upkeep.alliance)}</div>
                </div>
                <div className="bg-[#12141C] border border-slate-800/50 rounded-xl p-2">
                  <div className="text-[9px] text-slate-500 uppercase font-bold">Enemy</div>
                  <div className="text-sm font-black font-mono text-slate-200">{formatMoney(costs.upkeep.enemy)}</div>
                  <div className="text-[9px] text-slate-600 font-mono">fidelity {costs.upkeep.fidelity}%{costs.upkeep.fidelityLive ? ' · live' : ''}</div>
                </div>
                <div className="bg-[#12141C] border border-slate-800/50 rounded-xl p-2">
                  <div className="text-[9px] text-slate-500 uppercase font-bold">Pact ({costs.inputs.pactCount})</div>
                  <div className="text-sm font-black font-mono text-slate-200">{formatMoney(costs.upkeep.pacts)}</div>
                </div>
              </div>

              {costs.oil.regions.length > 0 && (
                <div className="rounded-xl border border-slate-800/50 overflow-hidden">
                  <button
                    onClick={() => setOilOpen(!oilOpen)}
                    className="w-full flex items-center justify-between gap-2 px-3 py-2 bg-[#12141C] hover:bg-slate-800/30 transition cursor-pointer"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <ChevronRight className={`w-3.5 h-3.5 text-slate-500 transition-transform ${oilOpen ? 'rotate-90' : ''}`} />
                      <span className="text-xs font-bold text-slate-200">Maintenance Oil</span>
                      <span className="text-[10px] text-slate-500">{costs.oil.regions.length} region</span>
                    </span>
                    <span className="text-xs font-black font-mono text-orange-300 shrink-0">
                      {formatMoney(costs.oil.perHour)}/jam
                    </span>
                  </button>
                  {oilOpen && (
                    <div className="hidden sm:block overflow-x-auto max-h-72 overflow-y-auto">
                      <table className="w-full text-left text-xs min-w-[520px]">
                        <thead className="sticky top-0 bg-[#12141C]">
                          <tr className="text-[9px] uppercase tracking-wider text-slate-500 border-b border-slate-800/25">
                            <th className="px-3 py-2 font-bold">Region</th>
                            <th className="px-3 py-2 font-bold text-right">Dev</th>
                            <th className="px-3 py-2 font-bold text-right">Bunker</th>
                            <th className="px-3 py-2 font-bold text-right">Base</th>
                            <th className="px-3 py-2 font-bold text-right">PC</th>
                            <th className="px-3 py-2 font-bold text-right">Oil/jam</th>
                          </tr>
                        </thead>
                        <tbody>
                          {costs.oil.regions.map((r) => {
                            const cell = (u: { level: number; runLevel?: number; status: string; running?: boolean; oilPerHour: number } | null | undefined) => {
                              if (!u || (!u.level && !(u.runLevel ?? u.level))) return <span className="text-slate-600">—</span>;
                              const on = !!u.running;
                              const lv = on ? (u.runLevel ?? u.level) : u.level;
                              return (
                                <span className="inline-flex items-center gap-1" title={on ? 'Upkeep jalan' : `Terbangun Lv${u.level}, upkeep mati (${u.status})`}>
                                  <span className={`w-1.5 h-1.5 rounded-full ${on ? 'bg-emerald-400' : 'bg-slate-600'}`} />
                                  Lv{lv} · {formatFullMoney(u.oilPerHour)}
                                </span>
                              );
                            };
                            return (
                              <tr key={r.regionId} className="border-b border-slate-800/25 hover:bg-slate-800/20">
                                <td className="px-3 py-2 font-semibold text-slate-200">{r.name}</td>
                                <td className="px-3 py-2 text-right font-mono text-slate-400">{formatFullMoney(r.development)}</td>
                                <td className="px-3 py-2 text-right font-mono text-slate-300">{cell(r.upgrades.bunker)}</td>
                                <td className="px-3 py-2 text-right font-mono text-slate-300">{cell(r.upgrades.base)}</td>
                                <td className="px-3 py-2 text-right font-mono text-slate-300">{cell(r.upgrades.pacificationCenter)}</td>
                                <td className="px-3 py-2 text-right font-mono font-bold text-orange-300">{formatFullMoney(r.oilPerHour)}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {oilOpen && (
                    <div className="sm:hidden max-h-72 overflow-y-auto space-y-1.5 p-2">
                      {costs.oil.regions.map((r) => {
                        const cell = (u: { level: number; runLevel?: number; status: string; running?: boolean; oilPerHour: number } | null | undefined) => {
                          if (!u || (!u.level && !(u.runLevel ?? u.level))) return <span className="text-slate-600">—</span>;
                          const on = !!u.running;
                          const lv = on ? (u.runLevel ?? u.level) : u.level;
                          return (
                            <span className="inline-flex items-center gap-1" title={on ? 'Upkeep jalan' : `Terbangun Lv${u.level}, upkeep mati (${u.status})`}>
                              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${on ? 'bg-emerald-400' : 'bg-slate-600'}`} />
                              Lv{lv} · {formatFullMoney(u.oilPerHour)}
                            </span>
                          );
                        };
                        return (
                          <div key={r.regionId} className="bg-[#12141C] border border-slate-800/50 rounded-xl px-2.5 py-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="min-w-0 truncate text-xs font-semibold text-slate-200">{r.name}</span>
                              <span className="shrink-0 font-mono text-xs font-bold text-orange-300">{formatFullMoney(r.oilPerHour)}/jam</span>
                            </div>
                            <div className="mt-0.5 font-mono text-[10px] text-slate-500">Dev <span className="text-slate-400">{formatFullMoney(r.development)}</span></div>
                            <div className="mt-1 grid grid-cols-3 gap-1 text-[10px] font-mono text-slate-300">
                              <div><div className="text-[9px] uppercase text-slate-600">Bunker</div>{cell(r.upgrades.bunker)}</div>
                              <div><div className="text-[9px] uppercase text-slate-600">Base</div>{cell(r.upgrades.base)}</div>
                              <div><div className="text-[9px] uppercase text-slate-600">PC</div>{cell(r.upgrades.pacificationCenter)}</div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <div className="grid sm:grid-cols-2 gap-2.5">
                <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl p-3">
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider mb-2">Harga order (paper)</div>
                  <div className="grid grid-cols-[1fr_auto_auto_auto] gap-x-3 gap-y-1 items-center text-[11px]">
                    <span />
                    <span className="text-[9px] text-slate-500 uppercase font-bold text-right">Normal</span>
                    <span className="text-[9px] text-slate-500 uppercase font-bold text-right">Vs enemy</span>
                    <span className="text-[9px] text-slate-500 uppercase font-bold text-right">Pact</span>
                    {[
                      { label: 'Low', value: costs.calculator.orders.low },
                      { label: 'Medium', value: costs.calculator.orders.medium },
                      { label: 'High', value: costs.calculator.orders.high },
                    ].map((o) => (
                      <React.Fragment key={o.label}>
                        <span className="text-slate-400">{o.label}</span>
                        <span className="font-mono text-amber-300 text-right">{formatFullMoney(o.value)}</span>
                        <span className="font-mono text-emerald-300 text-right">{formatFullMoney(o.value * costs.calculator.orders.vsEnemyFactor)}</span>
                        <span className="font-mono text-sky-300 text-right">{formatFullMoney(o.value * costs.calculator.orders.vsEnemyFactor)}</span>
                      </React.Fragment>
                    ))}
                  </div>
                </div>
                <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl p-3">
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider mb-2">Harga law (paper)</div>
                  <div className="space-y-1">
                    {costs.calculator.laws.map((l) => (
                      <div key={l.key} className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-400 truncate">{l.label}</span>
                        <span className="font-mono text-amber-300 shrink-0 ml-2">
                          {l.note ? <span className="text-sky-300 text-[10px]">{l.note}</span>
                            : l.unit === 'coins' ? `${l.cost} coins`
                              : l.cost === null || l.cost === undefined ? '?' : formatFullMoney(l.cost)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid lg:grid-cols-2 gap-3 items-start">
                <div>
                  {spendDays.length > 0 && (
                    <ErrorBoundary label="Paper keluar">
                      <div>
                        <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                          Paper keluar sejak 1 Okt
                        </div>
                        <div className="space-y-1.5">
                          {(() => {
                            // Kelompokkan harian per minggu (Senin 00:00 UTC).
                            const mondayOf = (day: string): string => {
                              const d = new Date(`${day}T00:00:00.000Z`);
                              const diff = (d.getUTCDay() + 6) % 7;
                              return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diff)).toISOString().slice(0, 10);
                            };
                            const weekLabel = (ws: string): string => {
                              const s = new Date(`${ws}T00:00:00.000Z`);
                              const e = new Date(s.getTime() + 6 * 86400000);
                              const f = (d: Date) => `${d.getUTCDate()} ${MONTH_ID[d.getUTCMonth()]}`;
                              return `${f(s)}–${f(e)}`;
                            };
                            const byWeek = new Map<string, typeof spendDays>();
                            for (const g of spendDays) {
                              const w = mondayOf(g.day);
                              const arr = byWeek.get(w);
                              if (arr) arr.push(g);
                              else byWeek.set(w, [g]);
                            }
                            const weeks = [...byWeek.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));
                            return weeks.map(([ws, days]) => {
                              const wOpen = openWeek === ws || (openWeek === null && ws === mondayOf(new Date().toISOString().slice(0, 10)));
                              const wTotal = days.reduce((s, g) => s + g.paper, 0);
                              const wCount = days.reduce((s, g) => s + g.rows.length, 0);
                              return (
                                <div key={ws} className="rounded-xl border border-slate-800/50 overflow-hidden">
                                  <button
                                    onClick={() => setOpenWeek(wOpen && openWeek === ws ? null : ws)}
                                    className="w-full flex items-center justify-between gap-2 px-3 py-2 bg-[#0E1017] hover:bg-slate-800/30 transition cursor-pointer"
                                  >
                                    <span className="flex items-center gap-2 min-w-0">
                                      <ChevronRight className={`w-3.5 h-3.5 text-slate-500 transition-transform ${wOpen ? 'rotate-90' : ''}`} />
                                      <span className="text-xs font-black text-slate-100">{weekLabel(ws)}</span>
                                      <span className="text-[10px] text-slate-500">{wCount} aktifitas</span>
                                    </span>
                                    <span className="text-xs font-black font-mono text-amber-300 shrink-0">
                                      {formatMoney(wTotal)}
                                    </span>
                                  </button>
                                  {wOpen && (
                                    <div className="space-y-1 p-1.5 border-t border-slate-800/25">
                                      {days.map((g) => {
                                        const open = openDay === g.day;
                                        return (
                                          <div key={g.day} className="rounded-xl border border-slate-800/50 overflow-hidden">
                                            <button
                                              onClick={() => setOpenDay(open ? null : g.day)}
                                              className="w-full flex items-center justify-between gap-2 px-3 py-2 bg-[#12141C] hover:bg-slate-800/30 transition cursor-pointer"
                                            >
                                              <span className="flex items-center gap-2 min-w-0">
                                                <ChevronRight className={`w-3.5 h-3.5 text-slate-500 transition-transform ${open ? 'rotate-90' : ''}`} />
                                                <span className="text-xs font-bold text-slate-200 truncate">{g.label}</span>
                                                <span className="text-[10px] text-slate-500">{g.rows.length} aktifitas</span>
                                              </span>
                                              <span className="text-xs font-black font-mono text-amber-300 shrink-0">
                                                {formatMoney(g.paper)}
                                                {g.coins ? <span className="text-slate-500 font-normal"> +{g.coins}c</span> : null}
                                              </span>
                                            </button>
                                            {open && (
                                              <div className="divide-y divide-slate-800/40">
                                                {g.rows.map((r, i) => (
                                                  <div key={i} className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-slate-800/20">
                                                    {r.kind === 'law' ? (
                                                      <div className="flex items-center gap-2 min-w-0">
                                                        <DonationIcon className="w-4 h-4 text-amber-400 shrink-0" />
                                                        <div className="min-w-0">
                                                          <div className="text-xs font-semibold text-slate-200 truncate">{r.title}</div>
                                                          <div className="text-[10px] text-slate-500 font-mono">
                                                            {formatDate(r.at)}{r.sub ? ` · ${r.sub}` : ''}
                                                          </div>
                                                        </div>
                                                      </div>
                                                    ) : (
                                                      <div className="flex items-center gap-2 min-w-0">
                                                        <span className={`text-[9px] font-black px-1.5 py-0.5 rounded ${r.side === 'ATK' ? 'bg-rose-500/15 text-rose-400' : 'bg-emerald-500/15 text-emerald-400'}`}>
                                                          {r.side}
                                                        </span>
                                                        <div className="min-w-0">
                                                          <div className="text-xs font-semibold text-slate-200 truncate">{r.vs}</div>
                                                          <div className="text-[10px] text-slate-500 font-mono truncate">
                                                            {r.region ? `${r.region} · ` : ''}{formatDate(r.at)}
                                                          </div>
                                                        </div>
                                                      </div>
                                                    )}
                                                    <div className="text-right shrink-0">
                                                      <div className="text-xs font-black font-mono text-amber-300">
                                                        {r.kind === 'law'
                                                          ? r.paper === null || r.paper === undefined
                                                            ? '?'
                                                            : `+${formatFullMoney(r.paper)}`
                                                          : `+${formatFullMoney(r.paper)}`}
                                                        {r.kind === 'law' && r.coins ? <span className="text-slate-500 font-normal"> (+{r.coins}c)</span> : null}
                                                      </div>
                                                      {r.kind === 'order' && (
                                                        <div className="text-[10px] text-slate-600 font-mono">{r.calc}</div>
                                                      )}
                                                    </div>
                                                  </div>
                                                ))}
                                              </div>
                                            )}
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}
                                </div>
                              );
                            });
                          })()}
                        </div>
                      </div>
                    </ErrorBoundary>
                  )}
                </div>
                <div>
                  <div className="rounded-xl border border-slate-800/50 overflow-hidden bg-[#12141C]">
                    <div className="px-3 py-2 border-b border-slate-800/25 flex items-center justify-between gap-2">
                      <span className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Pengeluaran Perang sejak 1 Okt</span>
                      <span className="text-[10px] text-slate-500 shrink-0">{costs?.war?.count || 0} aktifitas</span>
                    </div>
                    <div className="px-3 py-2.5">
                      <div className={`text-xl font-black font-mono ${(costs?.war?.total || 0) > 0 ? 'text-rose-400' : 'text-slate-600'}`}>
                        {formatMoney(costs?.war?.total || 0)}
                      </div>
                      <div className="text-[9px] mt-0.5 flex items-center gap-2 flex-wrap">
                        <span className="text-rose-500">bounty {formatMoney(costs?.war?.bounty || 0)}</span>
                        <span className="text-slate-600">+</span>
                        <span className="text-blue-400">contract {formatMoney(costs?.war?.contract || 0)}</span>
                      </div>
                    </div>
                    {(costs?.war?.weeks?.length || 0) > 0 && (
                      <div className="border-t border-slate-800/25 space-y-1 p-1.5">
                        {warCompactRows.map((w: any, wi: number) => {
                          const wOpen = warOpenWeek === null ? wi === 0 : warOpenWeek === w.label;
                          return (
                            <div key={w.label} className="rounded-xl border border-slate-800/50 overflow-hidden">
                              <button
                                onClick={() => setWarOpenWeek(wOpen ? '__none__' : w.label)}
                                className="w-full flex items-center justify-between gap-2 px-3 py-2 bg-[#12141C] hover:bg-slate-800/30 transition cursor-pointer"
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <ChevronRight className={`w-3.5 h-3.5 text-slate-500 transition-transform ${wOpen ? 'rotate-90' : ''}`} />
                                  <span className="text-xs font-black text-slate-100">{w.label}</span>
                                  <span className="text-[10px] text-slate-500">{w.count} aktifitas</span>
                                </span>
                                <span className="text-xs font-black font-mono text-rose-400 shrink-0">
                                  {formatMoney(w.total)}
                                </span>
                              </button>
                                  {wOpen && (
                                <div className="space-y-1 p-1.5 border-t border-slate-800/25">
                                  {w.days.map((d: any) => {
                                    const dOpen = warOpenDay === `${w.label}|${d.label}`;
                                    const grouped = d.grouped || [];
                                    return (
                                      <div key={d.label} className="rounded-xl border border-slate-800/50 overflow-hidden">
                                        <button
                                          onClick={() => setWarOpenDay(dOpen ? null : `${w.label}|${d.label}`)}
                                          className="w-full flex items-center justify-between gap-2 px-3 py-2 bg-[#12141C] hover:bg-slate-800/30 transition cursor-pointer"
                                        >
                                          <span className="flex items-center gap-2 min-w-0">
                                            <ChevronRight className={`w-3.5 h-3.5 text-slate-500 transition-transform ${dOpen ? 'rotate-90' : ''}`} />
                                            <span className="text-xs font-bold text-slate-200 truncate">{d.label}</span>
                                            <span className="text-[10px] text-slate-500">{grouped.length} lokasi · {d.count} aktifitas</span>
                                          </span>
                                          <span className="text-xs font-black font-mono text-rose-400 shrink-0">
                                            {formatMoney(d.total)}
                                          </span>
                                        </button>
                                        {dOpen && (
                                          <div className="divide-y divide-slate-800/40">
                                            {grouped.map((g: any, gi: number) => (
                                              <div key={gi} className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-slate-800/20">
                                                <div className="min-w-0">
                                                  <div className="text-xs font-semibold text-slate-200 truncate">{g.region}</div>
                                                  <div className="text-[10px] text-slate-500 font-mono flex items-center gap-1.5 flex-wrap">
                                                    <span className="text-rose-400">bounty {formatMoney(g.bounty)}</span>
                                                    <span className="text-slate-600">·</span>
                                                    <span className="text-blue-400">contract {formatMoney(g.contract)}</span>
                                                    <span className="text-slate-600">· {g.count}x</span>
                                                  </div>
                                                </div>
                                                <div className={`font-mono text-[11px] font-bold shrink-0 ${g.total > 0 ? 'text-rose-400' : 'text-slate-600'}`}>
                                                  {formatMoney(g.total)}
                                                </div>
                                              </div>
                                            ))}
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
  );
}

