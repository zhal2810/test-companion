import React from 'react';
import ItemIcon from '../ItemIcon';
import { formatPrice } from '../../utils/priceHelper';
import type { BursaRow } from './types';

const SPREAD_NARROW = 1;
const SPREAD_WIDE = 3;

interface MarketTableProps {
  rows: BursaRow[];
  onSelect: (row: BursaRow) => void;
  onPrefetch?: (itemCode: string) => void;
}

function formatCompact(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  const number = Number(value);
  const absolute = Math.abs(number);
  if (absolute >= 1_000_000_000) return `${(number / 1_000_000_000).toFixed(2)}B`;
  if (absolute >= 1_000_000) return `${(number / 1_000_000).toFixed(2)}M`;
  if (absolute >= 1_000) return `${(number / 1_000).toFixed(1)}K`;
  return number.toLocaleString('id-ID', { maximumFractionDigits: 2 });
}

function spreadOf(row: BursaRow): number | null {
  if (row.bestBid === null || row.bestOffer === null) return null;
  return row.bestOffer - row.bestBid;
}

// Spread sering < 0.01 (harga bursa 3 desimal), jadi jangan pakai formatCompact
// yang membulatkan 2 desimal -> akan tampil "0" padahal bukan nol.
function formatSpread(value: number): string {
  const abs = Math.abs(value);
  if (abs === 0) return '0';
  if (abs < 0.001) return value.toFixed(5);
  if (abs < 1) return value.toFixed(3);
  return formatCompact(value);
}

function spreadClass(spread: number | null): string {
  if (spread === null) return 'text-slate-600';
  if (spread < SPREAD_NARROW) return 'text-rose-400';
  if (spread <= SPREAD_WIDE) return 'text-amber-300';
  return 'text-emerald-400';
}

function liquidityColor(score: number): { dot: string; label: string } {
  if (score >= 60) return { dot: 'bg-emerald-400 shadow-emerald-400/50', label: 'Likuid' };
  if (score >= 35) return { dot: 'bg-amber-400 shadow-amber-400/50', label: 'Sedang' };
  return { dot: 'bg-rose-500 shadow-rose-500/50', label: 'Sepi' };
}

function liquidityTitle(row: BursaRow): string {
  const parts = [
    `Skor likuiditas ${row.liquidityScore}/100`,
    `Turnover 24j: ${formatCompact(row.turnover24h)}`,
    `Kedalaman book: ${formatCompact(row.depthValue)}`,
    `Spread: ${row.spreadPct !== null ? `${row.spreadPct.toFixed(2)}%` : '—'}`,
  ];
  return parts.join('\n');
}

function ChangeCell({ value }: { value: number | null }) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) {
    return <span className="text-slate-600">—</span>;
  }
  const number = Number(value);
  const className = number > 0
    ? 'text-emerald-400 bg-emerald-950/25 border-emerald-500/20'
    : number < 0
      ? 'text-rose-400 bg-rose-950/25 border-rose-500/20'
      : 'text-slate-400 bg-slate-900 border-slate-700';
  return (
    <span className={`inline-flex min-w-[52px] justify-end rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${className}`}>
      {number > 0 ? '+' : ''}{number.toFixed(2)}%
    </span>
  );
}

export default function MarketTable({ rows, onSelect, onPrefetch }: MarketTableProps) {
 return (
  <div className="overflow-x-auto border border-slate-800/50 rounded-xl max-w-full">
    <table className="w-full text-[11px] [&_th]:px-2.5 [&_th]:py-1 [&_td]:px-2.5 [&_td]:py-1 [&_td]:whitespace-nowrap [&_th:not(:first-child)]:w-px [&_th:not(:first-child)]:whitespace-nowrap">
      <thead className="bg-[#07080E] text-[9px] uppercase tracking-wider border-b border-slate-800/25 sticky top-0 z-10">
        <tr className="text-slate-100">
          <th className="text-left font-bold">Item</th>
          <th className="text-center font-bold">Price</th>
          <th className="text-center font-bold">Likuid</th>
          <th className="text-center font-bold">24H</th>
          <th className="text-center font-bold">7D</th>
          <th className="text-center font-bold text-emerald-500/80">Best Buy</th>
          <th className="text-center font-bold text-rose-500/80">Best Sell</th>
          <th className="text-center font-bold text-amber-500/80">Spread</th>
          <th className="text-center font-bold">Buy Orders</th>
          <th className="text-center font-bold">Buy Qty</th>
          <th className="text-center font-bold">Buy Value</th>
          <th className="text-center font-bold">Sell Orders</th>
          <th className="text-center font-bold">Sell Qty</th>
          <th className="text-center font-bold">Sell Value</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-800/40">
        {rows.map((row) => {
          const spread = spreadOf(row);
          return (
            <tr
              key={row.item}
              onClick={() => onSelect(row)}
              onMouseEnter={() => onPrefetch?.(row.item)}
              className="cursor-pointer hover:bg-slate-900/50 transition-colors"
            >
              <td>
                <span className="flex items-center gap-1">
                  <span className="w-6 h-6 shrink-0 flex items-center justify-center">
                    <ItemIcon itemCode={row.item} size="sm" className="w-full h-full object-contain" />
                  </span>
                  <span className="flex flex-col min-w-0">
                    <span className="text-[11px] font-bold text-white truncate">{row.name}</span>
                    <span className="text-[9px] font-mono text-slate-500 truncate">{row.item}</span>
                  </span>
                </span>
              </td>
              <td className="text-center font-mono font-bold text-slate-200">{formatPrice(row.price)}</td>
              <td className="text-center">
                <span
                  title={liquidityTitle(row)}
                  className="inline-flex items-center justify-center w-5 h-5 rounded-full hover:bg-slate-800/60 cursor-help"
                >
                  <span className={`inline-block w-2.5 h-2.5 rounded-full shadow-[0_0_6px] ${liquidityColor(row.liquidityScore).dot}`} />
                </span>
              </td>
              <td className="text-center"><ChangeCell value={row.change24h} /></td>
              <td className="text-center"><ChangeCell value={row.change7d} /></td>
              <td className="text-center font-mono text-emerald-300/90">
                {row.bestBid !== null ? formatPrice(row.bestBid) : '—'}
              </td>
              <td className="text-center font-mono text-rose-300/90">
                {row.bestOffer !== null ? formatPrice(row.bestOffer) : '—'}
              </td>
              <td className={`text-center font-mono font-bold ${spreadClass(spread)}`}>
                {spread !== null ? formatSpread(spread) : '—'}
              </td>
              <td className="text-center font-mono text-slate-300">{row.buyOrderCount}</td>
              <td className="text-center font-mono text-slate-300">{formatCompact(row.buyQty)}</td>
              <td className="text-center font-mono text-slate-300">{formatCompact(row.buyValue)}</td>
              <td className="text-center font-mono text-slate-300">{row.sellOrderCount}</td>
              <td className="text-center font-mono text-slate-300">{formatCompact(row.sellQty)}</td>
              <td className="text-center font-mono text-slate-300">{formatCompact(row.sellValue)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  </div>
);
}