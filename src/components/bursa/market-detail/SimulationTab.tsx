import { useEffect, useState } from 'react';
import CurrencyIcon from '../../CurrencyIcon';
import { formatPrice } from '../../../utils/priceHelper';

interface SimulationTabProps {
  itemCode: string;
  bestBid: number | null;
  bestOffer: number | null;
}

export default function SimulationTab({ itemCode, bestBid, bestOffer }: SimulationTabProps) {
  const [simBuyPrice, setSimBuyPrice] = useState('');
  const [simBuyQty, setSimBuyQty] = useState('100');
  const [simSellPrice, setSimSellPrice] = useState('');
  const [simSellQty, setSimSellQty] = useState('100');

  useEffect(() => {
    if (!simBuyPrice && bestOffer) setSimBuyPrice(String(bestOffer));
    if (!simSellPrice && bestBid) setSimSellPrice(String(bestBid));
  }, [bestOffer, bestBid, simBuyPrice, simSellPrice]);

  useEffect(() => {
    setSimBuyPrice('');
    setSimSellPrice('');
  }, [itemCode]);

  const result = (() => {
    const bp = Number(simBuyPrice);
    const bq = Number(simBuyQty);
    const sp = Number(simSellPrice);
    const sq = Number(simSellQty);
    if (!Number.isFinite(bp) || !Number.isFinite(bq) || !Number.isFinite(sp) || !Number.isFinite(sq) || bq <= 0 || sq <= 0) {
      return null;
    }
    const totalBuy = bp * bq;
    const totalSell = sp * sq;
    const gross = totalSell - totalBuy;
    const roi = totalBuy > 0 ? (gross / totalBuy) * 100 : 0;
    const profitPerUnit = sq > 0 ? gross / sq : 0;
    const breakEven = sq > 0 ? totalBuy / sq : 0;
    return { gross, roi, profitPerUnit, breakEven };
  })();

  return (
    <div className="p-3 sm:p-4 space-y-2">
      <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider border-b border-slate-800/25 pb-1.5">Simulasi Lokal</div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div className="bg-slate-900/40 border border-slate-800/50 rounded-lg p-2 overflow-hidden">
          <div className="text-[9px] uppercase text-emerald-500 font-bold mb-1">BUY</div>
          <div className="flex gap-1 mb-1">
            <input type="number" step={0.001} value={simBuyPrice} onChange={(e) => setSimBuyPrice(e.target.value)} placeholder={bestOffer ? String(bestOffer) : '1.654'} className="flex-1 min-w-0 bg-slate-950 border border-slate-800/50 rounded px-1.5 py-1 text-xs font-mono text-white" />
            <span className="text-[10px] text-slate-500 self-center shrink-0">×</span>
            <input type="number" step={1} value={simBuyQty} onChange={(e) => setSimBuyQty(e.target.value)} placeholder="100" className="w-16 shrink-0 bg-slate-950 border border-slate-800/50 rounded px-1.5 py-1 text-xs font-mono text-white text-center" />
          </div>
          <div className="flex gap-1 flex-wrap mb-1">
            {[100, 500, 1000, 5000, 10000].map((v) => (
              <button key={v} onClick={() => setSimBuyQty(String(v))} className={`text-[8.5px] px-1.5 py-0.5 rounded border ${simBuyQty === String(v) ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30' : 'bg-slate-800 text-slate-500 border-slate-700'}`}>{v >= 1000 ? `${v / 1000}k` : v}</button>
            ))}
          </div>
          <div className="text-[9px] font-mono text-slate-400 flex items-center gap-1 flex-wrap">
            Total: <span className="text-white font-bold">{(() => { const p = Number(simBuyPrice), q = Number(simBuyQty); return Number.isFinite(p) && Number.isFinite(q) ? formatPrice(p * q) : '—'; })()}</span>
            <CurrencyIcon className="w-2.5 h-2.5 inline-block" />
          </div>
        </div>
        <div className="bg-slate-900/40 border border-slate-800/50 rounded-lg p-2 overflow-hidden">
          <div className="text-[9px] uppercase text-rose-500 font-bold mb-1">SELL</div>
          <div className="flex gap-1 mb-1">
            <input type="number" step={0.001} value={simSellPrice} onChange={(e) => setSimSellPrice(e.target.value)} placeholder={bestBid ? String(bestBid) : '1.655'} className="flex-1 min-w-0 bg-slate-950 border border-slate-800/50 rounded px-1.5 py-1 text-xs font-mono text-white" />
            <span className="text-[10px] text-slate-500 self-center shrink-0">×</span>
            <input type="number" step={1} value={simSellQty} onChange={(e) => setSimSellQty(e.target.value)} placeholder="100" className="w-16 shrink-0 bg-slate-950 border border-slate-800/50 rounded px-1.5 py-1 text-xs font-mono text-white text-center" />
          </div>
          <div className="flex gap-1 flex-wrap mb-1">
            {[100, 500, 1000, 5000, 10000].map((v) => (
              <button key={v} onClick={() => setSimSellQty(String(v))} className={`text-[8.5px] px-1.5 py-0.5 rounded border ${simSellQty === String(v) ? 'bg-rose-500/20 text-rose-400 border-rose-500/30' : 'bg-slate-800 text-slate-500 border-slate-700'}`}>{v >= 1000 ? `${v / 1000}k` : v}</button>
            ))}
          </div>
          <div className="text-[9px] font-mono text-slate-400 flex items-center gap-1 flex-wrap">
            Total: <span className="text-white font-bold">{(() => { const p = Number(simSellPrice), q = Number(simSellQty); return Number.isFinite(p) && Number.isFinite(q) ? formatPrice(p * q) : '—'; })()}</span>
            <CurrencyIcon className="w-2.5 h-2.5 inline-block" />
          </div>
        </div>
      </div>
      {!result ? (
        <div className="text-[10px] text-slate-600 text-center">Isi harga & qty buy/sell</div>
      ) : (
        <div className="grid grid-cols-2 gap-2 text-[9px] font-mono">
          <div className="bg-slate-950/60 border border-slate-800/50 rounded p-1.5 text-center overflow-hidden">
            <div className="text-slate-500 uppercase text-[7.5px]">Gross</div>
            <div className={`font-bold text-[10px] flex items-center justify-center gap-1 ${result.gross >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
              {result.gross >= 0 ? '+' : ''}{formatPrice(result.gross)} <CurrencyIcon className="w-2.5 h-2.5 inline-block" />
            </div>
          </div>
          <div className="bg-slate-950/60 border border-slate-800/50 rounded p-1.5 text-center overflow-hidden">
            <div className="text-slate-500 uppercase text-[7.5px]">ROI</div>
            <div className={`font-bold text-[10px] ${result.roi >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{result.roi >= 0 ? '+' : ''}{result.roi.toFixed(2)}%</div>
          </div>
          <div className="bg-slate-950/60 border border-slate-800/50 rounded p-1.5 text-center overflow-hidden">
            <div className="text-slate-500 uppercase text-[7.5px]">Profit/Unit</div>
            <div className={`font-bold text-[10px] flex items-center justify-center gap-1 ${result.profitPerUnit >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
              {result.profitPerUnit >= 0 ? '+' : ''}{formatPrice(result.profitPerUnit)} <CurrencyIcon className="w-2.5 h-2.5 inline-block" />
            </div>
          </div>
          <div className="bg-slate-950/60 border border-slate-800/50 rounded p-1.5 text-center overflow-hidden">
            <div className="text-slate-500 uppercase text-[7.5px]">Break-even</div>
            <div className="font-bold text-[10px] text-slate-300 flex items-center justify-center gap-1">
              {formatPrice(result.breakEven)} <CurrencyIcon className="w-2.5 h-2.5 inline-block" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
