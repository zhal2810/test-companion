import React, { useEffect, useRef, useState } from 'react';

import {
  createChart,
  ColorType,
  CandlestickSeries,
  LineSeries,
  HistogramSeries,
  createTextWatermark,
  type IChartApi,
  type ISeriesApi,
} from 'lightweight-charts';

import { type Candle } from '../api/apiClient';
import { calculateSMA } from '../utils/signalEngine';
import { formatPrice } from '../utils/priceHelper';

import { RefreshCw } from 'lucide-react';

function formatCompactQty(n: number): string {
  const v = Number(n) || 0;
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(Math.round(v));
}

interface OrderBookLevel {
  price: number;
  quantity: number;
}

// Format waktu ke WIB (UTC+7) untuk label sumbu bawah chart dan crosshair.
// Candle API berupa timestamp UTC, jadi perlu konversi eksplisit ke Asia/Jakarta.
function formatWIB(timestamp: number): string {
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(timestamp * 1000));
}

interface CandleChartProps {
  itemCode: string;
  candles: Candle[];
  loading: boolean;
  errorMsg: string;
  tf: string;
  setTf: (tf: string) => void;
  source?: 'own' | 'pulse' | 'series' | 'dummy' | null;
  buyLevels?: OrderBookLevel[];
  sellLevels?: OrderBookLevel[];
}

const TIMEFRAMES: { value: string; label: string }[] = [
  { value: 'day', label: '24H · 1H' },
  { value: 'week', label: '7D · 1H' },
  { value: 'month', label: '30D · 1H' },
];


