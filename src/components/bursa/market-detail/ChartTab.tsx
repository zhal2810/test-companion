import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { RefreshCw, TrendingDown, TrendingUp } from 'lucide-react';
import CandleChart from '../../CandleChart';
import { formatPrice } from '../../../utils/priceHelper';
import type { Candle } from '../../../api/apiClient';

interface OrderLevel {
  price: number;
  quantity: number;
}

interface ChartTabProps {
  item: { item: string; name: string; price: number; topBuy?: string; topSell?: string };
  filteredCandles: Candle[];
  areaData: { time: number; price: number }[];
  areaHasTime: boolean;
  loading: boolean;
  errorMsg: string;
  chartView: 'line' | 'candle';
  setChartView: (view: 'line' | 'candle') => void;
  displayTf: string;
  setDisplayTf: (tf: string) => void;
  candleSource: 'own' | 'pulse' | 'series' | 'dummy' | null;
  buyLevels: OrderLevel[];
  sellLevels: OrderLevel[];
  displayPrice: number;
  displayChange: number;
  displayHigh: number;
  displayLow: number;
  displayVolume: number | null;
  tfLabel: string;
  spread: { abs: number; pct: number } | null;
  hasCandles: boolean;
}

function formatVolume(value: unknown): string {
  const num = Number(value);
  if (Number.isNaN(num)) return '—';
  return Math.round(num).toLocaleString('id-ID');
}

