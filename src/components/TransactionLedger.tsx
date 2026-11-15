// src/components/TransactionLedger.tsx
import React, { useState, useEffect, useMemo } from 'react';
import { FileText, TrendingUp, Wallet } from 'lucide-react';
import CurrencyIcon from './CurrencyIcon';
import ItemIcon from './ItemIcon';
import { GAME_ITEMS } from '../data/gameConfig';
import { calculateLedger, type LedgerEntityMode, type LedgerItemTotal } from '../../functions/api/_shared/ledger';
import type { PublicTradingOrders } from '../services/warera/transactionService';
import { getCountryMap, flagImgUrl, isoForCountry, type CountryInfo } from '../utils/countryFlag';

function formatMoney(value: number): string {
  if (value === null || value === undefined || isNaN(value)) return "0";
  const absValue = Math.abs(value);
  if (absValue >= 1000) return (value / 1000).toFixed(1).replace(/\.0$/, '') + "K";
  return parseFloat(value.toFixed(2)).toString();
}

 /** Harga per unit — presisi 3 desimal (mis. 0.231, bukan 0.23). */
function formatPrice(value: number): string {
  if (value === null || value === undefined || isNaN(value) || value <= 0) return '-';
  const absValue = Math.abs(value);
  if (absValue >= 1000) return (value / 1000).toFixed(1).replace(/\.0$/, '') + "K";
  return parseFloat(value.toFixed(3)).toString();
}

/** Format gold dalam ribuan (K), mis. 123456 -> 123.5K. */
function formatK(value: number): string {
  if (value === null || value === undefined || isNaN(value)) return '0K';
  const k = value / 1000;
  const abs = Math.abs(k);
  const digits = abs >= 100 ? 0 : abs >= 10 ? 1 : 2;
  return `${k.toFixed(digits).replace(/\.0+$/, '')}K`;
}

type LedgerPeriod = '1d' | '7d' | '30d' | 'today';

export type { LedgerEntityMode };

/** Awal hari (00:00 UTC) — selaras dengan reset harian game. */
export function utcStartOfToday(): number {
  const n = new Date();
  return Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate());
}

/** Batas bawah periode (ms) — awal hari UTC, sinkron reset harian game. */
export function periodCutoffMs(p: LedgerPeriod): number {
  const days = p === '1d' ? 1 : p === '7d' ? 7 : p === 'today' ? 0 : 30;
  return utcStartOfToday() - days * 86400000;
}

interface TransactionLedgerProps {
  transactions: any[];
  userId: string;
  filterActive?: boolean;
  /** Periode aktif dari parent — filter ini memicu reload data di parent. */
  period?: LedgerPeriod;
  onPeriodChange?: (p: LedgerPeriod) => void;
  /** Antrian order terbuka milik user (tradingOrder.getPublicOrdersByOwner). */
  orders?: PublicTradingOrders | null;
  ordersLoading?: boolean;
  /** Filter sumber dana transaksi: pribadi / MU / negara / partai. */
  entityMode?: LedgerEntityMode;
  onEntityModeChange?: (m: LedgerEntityMode) => void;
  /** Tab entitas yang tersedia (ada transaksi memakai kas entitas tsb). */
  entityAvailability?: { mu: boolean; country: boolean; party: boolean };
}

