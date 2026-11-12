// src/components/TransactionLedger.tsx
import React, { useState, useMemo } from 'react';
import { FileText, TrendingUp, Wallet } from 'lucide-react';
import CurrencyIcon from './CurrencyIcon';
import ItemIcon from './ItemIcon';
import { GAME_ITEMS } from '../data/gameConfig';
import type { PublicTradingOrders } from '../services/warera/transactionService';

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

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

function calculateLedger(transactions: any[], userId: string) {
  const sortedTx = [...transactions]
    .filter((tx) => tx.transactionType === 'trading' || tx.transactionType === 'itemMarket')
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

  const inv: Record<string, { qty: number, avg: number }> = {};
  const itemTotals: Record<string, {
    itemCode: string;
    buyQty: number;
    buyMoney: number;
    sellQty: number;
    sellMoney: number;
    profit: number;
  }> = {};
  let totalRealizedProfit = 0;
  let totalInvested = 0;
  const malformed: any[] = [];

  const rows = sortedTx.map(tx => {
    const isBuy = tx.buyerId === userId;
    const isSell = tx.sellerId === userId;
    const qty = num(tx.quantity);
    const money = num(tx.money || tx.amount || tx.price);
    const price = qty > 0 && Number.isFinite(money) ? money / qty : NaN;
    const code = (tx.itemCode || 'unknown').toLowerCase();
    let profit = 0;
    let costBasis = 0;

    if (!Number.isFinite(price) && (isBuy || isSell) && malformed.length < 10) {
      malformed.push({ itemCode: tx.itemCode, createdAt: tx.createdAt, quantity: tx.quantity, money: tx.money, amount: tx.amount, price: tx.price });
    }

    if (!itemTotals[code]) {
      itemTotals[code] = { itemCode: tx.itemCode || code, buyQty: 0, buyMoney: 0, sellQty: 0, sellMoney: 0, profit: 0 };
    }

    if (isBuy && Number.isFinite(price)) {
      const old = inv[code] || { qty: 0, avg: 0 };
      const newQty = old.qty + qty;
      const newAvg = (old.qty * old.avg + money) / newQty;
      inv[code] = { qty: newQty, avg: newAvg };
      costBasis = price;
      itemTotals[code].buyQty += qty;
      itemTotals[code].buyMoney += money;
    } else if (isSell && Number.isFinite(price) && inv[code] && inv[code].qty > 0) {
      // Jual lebih dari posisi (beli lama di luar periode) hanya dihitung
      // sebesar posisi yang dimiliki — sisanya tidak punya cost basis.
      const sellable = Math.min(qty, inv[code].qty);
      costBasis = inv[code].avg;
      profit = (price - costBasis) * sellable;
      totalRealizedProfit += profit;
      inv[code].qty = Math.max(0, inv[code].qty - qty);
      itemTotals[code].sellQty += qty;
      itemTotals[code].sellMoney += money;
      itemTotals[code].profit += profit;
    }

    return {
      ...tx,
      side: isBuy ? 'buy' : isSell ? 'sell' : 'other',
      unitPrice: price,
      costBasis,
      profitThisTx: profit,
    };
  });

  if (malformed.length > 0) {
    console.warn('[LedgerCalc] transaksi dengan data angka tidak valid (profit NaN sebelumnya):', malformed);
  }

  totalInvested = Object.values(inv).reduce((s, i) => s + (Number.isFinite(i.qty * i.avg) ? i.qty * i.avg : 0), 0);
  const items = Object.values(itemTotals)
    .filter((i) => i.buyQty > 0 && i.sellQty > 0)
    .sort((a, b) => (b.buyMoney + b.sellMoney) - (a.buyMoney + a.sellMoney));
  return { rows: rows.reverse(), items, totalRealizedProfit, totalInvested };
}

type LedgerPeriod = '1d' | '7d' | '30d' | 'today';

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
}

export default function TransactionLedger({
  transactions,
  userId,
  filterActive = false,
  period = '30d',
  onPeriodChange,
  orders = null,
  ordersLoading = false,
}: TransactionLedgerProps) {
  // Fallback: bila parent tidak mengirim handler periode, kelola + saring sendiri.
  const [internalPeriod, setInternalPeriod] = useState<LedgerPeriod>('1d');
  const effectivePeriod = onPeriodChange ? period : internalPeriod;
  const handlePeriod = (p: LedgerPeriod) => {
    if (onPeriodChange) onPeriodChange(p);
    else setInternalPeriod(p);
  };

  // Saring data sesuai periode (batas kalender UTC = reset harian game).
  // Idempoten: aman walau parent sudah menyaring sebelumnya.
  const periodTx = useMemo(() => {
    const list = transactions || [];
    const cutoff = periodCutoffMs(effectivePeriod);
    return list.filter((t) => {
      const x = new Date(t?.createdAt).getTime();
      return Number.isFinite(x) && x >= cutoff;
    });
  }, [transactions, effectivePeriod]);

  console.log(
    `[LedgerUI] Period: ${effectivePeriod}, In: ${transactions?.length ?? 0}, Out: ${periodTx.length}, ` +
    `Cutoff: ${new Date(periodCutoffMs(effectivePeriod)).toISOString()}`,
  );

  const { rows, items, totalRealizedProfit, totalInvested } = calculateLedger(periodTx, userId);

  return (
    <div className="space-y-4">
      {/* FILTER PERIODE */}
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

      {/* ANTRIAN ORDER TERBUKA (tradingOrder.getPublicOrdersByOwner) */}
      {orders && (orders.buys.length > 0 || orders.sells.length > 0) && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Antrian Order</div>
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
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                  <div className="grid grid-cols-[1.6fr_1fr_0.8fr] text-[9px] font-bold text-slate-500 uppercase px-3 py-1.5 border-b border-slate-800/25">
                    <span>Item</span>
                    <span className="text-right">Harga/u</span>
                    <span className="text-right">Qty</span>
                  </div>
                  <div className="max-h-52 overflow-y-auto">
                    {tbl.list.map((o) => {
                      const cfg = GAME_ITEMS[o.itemCode] || GAME_ITEMS[o.itemCode.toLowerCase()];
                      return (
                        <div key={o.id || `${o.itemCode}-${o.price}-${o.side}`} className="grid grid-cols-[1.6fr_1fr_0.8fr] items-center px-3 py-1.5 border-b border-slate-800/25 hover:bg-slate-900/40">
                          <span className="flex items-center gap-1.5 min-w-0">
                            <ItemIcon itemCode={o.itemCode} size="sm" className="w-5 h-5 object-contain shrink-0" />
                            <span className="text-[10px] font-semibold text-slate-200 truncate" title={cfg?.name || o.itemCode}>
                              {cfg?.name || o.itemCode}
                            </span>
                          </span>
                          <span className="text-right text-[10px] font-mono text-slate-300">{formatPrice(o.price)}</span>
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
          {/* Perbaikan: Menggunakan max-h-[400px] overflow-y-auto untuk batas tinggi scroll, dan membuang min-h-[50%] */}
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
                    <span className="text-right font-mono text-slate-400">{(isBuy || isSell) ? formatPrice(tx.costBasis) : '-'}</span>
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