export default function CandleChart({
  itemCode,
  candles,
  loading,
  errorMsg,
  tf,
  setTf,
  source = null,
  buyLevels = [],
  sellLevels = [],
}: CandleChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);

  const [showMA, setShowMA] = useState(true);

  const bidVolume = buyLevels.reduce((sum, l) => sum + (Number(l.quantity) || 0), 0);
  const offerVolume = sellLevels.reduce((sum, l) => sum + (Number(l.quantity) || 0), 0);
  const totalVolume = bidVolume + offerVolume;
  const bidPct = totalVolume > 0 ? (bidVolume / totalVolume) * 100 : 50;
  const offerPct = totalVolume > 0 ? 100 - bidPct : 50;
  const bidLevels = [...buyLevels].sort((a, b) => Number(b.price) - Number(a.price)).slice(0, 5);
  const offerLevels = [...sellLevels].sort((a, b) => Number(a.price) - Number(b.price)).slice(0, 5);
  const maxBidQty = Math.max(1, ...bidLevels.map((l) => Number(l.quantity) || 0));
  const maxOfferQty = Math.max(1, ...offerLevels.map((l) => Number(l.quantity) || 0));

  // Main candle chart
  useEffect(() => {
    if (loading || errorMsg || candles.length === 0) {
      if (chartRef.current) {
        chartRef.current.remove();
        chartRef.current = null;
      }
      return;
    }

    if (!containerRef.current) return;

    // Bersihkan chart lama sebelum membuat chart baru
    if (chartRef.current) {
      chartRef.current.remove();
      chartRef.current = null;
    }

    const chart = createChart(containerRef.current, {
      layout: {
        background: {
          type: ColorType.Solid,
          color: 'transparent',
        },
        textColor: '#94A3B8',
        attributionLogo: false as any,
      },
      grid: {
        vertLines: {
          color: '#1E293B',
        },
        horzLines: {
          color: '#1E293B',
        },
      },
      width: containerRef.current.clientWidth,
      height: 280,
      localization: {
        timeFormatter: (timestamp: number) => formatWIB(timestamp),
      },
      timeScale: {
        timeVisible: true,
        secondsVisible: false,
        tickMarkFormatter: (time: any) => {
          if (typeof time !== 'number') return null;
          return formatWIB(time);
        },
      },
    } as any);

    // Presisi sumbu harga: fixed 3 desimal.
    const pricePrecision = 3;
    const minMove = 0.001;

    // Data fallback dari series Realmarijn berupa candle sintetis
    // (open===high===low===close) dan dirender sebagai line. Sumbernya
    // diketahui eksplisit (BUKAN tebakan): hanya 'series' yang jadi garis.
    // OHLC asli yang kebetulan datar (item sepi, 1 tx/bucket) tetap candle.
    const isSeriesFallback =
      source !== null && source !== undefined
        ? source === 'series'
        : candles.length > 0 &&
          candles.every((c) => c.open === c.high && c.high === c.low && c.low === c.close);

    const series = isSeriesFallback
      ? chart.addSeries(LineSeries, {
          color: '#34D399',
          lineWidth: 2,
          priceLineVisible: false,
          crosshairMarkerVisible: true,
          priceFormat: {
            type: 'price',
            precision: pricePrecision,
            minMove,
          },
        } as any)
      : chart.addSeries(CandlestickSeries, {
          upColor: '#34D399',
          downColor: '#FB7185',
          borderVisible: false,
          wickUpColor: '#34D399',
          wickDownColor: '#FB7185',
          priceFormat: {
            type: 'price',
            precision: pricePrecision,
            minMove,
          },
        });

    // Configure price scale untuk konsisten
    const priceScale = series.priceScale();
    priceScale.applyOptions({
      autoScale: true,
      mode: 0, // 0 = Normal (linear). Jangan 1 — itu Logarithmic.
      invertScale: false,
      alignLabels: true,
      borderVisible: true,
      borderColor: '#1E293B',
      textColor: '#94A3B8',
      entireTextOnly: false,
      ticksVisible: true,
    });

    const formatted = candles
      .map((c: Candle) => ({
        time: c.time as any,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
      .sort(
        (a, b) =>
          (a.time as number) -
          (b.time as number)
      );

    series.setData(
      isSeriesFallback
        ? formatted.map((c) => ({ time: c.time, value: c.close }))
        : formatted
    );

    // MA overlay
    if (showMA && candles.length >= 9) {
      const sorted = [...formatted].sort((a,b)=> (a.time as number)-(b.time as number));
      const closes = sorted.map(c=> c.close);
      const times = sorted.map(c=> c.time);

      const ma9 = calculateSMA(closes, 9);
      const ma21 = calculateSMA(closes, 21);
      const ma20 = calculateSMA(closes, 20);

      const ma9Series = chart.addSeries(LineSeries, { color: '#FBBF24', lineWidth: 1.2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false } as any);
      const ma21Series = chart.addSeries(LineSeries, { color: '#60A5FA', lineWidth: 1.2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false } as any);
      const ma20Series = chart.addSeries(LineSeries, { color: '#E2E8F0', lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false } as any);

      const toData = (arr: number[]) => arr.map((v,i)=> Number.isFinite(v) ? { time: times[i], value: v } : null).filter(Boolean) as any[];
      ma9Series.setData(toData(ma9));
      ma21Series.setData(toData(ma21));
      ma20Series.setData(toData(ma20));
    }

    // Auto-scroll menampilkan SELURUH data (fitContent), bukan menyempit ke
    // candle terakhir. Kalau di-scroll ke realtime, axis hanya memperhitungkan
    // beberapa candle terakhir sehingga harga tampak beku di nilai terkini.
    chart.timeScale().fitContent();

    // Hide TV attribution logo via DOM (fallback jika option tidak support)
    try {
      const tvLink = (containerRef.current as HTMLElement).querySelector('a[href*="tradingview"]') as HTMLElement | null;
      if (tvLink) tvLink.style.display = 'none';
    } catch {}

    chartRef.current = chart;

    return () => {
      if (chartRef.current) {
        chartRef.current.remove();
        chartRef.current = null;
      }
    };
  }, [candles, loading, errorMsg, showMA]);

  // Responsif ketika ukuran container berubah
  useEffect(() => {
    const handleResize = () => {
      if (chartRef.current && containerRef.current) {
        chartRef.current.applyOptions({
          width: containerRef.current.clientWidth,
        });
      }
    };

    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <div className="flex gap-1.5 items-center">
          {TIMEFRAMES.map((t) => (
            <button
              key={t.value}
              onClick={() => setTf(t.value)}
              className={`text-[10px] font-bold px-2.5 py-1 rounded-md transition duration-150 cursor-pointer ${
                tf === t.value
                  ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                  : 'text-slate-500 hover:text-slate-300 border border-transparent'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        {/* Trading tools toolbar - ganti attribution TV */}
        <div className="flex items-center gap-1">
          <button
            onClick={() => setShowMA(v=>!v)}
            title="Toggle MA9/21/20 overlay"
            className={`text-[10px] font-bold px-2 py-1 rounded border transition cursor-pointer ${showMA ? 'bg-amber-500/15 text-amber-400 border-amber-500/30' : 'bg-slate-900 text-slate-500 border-slate-800/50'}`}
          >
            MA
          </button>
          <span className="text-[8px] text-slate-600 ml-1 hidden sm:inline">Tools</span>
        </div>
      </div>

      <div className="relative">
        {loading && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#0C0D13]/60 z-10 rounded-lg">
            <RefreshCw className="w-5 h-5 text-slate-500 animate-spin" />
          </div>
        )}

        {errorMsg ? (
          <div className="text-center py-16 text-xs text-slate-500">
            {errorMsg}
          </div>
        ) : (
          <div
            ref={containerRef}
            className="w-full"
          />
        )}
      </div>

      
    </div>
  );
}