export default function ChartTab({
  item,
  filteredCandles,
  areaData,
  areaHasTime,
  loading,
  errorMsg,
  chartView,
  setChartView,
  displayTf,
  setDisplayTf,
  candleSource,
  buyLevels,
  sellLevels,
  displayPrice,
  displayChange,
  displayHigh,
  displayLow,
  displayVolume,
  tfLabel,
  spread,
  hasCandles,
}: ChartTabProps) {
  const isUp = displayChange >= 0;

  return (
    <div className="w-full space-y-4 p-3 sm:p-4">
      <div className="w-full border border-slate-800/50 bg-[#090A0F] p-3 sm:p-4">
        <div className="flex items-center justify-between mb-2 gap-2 flex-wrap">
          <div className="text-sm font-bold text-slate-200 flex items-center gap-1.5">
            Price chart
            {candleSource && chartView === 'candle' && (
              <span className={`text-[8px] font-mono px-1.5 py-0.5 rounded border ${candleSource === 'own' ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30' : 'bg-amber-500/10 text-amber-400 border-amber-500/30'}`}>
                SRC:{candleSource}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1">
              <button
                onClick={() => setChartView('line')}
                className={`text-[10px] font-bold px-2 py-0.5 rounded transition duration-150 cursor-pointer ${
                  chartView === 'line' ? 'bg-slate-800 text-white border border-slate-700' : 'text-slate-500 hover:text-slate-300'
                }`}
              >
                Line
              </button>
              <button
                onClick={() => setChartView('candle')}
                className={`text-[10px] font-bold px-2 py-0.5 rounded transition duration-150 cursor-pointer ${
                  chartView === 'candle' ? 'bg-slate-800 text-white border border-slate-700' : 'text-slate-500 hover:text-slate-300'
                }`}
              >
                Candle
              </button>
            </div>
            {chartView === 'line' && (
              <label className="flex items-center gap-1.5 text-[11px] text-slate-500">
                Period:
                <select
                  value={displayTf}
                  onChange={(e) => setDisplayTf(e.target.value)}
                  className="bg-[#0C0D13] text-slate-300 border border-slate-700 rounded-md px-1.5 py-1 text-[11px] outline-none cursor-pointer"
                >
                  <option value="day">24 hours</option>
                  <option value="week">7 days</option>
                  <option value="month">30 days</option>
                </select>
              </label>
            )}
          </div>
        </div>

        {chartView === 'candle' ? (
          <CandleChart
            itemCode={item.item}
            candles={filteredCandles}
            loading={loading}
            errorMsg={errorMsg}
            tf={displayTf}
            setTf={setDisplayTf}
            source={candleSource}
            buyLevels={buyLevels}
            sellLevels={sellLevels}
          />
        ) : loading && areaData.length === 0 ? (
          <div className="flex items-center justify-center py-16 text-xs text-slate-500">
            <RefreshCw className="w-5 h-5 animate-spin" />
          </div>
        ) : areaData.length > 1 ? (
          <ResponsiveContainer width="100%" height={260}>
            <AreaChart data={areaData} margin={{ top: 5, right: 10, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="priceFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#38BDF8" stopOpacity={0.35} />
                  <stop offset="100%" stopColor="#38BDF8" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="#1E293B" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="time"
                tick={{ fill: '#64748B', fontSize: 9 }}
                tickLine={false}
                axisLine={{ stroke: '#1E293B' }}
                minTickGap={48}
                tickFormatter={(v) => {
                  if (!areaHasTime) return '';
                  const d = new Date(Number(v));
                  if (Number.isNaN(d.getTime())) return '';
                  const mm = String(d.getMonth() + 1).padStart(2, '0');
                  const dd = String(d.getDate()).padStart(2, '0');
                  const hh = String(d.getHours()).padStart(2, '0');
                  const mi = String(d.getMinutes()).padStart(2, '0');
                  return `${d.getFullYear()}-${mm}-${dd} ${hh}:${mi}`;
                }}
              />
              <YAxis
                domain={['auto', 'auto']}
                tick={{ fill: '#94A3B8', fontSize: 10 }}
                width={52}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v) => formatPrice(Number(v))}
              />
              <Tooltip
                contentStyle={{ background: '#0C0D13', border: '1px solid #1E293B', borderRadius: 8, fontSize: 12 }}
                labelFormatter={(v) => {
                  if (!areaHasTime) return '';
                  const d = new Date(Number(v));
                  if (Number.isNaN(d.getTime())) return '';
                  return d.toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
                }}
                formatter={(value) => [formatPrice(Number(value ?? 0)), 'Harga']}
              />
              <Area
                type="monotone"
                dataKey="price"
                stroke="#38BDF8"
                strokeWidth={2}
                fill="url(#priceFill)"
                dot={false}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        ) : (
          <div className="text-center py-12 text-xs text-slate-500">
            {errorMsg || 'Belum ada data histori harga yang cukup buat chart item ini.'}
          </div>
        )}
      </div>

      <div className="space-y-4 px-3 sm:px-4 pb-4">
        <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5 border-b border-slate-800/25 pb-1.5">
          <span>Keterangan & Ringkasan Pasar</span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-3 bg-slate-900/30 border border-slate-800/50 rounded-xl">
          <div>
            <div className="text-[9px] uppercase tracking-wider text-slate-500 font-bold mb-0.5">Harga Ticker</div>
            {loading && !hasCandles ? (
              <div className="h-5 w-16 bg-slate-800/60 rounded animate-pulse" />
            ) : (
              <div className="text-sm font-mono font-black text-white">{formatPrice(displayPrice)}</div>
            )}
          </div>
          <div>
            <div className="text-[9px] uppercase tracking-wider text-slate-500 font-bold mb-0.5">Perubahan ({tfLabel})</div>
            {loading && !hasCandles ? (
              <div className="h-5 w-16 bg-slate-800/60 rounded animate-pulse" />
            ) : (
              <div className={`text-sm font-mono font-black flex items-center gap-1 ${isUp ? 'text-emerald-400' : 'text-rose-400'}`}>
                {isUp ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
                {isUp ? '+' : ''}{displayChange.toFixed(2)}%
              </div>
            )}
          </div>
          <div>
            <div className="text-[9px] uppercase tracking-wider text-slate-500 font-bold mb-0.5">High / Low</div>
            {loading && !hasCandles ? (
              <div className="h-5 w-20 bg-slate-800/60 rounded animate-pulse" />
            ) : (
              <div className="text-xs font-mono font-bold text-slate-300">{formatPrice(displayHigh)} / {formatPrice(displayLow)}</div>
            )}
          </div>
          <div>
            <div className="text-[9px] uppercase tracking-wider text-slate-500 font-bold mb-0.5">Volume & Top Order</div>
            <div className="text-xs font-mono font-bold text-slate-300">
              {displayVolume !== null ? formatVolume(displayVolume) : '—'} <span className="text-[10px] text-slate-500 font-normal">(Vol)</span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="bg-emerald-950/20 border border-emerald-500/20 rounded-lg p-2 flex flex-col gap-0.5 items-center text-center">
            <span className="text-[10px] uppercase tracking-wider text-emerald-500/80 font-bold">Top Bid:</span>
            <span className="text-xs font-mono font-extrabold text-emerald-400 truncate">{item.topBuy || '—'}</span>
          </div>
          <div className="bg-yellow-900/40 border border-yellow-800/70 rounded-lg p-2 flex flex-col gap-0.5 items-center text-center">
            <span className="text-[10px] uppercase tracking-wider text-yellow-500 font-bold">Spread</span>
            {spread ? (
              <span className={`text-xs font-mono font-extrabold ${spread.abs < 0 ? 'text-yellow-400' : 'text-yellow-300'}`}>
                {formatPrice(spread.abs)}{' '}
                <span className="text-[10px] text-yellow-500 font-normal">({spread.pct.toFixed(2)}%)</span>
              </span>
            ) : (
              <span className="text-xs font-mono font-extrabold text-slate-500">—</span>
            )}
          </div>
          <div className="bg-rose-950/20 border border-rose-500/20 rounded-lg p-2 flex flex-col gap-0.5 items-center text-center">
            <span className="text-[10px] uppercase tracking-wider text-rose-500/80 font-bold">Top Ask:</span>
            <span className="text-xs font-mono font-extrabold text-rose-400 truncate">{item.topSell || '—'}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