export default function TransactionLedger({
  transactions,
  userId,
  filterActive = false,
  period = '30d',
  onPeriodChange,
  orders = null,
  ordersLoading = false,
  entityMode = 'personal',
  onEntityModeChange,
  entityAvailability = { mu: false, country: false, party: false },
}: TransactionLedgerProps) {
  const [countryMap, setCountryMap] = useState<Record<string, CountryInfo>>({});
  const [userAvatars, setUserAvatars] = useState<Map<string, { username: string; avatarUrl: string | null }>>(new Map());
  

  useEffect(() => {
    getCountryMap().then(setCountryMap);
  }, []);

  useEffect(() => {
    if (!orders) {
      setUserAvatars(new Map());
      return;
    }

    const privateUserIds = [
  ...new Set([
    ...orders.buys.map((o) => o.user || ''),
    ...orders.sells.map((o) => o.user || ''),
  ]),
].filter(Boolean);

if (privateUserIds.length === 0) {
  setUserAvatars(new Map());
  return;
}

    const qs = encodeURIComponent(privateUserIds.join(','));
    fetch(`/api/warera/user-profiles?ids=${qs}`)
      .then((r) => r.json())
      .then((data: any) => {
        const m = new Map<string, { username: string; avatarUrl: string | null }>();
        for (const u of data.users || []) {
          if (u.userId) m.set(u.userId, { username: u.username, avatarUrl: u.avatarUrl || null });
        }
        setUserAvatars(m);
      })
      .catch(() => setUserAvatars(new Map()));
  }, [orders]);

  // Fallback: bila parent tidak mengirim handler periode, kelola + saring sendiri.
  const [internalPeriod, setInternalPeriod] = useState<LedgerPeriod>('1d');
  const effectivePeriod = onPeriodChange ? period : internalPeriod;
  const handlePeriod = (p: LedgerPeriod) => {
    if (onPeriodChange) onPeriodChange(p);
    else setInternalPeriod(p);
  };

  // FIFO dihitung dari SELURUH histori yang termuat (bukan hanya periode),
  // supaya stok yang dibeli sebelum periode tetap punya cost basis.
  // Periode hanya menyaring baris yang ditampilkan & total P&L periode.
  const cutoff = periodCutoffMs(effectivePeriod);
  const ledger = useMemo(
    () => calculateLedger(transactions || [], userId, entityMode, cutoff),
    [transactions, userId, entityMode, cutoff],
  );
  const { items, untrackedItems, totalRealizedProfit, totalInvested, untrackedTotalQty } = ledger;
  const rows = useMemo(() => ledger.rows.filter((r: any) => r.inPeriod), [ledger.rows]);

  // Top profit & top losing item (hanya item yang benar-benar ada realisasi jual).
  const realizedItems = useMemo(
    () => items.filter((i) => i.sellQty > 0 && i.profit !== 0),
    [items],
  );
  const topProfitItem = useMemo(
    () => realizedItems.reduce<LedgerItemTotal | null>(
      (best, i) => (best === null || i.profit > best.profit ? i : best),
      null,
    ),
    [realizedItems],
  );
  const topLosingItem = useMemo(
    () => realizedItems.reduce<LedgerItemTotal | null>(
      (worst, i) => (worst === null || i.profit < worst.profit ? i : worst),
      null,
    ),
    [realizedItems],
  );

  console.log(
    `[LedgerUI] Period: ${effectivePeriod}, In: ${transactions?.length ?? 0}, ` +
    `Shown: ${rows.length}, UntrackedQty: ${untrackedTotalQty}, ` +
    `Cutoff: ${new Date(cutoff).toISOString()}`,
  );

  return (
    <div className="space-y-4">
      {/* FILTER PERIODE + SUMBER DANA */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-2 bg-[#0C0D13] p-1.5 rounded-xl border border-slate-800/50 self-start">
          {(['1d', '7d', '30d'] as const).map((p) => (
            <button
              key={p}
              onClick={() => handlePeriod(p)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${effectivePeriod === p ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30' : 'text-slate-500 hover:text-slate-300 border border-transparent'}`}
            >
              {p === '1d' ? '1 Hari' : p === '7d' ? '7 Hari' : '30 Hari'}
            </button>
          ))}
        </div>

        {/* Kontainer entitas hanya muncul jika ada entitas selain personal */}
        {(entityAvailability.mu || entityAvailability.country || entityAvailability.party) && (
          <div className="flex items-center gap-2 bg-[#0C0D13] p-1.5 rounded-xl border border-slate-800/50 self-start">
            {([
              { key: 'personal' as const, label: 'Personal', enabled: true },
              { key: 'mu' as const, label: 'MU', enabled: entityAvailability.mu },
              { key: 'country' as const, label: 'Negara', enabled: entityAvailability.country },
              { key: 'party' as const, label: 'Partai', enabled: entityAvailability.party },
            ]).filter((t) => t.enabled).map((t) => (
              <button
                key={t.key}
                onClick={() => onEntityModeChange?.(t.key)}
                disabled={!onEntityModeChange}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${entityMode === t.key ? 'bg-sky-500/20 text-sky-400 border border-sky-500/30' : 'text-slate-500 hover:text-slate-300 border border-transparent'}`}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* RINGKASAN P&L */}
      <div className="grid grid-cols-2 gap-3">
        <div className="bg-[#0C0D13] border border-slate-800/50 rounded-xl p-4 flex items-center justify-between">
          <div>
            <div className="text-[10px] text-slate-500 uppercase font-bold">Realized Profit</div>
            <div className={`text-lg font-black font-mono ${totalRealizedProfit >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
              {totalRealizedProfit >= 0 ? '+' : ''}{formatMoney(totalRealizedProfit)} <CurrencyIcon className="inline w-4 h-4" />
            </div>
          </div>
          <TrendingUp className="w-8 h-8 text-slate-800" />
        </div>
        <div className="bg-[#0C0D13] border border-slate-800/50 rounded-xl p-4 flex items-center justify-between">
          <div>
            <div className="text-[10px] text-slate-500 uppercase font-bold">Inventory Value</div>
            <div className="text-lg font-black font-mono text-white">
              {formatMoney(totalInvested)} <CurrencyIcon className="inline w-4 h-4" />
            </div>
          </div>
          <Wallet className="w-8 h-8 text-slate-800" />
        </div>
      </div>

      {/* TOP PROFIT / TOP LOSING / ARUS GOLD (FIFO) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-[#0C0D13] border border-emerald-500/20 rounded-xl p-3">
          <div className="text-[10px] text-slate-500 uppercase font-bold">Top Profit Item</div>
          {topProfitItem && topProfitItem.profit > 0 ? (
            <div className="mt-1 flex items-center gap-1.5 min-w-0">
              <ItemIcon itemCode={topProfitItem.itemCode} size="sm" className="w-5 h-5 object-contain shrink-0" />
              <span className="text-xs font-semibold text-slate-200 truncate" title={topProfitItem.itemCode}>
                {(GAME_ITEMS[topProfitItem.itemCode] || GAME_ITEMS[topProfitItem.itemCode.toLowerCase()])?.name || topProfitItem.itemCode}
              </span>
              <span className="ml-auto text-sm font-black font-mono text-emerald-400 shrink-0">
                +{formatMoney(topProfitItem.profit)}
              </span>
            </div>
          ) : (
            <div className="mt-1 text-xs text-slate-600 italic">—</div>
          )}
        </div>

        <div className="bg-[#0C0D13] border border-rose-500/20 rounded-xl p-3">
          <div className="text-[10px] text-slate-500 uppercase font-bold">Top Losing Item</div>
          {topLosingItem && topLosingItem.profit < 0 ? (
            <div className="mt-1 flex items-center gap-1.5 min-w-0">
              <ItemIcon itemCode={topLosingItem.itemCode} size="sm" className="w-5 h-5 object-contain shrink-0" />
              <span className="text-xs font-semibold text-slate-200 truncate" title={topLosingItem.itemCode}>
                {(GAME_ITEMS[topLosingItem.itemCode] || GAME_ITEMS[topLosingItem.itemCode.toLowerCase()])?.name || topLosingItem.itemCode}
              </span>
              <span className="ml-auto text-sm font-black font-mono text-rose-400 shrink-0">
                {formatMoney(topLosingItem.profit)}
              </span>
            </div>
          ) : (
            <div className="mt-1 text-xs text-slate-600 italic">—</div>
          )}
        </div>

        <div className="bg-[#0C0D13] border border-slate-800/50 rounded-xl p-3">
          <div className="text-[10px] text-slate-500 uppercase font-bold">Arus Gold (Beli − Jual)</div>
          <div className={`mt-1 text-sm font-black font-mono ${ledger.netGold > 0 ? 'text-rose-400' : ledger.netGold < 0 ? 'text-emerald-400' : 'text-slate-400'}`}>
            {ledger.netGold > 0 ? '+' : ''}{formatK(ledger.netGold)}
          </div>
          <div className="mt-0.5 flex items-center gap-2 text-[10px] font-mono">
            <span className="text-sky-400">Beli {formatK(ledger.buyGold)}</span>
            <span className="text-slate-600">·</span>
            <span className="text-emerald-400">Jual {formatK(ledger.sellGold)}</span>
          </div>
        </div>
      </div>

      {/* RENTANG TANGGAL TRANSAKSI */}
      <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500">
        <span className="font-bold uppercase tracking-wider text-slate-600">Transaksi</span>
        <span className="font-mono text-slate-400">
          {ledger.firstAt ? new Date(ledger.firstAt).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}
        </span>
        <span className="text-slate-600">sampai</span>
        <span className="font-mono text-slate-400">
          {ledger.lastAt ? new Date(ledger.lastAt).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}
        </span>
        <span className="text-slate-600">·</span>
        <span className="font-mono text-slate-500">{rows.length} transaksi</span>
      </div>

      {/* ANTRIAN ORDER TERBUKA (tradingOrder.getPublicOrdersByOwner) */}
      {orders && (orders.buys.length > 0 || orders.sells.length > 0) && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Antrian Order</div>
              
            </div>
            <span className="text-[10px] font-mono text-slate-600">{orders.count} order</span>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="bg-[#12141C] border border-slate-800/50 rounded-xl p-3">
              <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Buy Orders Total</div>
              <div className="text-base font-black font-mono text-sky-400 mt-0.5">{formatMoney(orders.buyTotal)}</div>
            </div>
            <div className="bg-[#12141C] border border-slate-800/50 rounded-xl p-3">
              <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Sell Orders Total</div>
              <div className="text-base font-black font-mono text-slate-200 mt-0.5 text-right">{formatMoney(orders.sellTotal)}</div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {([
              { key: 'buy' as const, title: 'Buy Order', list: orders.buys, accent: 'text-sky-400' },
              { key: 'sell' as const, title: 'Sell Order', list: orders.sells, accent: 'text-rose-400' },
            ]).map((tbl) => {
              if (tbl.list.length === 0) return null;
              return (
                <div key={tbl.key} className="bg-[#0C0D13] border border-slate-800/50 rounded-xl overflow-hidden">
                  <div className="px-3 py-2 border-b border-slate-800/25 text-[10px] font-bold uppercase tracking-wider">
                    <span className={tbl.accent}>{tbl.title}</span>
                    <span className="text-slate-600 font-mono"> · {tbl.list.length}</span>
                  </div>
                  <div className="grid grid-cols-[0.7fr_1.6fr_0.8fr_0.8fr] text-[9px] font-bold text-slate-500 uppercase px-3 py-1.5 border-b border-slate-800/25">
                    <span className="text-center">User</span>
                    <span className="text-left">Item</span>
                    <span className="text-right">Price</span>
                    <span className="text-right">Qty</span>
                  </div>
                  <div className="max-h-52 overflow-y-auto">
                    {tbl.list.map((o) => {
                      const cfg = GAME_ITEMS[o.itemCode] || GAME_ITEMS[o.itemCode.toLowerCase()];
                      const country = o.country ? countryMap[o.country] : null;
                      const iso = country ? isoForCountry(country.code, country.name) : '';
                      const avatar = o.user ? userAvatars.get(o.user) : null;
                      const initials = (avatar?.username || o.user || '?').slice(0, 2).toUpperCase();
                      const displayName = avatar?.username || (o.user ? o.user.slice(0, 8) : '');
                      const tooltip = [country?.name, displayName].filter(Boolean).join(' · ');
                      return (
                        <div key={o.id || `${o.itemCode}-${o.price}-${o.side}`} className="grid grid-cols-[0.7fr_1.6fr_0.8fr_0.8fr] items-center px-3 py-1.5 border-b border-slate-800/25 hover:bg-slate-900/40">
                          <span className="flex items-center justify-center gap-1">
                            {iso && (
                              <img
                                src={flagImgUrl(iso)}
                                alt={country?.name || 'flag'}
                                title={country?.name || ''}
                                loading="lazy"
                                className="w-5 h-4 object-contain rounded-sm shrink-0"
                              />
                            )}
                            {o.user ? (
                              <a
                                href={`/user/${o.user}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={tooltip || displayName}
                                className="shrink-0 w-5 h-5 flex items-center justify-center"
                              >
                                {avatar?.avatarUrl ? (
                                  <img src={avatar.avatarUrl} alt={displayName} loading="lazy" className="w-5 h-5 rounded-full object-cover" />
                                ) : (
                                  <span className="w-5 h-5 rounded-full bg-slate-700 text-[8px] text-slate-300 flex items-center justify-center font-bold">
                                    {initials}
                                  </span>
                                )}
                              </a>
                            ) : !iso ? (
                              <span className="text-[10px] font-mono text-slate-600">-</span>
                            ) : null}
                          </span>
                          <span className="flex items-center gap-1.5 min-w-0">
                            <ItemIcon itemCode={o.itemCode} size="sm" className="w-5 h-5 object-contain shrink-0" />
                            <span className="text-[10px] font-semibold text-slate-200 truncate" title={cfg?.name || o.itemCode}>
                              {cfg?.name || o.itemCode}
                            </span>
                          </span>
                          <span className="text-right text-[10px] font-mono text-slate-400">{formatPrice(o.price)}</span>
                          <span className="text-right text-[10px] font-mono text-slate-400">{formatMoney(o.quantity)}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {ordersLoading && !orders && (
        <div className="text-[10px] text-slate-500 italic">Memuat antrian order…</div>
      )}

      {rows.length === 0 ? (
        <div className="bg-[#12141C] border border-slate-800/50 rounded-xl p-6 text-center">
          <FileText className="w-10 h-10 text-slate-600 mx-auto mb-2.5" />
          <h3 className="text-sm font-bold text-slate-300">Transaksi Trading</h3>
          <p className="text-xs text-slate-500 mt-1 max-w-xs mx-auto">
            {filterActive ? 'Tidak ada transaksi trading' : 'Belum ada transaksi trading.'}
          </p>
        </div>
      ) : (
        <>
          {/* RINGKASAN PER ITEM */}
          <div className="bg-[#0C0D13] border border-slate-800/50 rounded-xl overflow-x-auto max-h-[400px] overflow-y-auto">
            <div className="min-w-[500px] md:min-w-full">
              <div className="px-3 py-2 border-b border-slate-800/25 text-[10px] font-bold text-slate-400 uppercase tracking-wider sticky top-0 bg-[#0C0D13] z-10">
                Total per Item
              </div>
              <div className="grid grid-cols-[1.2fr_0.9fr_0.9fr_0.9fr_0.9fr_1fr] text-[9px] md:text-[10px] font-bold text-slate-500 uppercase p-2.5 md:p-3 border-b border-slate-800/25 sticky top-[29px] bg-[#0C0D13] z-10">
                <span>Item</span>
                <span className="text-right">Qty Beli</span>
                <span className="text-right">Hrg Beli</span>
                <span className="text-right">Qty Jual</span>
                <span className="text-right">Hrg Jual</span>
                <span className="text-right">Profit</span>
              </div>
              {items.map((item) => {
                const cfg = GAME_ITEMS[item.itemCode] || GAME_ITEMS[item.itemCode.toLowerCase()];
                const avgBuy = item.buyQty > 0 ? item.buyMoney / item.buyQty : 0;
                const avgSell = item.sellQty > 0 ? item.sellMoney / item.sellQty : 0;
                return (
                  <div key={item.itemCode} className="grid grid-cols-[1.2fr_0.9fr_0.9fr_0.9fr_0.9fr_1fr] text-[10px] md:text-xs p-2.5 md:p-3 border-b border-slate-800/25 hover:bg-slate-900/50 items-center">
                    <span className="text-slate-200 font-semibold truncate pr-1">{cfg?.name || item.itemCode}</span>
                    <span className="text-right font-mono text-sky-400">{formatMoney(item.buyQty)}</span>
                    <span className="text-right font-mono text-slate-300 leading-tight">
                      <span className="block">{formatPrice(avgBuy)}</span>
                      <span className="block text-[9px] text-slate-500">{item.buyMoney > 0 ? formatMoney(item.buyMoney) : '-'}</span>
                    </span>
                    <span className="text-right font-mono text-emerald-400">{formatMoney(item.sellQty)}</span>
                    <span className="text-right font-mono text-slate-300 leading-tight">
                      <span className="block">{formatPrice(avgSell)}</span>
                      <span className="block text-[9px] text-slate-500">{item.sellMoney > 0 ? formatMoney(item.sellMoney) : '-'}</span>
                    </span>
                    <span className={`text-right font-mono font-bold ${item.profit > 0 ? 'text-emerald-400' : item.profit < 0 ? 'text-rose-400' : 'text-slate-500'}`}>
                      {item.sellQty > 0 ? `${item.profit > 0 ? '+' : ''}${formatMoney(item.profit)}` : '-'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>


          {/* TABLE UNTRACKING */}
          {untrackedItems.length > 0 && (
            <div className="bg-[#0C0D13] border border-slate-800/50 rounded-xl overflow-x-auto max-h-[300px] overflow-y-auto">
              <div className="min-w-[500px] md:min-w-full">
                <div className="px-3 py-2 border-b border-slate-800/25 text-[10px] font-bold text-slate-400 uppercase tracking-wider sticky top-0 bg-[#0C0D13] z-10 flex items-center justify-between">
                  <span>Untracking</span>
                  <span className="text-amber-400 font-mono">{formatMoney(untrackedTotalQty)} unit</span>
                </div>
                <div className="grid grid-cols-[1.6fr_1fr_1fr] text-[9px] md:text-[10px] font-bold text-slate-500 uppercase p-2.5 md:p-3 border-b border-slate-800/25 sticky top-[29px] bg-[#0C0D13] z-10">
                  <span>Item</span>
                  <span className="text-right">Qty Tanpa Beli</span>
                  <span className="text-right">Nilai Jual</span>
                </div>
                {untrackedItems.map((item) => {
                  const cfg = GAME_ITEMS[item.itemCode] || GAME_ITEMS[item.itemCode.toLowerCase()];
                  const avgSell = item.sellQty > 0 ? item.sellMoney / item.sellQty : 0;
                  return (
                    <div key={item.itemCode} className="grid grid-cols-[1.6fr_1fr_1fr] text-[10px] md:text-xs p-2.5 md:p-3 border-b border-slate-800/25 hover:bg-slate-900/50 items-center">
                      <span className="text-slate-200 font-semibold truncate pr-1">{cfg?.name || item.itemCode}</span>
                      <span className="text-right font-mono text-amber-400 font-bold">{formatMoney(item.untrackedQty)}</span>
                      <span className="text-right font-mono text-slate-300">{formatMoney(avgSell * item.untrackedQty)}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TABLE MUTASI */}
          <div className="bg-[#0C0D13] border border-slate-800/50 rounded-xl overflow-x-auto max-h-[400px] overflow-y-auto">
            <div>
              <div className="grid grid-cols-6 text-[12px] font-bold text-slate-500 uppercase p-3 border-b border-slate-800/25 sticky top-0 bg-[#0C0D13] z-10">
                <span>Waktu</span>
                <span>Tipe</span>
                <span>Item/Qty</span>
                <span className="text-right">Harga Beli</span>
                <span className="text-right">Harga Jual</span>
                <span className="text-right">Profit</span>
              </div>
              {rows.slice(0, 50).map((tx) => {
                const isBuy = tx.side === 'buy';
                const isSell = tx.side === 'sell';
                return (
                  <div key={tx._id} className="grid grid-cols-6 text-xs p-3 border-b border-slate-800/25 hover:bg-slate-900/50 items-center">
                    <span className="text-slate-400 font-mono">{new Date(tx.createdAt).toLocaleDateString()}</span>
                    <span>
                      <span className={`inline-flex px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${isBuy ? 'bg-sky-500/10 text-sky-400 border border-sky-500/20' : isSell ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' : 'bg-slate-800 text-slate-400 border border-slate-700'}`}>
                        {isBuy ? 'Beli' : isSell ? 'Jual' : tx.transactionType}
                      </span>
                    </span>
                    <span className="text-slate-300 truncate pr-2">{tx.itemCode || '-'} <span className="text-slate-500">{tx.quantity || 0}</span></span>
                    <span className="text-right font-mono text-slate-400">{(isBuy || isSell) ? (tx.costBasis > 0 ? formatPrice(tx.costBasis) : '-') : '-'}</span>
                    <span className="text-right font-mono text-slate-300">{isSell ? formatPrice(tx.unitPrice) : '-'}</span>
                    <span className={`text-right font-mono font-bold ${isSell ? tx.profitThisTx > 0 ? 'text-emerald-400' : tx.profitThisTx < 0 ? 'text-rose-400' : 'text-slate-500' : 'text-slate-600'}`}>
                      {isSell ? `${tx.profitThisTx > 0 ? '+' : ''}${formatMoney(tx.profitThisTx)}` : '-'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
