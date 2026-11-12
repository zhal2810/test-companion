import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import ItemIcon from './ItemIcon';
import { Candle, LiveTransaction, type MarketOrder } from '../api/apiClient';
import { getItemDetail } from '../api/trackerApi';
import { logger } from '../core/logger';
import { formatPrice, computeRollingChange } from '../utils/priceHelper';
import { resolveUserNames } from '../utils/batchUsers';
import ChartTab from './bursa/market-detail/ChartTab';
import OrderTab from './bursa/market-detail/OrderTab';
import TurnoverTab from './bursa/market-detail/TurnoverTab';
import SimulationTab from './bursa/market-detail/SimulationTab';

interface PriceChartModalProps {
  item: {
    item: string;
    name: string;
    price: number;
    changeValue: number;
    volume: any;
    points?: number[];
    topBuy?: string;
    topSell?: string;
    changeByRange?: {
      all: number;
      '24h': number | null;
      '7d': number | null;
      '30d': number | null;
      '90d': number | null;
    };
  };
  onClose?: () => void;
  isInline?: boolean;
  paused?: boolean;
  defaultChartView?: 'line' | 'candle';
}

type MarketTab = 'chart' | 'order' | 'turnover' | 'sim';

const TABS: { id: MarketTab; label: string }[] = [
  { id: 'chart', label: 'Chart' },
  { id: 'order', label: 'Order' },
  { id: 'turnover', label: 'Turnover' },
  { id: 'sim', label: 'Simulasi' },
];

const DETAIL_TTL_MS = 60 * 1000;
const detailCache = new Map<string, { ts: number; data: any }>();
const detailInflight = new Map<string, Promise<any | null>>();

function generateDummyCandles(basePrice: number): Candle[] {
  const p = Number(basePrice) > 0 ? Number(basePrice) : 10;
  const now = Math.floor(Date.now() / 1000);
  const hour = 3600;
  const candles: Candle[] = [];
  let cur = p * 0.92;
  for (let i = 24; i >= 0; i--) {
    const time = now - i * hour;
    const delta = (Math.random() - 0.48) * (p * 0.03);
    const open = cur;
    const close = Math.max(0.001, open + delta);
    const high = Math.max(open, close) + Math.random() * (p * 0.015);
    const low = Math.max(0.001, Math.min(open, close) - Math.random() * (p * 0.015));
    const volume = Math.floor(100 + Math.random() * 2500);
    candles.push({ time, open, high, low, close });
    cur = close;
  }
  return candles;
}

export async function fetchItemDetail(
  itemCode: string,
  tf: 'week' | 'month' = 'week',
): Promise<any | null> {
  try {
    const result = await getItemDetail<any>(itemCode, tf);
    if (!result.success) {
      logger.warn('API_REQUEST', `load item detail failed: ${itemCode}`, result.details);
      return null;
    }
    return result.data;
  } catch (error) {
    logger.error('SYS_ERROR', `failed loading item detail: ${itemCode}`, error);
    return null;
  }
}

export function prefetchItemDetail(itemCode: string, tf: 'week' | 'month' = 'week'): void {
  if (!itemCode) return;
  const key = `${itemCode}:${tf}`;
  const hit = detailCache.get(key);
  if (hit && Date.now() - hit.ts < DETAIL_TTL_MS) return;
  if (detailInflight.has(key)) return;
  const p = fetchItemDetail(itemCode, tf)
    .then((d) => {
      if (d) detailCache.set(key, { ts: Date.now(), data: d });
      detailInflight.delete(key);
      return d;
    })
    .catch(() => {
      detailInflight.delete(key);
      return null;
    });
  detailInflight.set(key, p);
}

export default function PriceChartModal({
  item,
  onClose,
  isInline = false,
  paused = false,
  defaultChartView = 'line',
}: PriceChartModalProps) {
  const [activeTab, setActiveTab] = useState<MarketTab>('chart');
  const [chartView, setChartView] = useState<'line' | 'candle'>(defaultChartView);
  const [displayTf, setDisplayTf] = useState('day');
  const [candles, setCandles] = useState<Candle[]>([]);
  const [candleSource, setCandleSource] = useState<'own' | 'pulse' | 'series' | 'dummy' | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [orderBookRaw, setOrderBookRaw] = useState<{ buy: { price: number; quantity: number }[]; sell: { price: number; quantity: number }[] } | null>(null);
  const [marketOrders, setMarketOrders] = useState<{ buyOrders: MarketOrder[]; sellOrders: MarketOrder[] }>({
    buyOrders: [],
    sellOrders: [],
  });
  const [marketOrdersLoading, setMarketOrdersLoading] = useState(false);
  const [marketOrdersError, setMarketOrdersError] = useState('');
  const [liveTrades, setLiveTrades] = useState<LiveTransaction[]>([]);

  const points = Array.isArray(item.points) ? item.points : [];
  const chartData = points.map((price, index) => ({ index, price }));

  const loadSeq = React.useRef(0);
  const busyRef = React.useRef<string | null>(null);

  const loadDetail = async (silent = false) => {
    const tf = displayTf === 'month' ? 'month' : 'week';
    const cacheKey = `${item.item}:${tf}`;
    if (busyRef.current === cacheKey) return;
    if (busyRef.current) loadSeq.current++;
    busyRef.current = cacheKey;
    const seq = ++loadSeq.current;
    const alive = () => loadSeq.current === seq;
    const paintDetail = (d: any): boolean => {
      if (!d) return false;
      const nextCandles = Array.isArray(d.candles) && d.candles.length > 0 ? d.candles : generateDummyCandles(item.price);
      if (nextCandles.length === 0) return false;
      setCandles(nextCandles);
      setCandleSource('dummy');
      const buys = Array.isArray(d.topOrders?.buyOrders) ? d.topOrders.buyOrders : [];
      const sells = Array.isArray(d.topOrders?.sellOrders) ? d.topOrders.sellOrders : [];
      setMarketOrders({ buyOrders: buys, sellOrders: sells });
      setMarketOrdersError('');
      const ob = d.orderbook;
      if (ob && Array.isArray(ob.buy) && Array.isArray(ob.sell)) {
        setOrderBookRaw(ob);
      }
      const trades = Array.isArray(d.trades) ? (d.trades as LiveTransaction[]) : [];
      setLiveTrades(trades);
      return true;
    };
    if (!silent) {
      const hit = detailCache.get(cacheKey);
      if (hit && Date.now() - hit.ts < DETAIL_TTL_MS && paintDetail(hit.data)) {
        setLoading(false);
        setMarketOrdersLoading(false);
      } else {
        setLoading(true);
        setErrorMsg('');
        setMarketOrdersLoading(true);
      }
    }
    try {
      let p = detailInflight.get(cacheKey);
      if (!p) {
        p = fetchItemDetail(item.item, tf).then((dd) => {
          if (dd) detailCache.set(cacheKey, { ts: Date.now(), data: dd });
          detailInflight.delete(cacheKey);
          return dd;
        }).catch(() => {
          detailInflight.delete(cacheKey);
          return null;
        });
        detailInflight.set(cacheKey, p);
      }
      const d = await p;
      if (!alive()) return;
      if (!d) {
        if (!silent) {
          setErrorMsg('Belum ada data buat item ini.');
          setMarketOrders({ buyOrders: [], sellOrders: [] });
        }
        return;
      }
      const nextCandles = Array.isArray(d.candles) && d.candles.length > 0 ? d.candles : generateDummyCandles(item.price);
      if (nextCandles.length === 0 && !silent) setErrorMsg('Belum ada data candle buat item ini.');
      setCandles(nextCandles);
      setCandleSource(nextCandles.length > 0 ? 'dummy' : null);
      const buys = Array.isArray(d.topOrders?.buyOrders) ? d.topOrders.buyOrders : [];
      const sells = Array.isArray(d.topOrders?.sellOrders) ? d.topOrders.sellOrders : [];
      setMarketOrders({ buyOrders: buys, sellOrders: sells });
      setMarketOrdersError('');
      const ob = d.orderbook;
      if (ob && Array.isArray(ob.buy) && Array.isArray(ob.sell)) {
        setOrderBookRaw(ob);
      }
      const trades = Array.isArray(d.trades) ? (d.trades as LiveTransaction[]) : [];
      setLiveTrades(trades);

      const isFallbackName = (o: any) => {
        const nm = String(o?.username || '');
        const id = String(o?.user || '');
        return !nm || nm === 'Unknown' || (id && nm === id.slice(0, 8));
      };
      const needIds = [...new Set(
        [...buys, ...sells]
          .filter((o) => o?.user && isFallbackName(o))
          .map((o) => String(o.user)),
      )];
      if (needIds.length > 0) {
        resolveUserNames(needIds).then((m) => {
          if (!alive()) return;
          const patchOrder = (o: any) => {
            const entry = m[String(o?.user || '')];
            if (!entry?.username || entry.username === String(o?.user || '').slice(0, 8)) return o;
            return { ...o, username: entry.username, avatarUrl: entry.avatarUrl || o?.avatarUrl };
          };
          setMarketOrders((prev) => ({
            buyOrders: prev.buyOrders.map(patchOrder),
            sellOrders: prev.sellOrders.map(patchOrder),
          }));
        }).catch(() => {});
      }
    } catch {
      if (!silent && alive()) setErrorMsg('Gagal mengambil detail item.');
    } finally {
      if (busyRef.current === cacheKey) busyRef.current = null;
      if (alive()) {
        setLoading(false);
        setMarketOrdersLoading(false);
      }
    }
  };

  useEffect(() => {
    setOrderBookRaw(null);
    if (!paused) loadDetail(false);

    const timer = setInterval(() => {
      if (paused || document.hidden || busyRef.current) return;
      loadDetail(true);
    }, 30000);

    return () => {
      loadSeq.current++;
      busyRef.current = null;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.item, displayTf, paused]);

  const sortedCandles = React.useMemo(() => {
    if (!candles || candles.length === 0) return [];
    return [...candles].sort((a, b) => Number(a.time) - Number(b.time));
  }, [candles]);

  const filteredCandles = React.useMemo(() => {
    if (sortedCandles.length === 0) return [];
    if (displayTf === 'day') {
      const lastT = Number(sortedCandles[sortedCandles.length - 1].time);
      const win = sortedCandles.filter((c) => Number(c.time) >= lastT - 24 * 3600);
      return win.length >= 2 ? win : sortedCandles.slice(-24);
    }
    return sortedCandles;
  }, [sortedCandles, displayTf]);

  const hasCandles = filteredCandles.length > 0;
  const lastCandle = hasCandles ? filteredCandles[filteredCandles.length - 1] : null;

  const liveLatestPrice = React.useMemo(() => {
    if (!liveTrades || liveTrades.length === 0) return null;
    const tx = liveTrades[0] as any;
    const p = Number(tx?.price ?? (tx?.money && tx?.quantity ? tx.money / tx.quantity : 0));
    if (!Number.isFinite(p) || p <= 0) return null;
    const t = tx?.createdAt ? new Date(tx.createdAt).getTime() : (tx?.offerAt ? new Date(tx.offerAt).getTime() : 0);
    if (t && Date.now() - t > 30 * 60 * 1000) return null;
    return p;
  }, [liveTrades]);

  const displayPrice = liveLatestPrice ?? (lastCandle ? lastCandle.close : item.price);
  const isLivePrice = liveLatestPrice !== null && Number.isFinite(liveLatestPrice) && liveLatestPrice !== lastCandle?.close;

  const displayChange = React.useMemo(() => {
    if (lastCandle && sortedCandles.length > 1) {
      const rolling = computeRollingChange(sortedCandles, 24 * 3600);
      if (rolling !== null) return rolling;
    }
    const change24h = item.changeByRange?.['24h'];
    if (change24h !== null && change24h !== undefined && Number.isFinite(Number(change24h))) {
      return Number(change24h);
    }
    return 0;
  }, [item.changeByRange, lastCandle, sortedCandles]);

  const displayHigh = hasCandles
    ? Math.max(...filteredCandles.map((c) => c.high))
    : (points.length ? Math.max(...points) : item.price);

  const displayLow = hasCandles
    ? Math.min(...filteredCandles.map((c) => c.low))
    : (points.length ? Math.min(...points) : item.price);

  const displayVolume = React.useMemo(() => {
    if (hasCandles) {
      const v = filteredCandles.reduce((s, c) => s + (Number((c as any).volume) || 0), 0);
      if (v > 0) return v;
    }
    const iv = Number((item as any).volume);
    return Number.isFinite(iv) && iv > 0 ? iv : null;
  }, [filteredCandles, hasCandles, (item as any).volume]);

  const isUp = displayChange >= 0;
  const usingFallback = !hasCandles && !loading;

  const bestBid = React.useMemo(() => {
    const prices = orderBookRaw?.buy?.map((o) => Number(o.price)).filter((p) => Number.isFinite(p) && p > 0) || [];
    return prices.length ? Math.max(...prices) : null;
  }, [orderBookRaw]);

  const bestOffer = React.useMemo(() => {
    const prices = orderBookRaw?.sell?.map((o) => Number(o.price)).filter((p) => Number.isFinite(p) && p > 0) || [];
    return prices.length ? Math.min(...prices) : null;
  }, [orderBookRaw]);

  const spread = React.useMemo(() => {
    if (bestBid === null || bestOffer === null) return null;
    const abs = bestOffer - bestBid;
    const mid = (bestOffer + bestBid) / 2;
    const pct = mid > 0 ? (abs / mid) * 100 : 0;
    return { abs, pct };
  }, [bestBid, bestOffer]);

  const tfLabel = React.useMemo(() => {
    if (usingFallback) return 'All-time, data candle kosong';
    return '24 Jam';
  }, [usingFallback]);

  const areaData = React.useMemo(() => {
    if (filteredCandles.length > 1) {
      return filteredCandles.map((c) => ({
        time: Number(c.time) * 1000,
        price: Number(c.close),
      })).filter((d) => Number.isFinite(d.price) && d.price > 0);
    }
    return chartData.filter((d) => Number.isFinite(Number(d.price)) && Number(d.price) > 0)
      .map((d, i) => ({ time: i, price: Number(d.price) }));
  }, [filteredCandles, chartData]);

  const areaHasTime = filteredCandles.length > 1;

  const content = (
    <div className={`bg-[#0C0D13] border border-slate-800/50 rounded-2xl w-full shadow-2xl overflow-hidden ${isInline ? 'w-full' : 'max-w-7xl'}`}>

      <div className="flex items-center justify-between p-3 sm:p-4 border-b border-slate-800/25 bg-[#10121A]">
        <div className="flex items-center gap-1.5">
          <div className="w-9 h-9 bg-slate-900/80 border border-slate-800/50 rounded-lg flex items-left justify-center shrink-0">
            <ItemIcon itemCode={item.item} size="md" />
          </div>
          <div>
            <div className="text-sm font-bold text-white flex items-center gap-1.5">
              {item.name}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="text-right">
            <div className="text-sm font-mono font-black text-white flex items-center justify-end gap-1.5">
              {formatPrice(displayPrice)}
              {isLivePrice && <span className="text-[8px] bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 px-1 py-0.5 rounded font-black animate-pulse">LIVE</span>}
            </div>
            <div className={`text-[10px] font-mono font-bold flex items-center justify-end gap-0.5 ${isUp ? 'text-emerald-400' : 'text-rose-400'}`}>
              {isUp ? '▲' : '▼'} {isUp ? '+' : ''}{displayChange.toFixed(2)}%
            </div>
          </div>

          {!isInline && onClose && (
            <button
              onClick={onClose}
              className="text-slate-500 hover:text-white transition duration-150 cursor-pointer p-1"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      <div className="flex border-b border-slate-800/25 bg-[#0E1017] overflow-x-auto">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`px-4 py-2 text-[11px] font-bold uppercase tracking-wider whitespace-nowrap border-b-2 transition cursor-pointer ${
              activeTab === tab.id
                ? 'text-sky-400 border-sky-400 bg-sky-500/5'
                : 'text-slate-500 border-transparent hover:text-slate-300'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'chart' && (
        <ChartTab
          item={item}
          filteredCandles={filteredCandles}
          areaData={areaData}
          areaHasTime={areaHasTime}
          loading={loading}
          errorMsg={errorMsg}
          chartView={chartView}
          setChartView={setChartView}
          displayTf={displayTf}
          setDisplayTf={setDisplayTf}
          candleSource={candleSource}
          buyLevels={orderBookRaw?.buy ?? []}
          sellLevels={orderBookRaw?.sell ?? []}
          displayPrice={displayPrice}
          displayChange={displayChange}
          displayHigh={displayHigh}
          displayLow={displayLow}
          displayVolume={displayVolume}
          tfLabel={tfLabel}
          spread={spread}
          hasCandles={hasCandles}
        />
      )}

      {activeTab === 'order' && (
        <OrderTab
          marketOrders={marketOrders}
          loading={marketOrdersLoading}
          error={marketOrdersError}
        />
      )}

      {activeTab === 'turnover' && (
        <TurnoverTab itemCode={item.item} itemName={item.name} />
      )}

      {activeTab === 'sim' && (
        <SimulationTab itemCode={item.item} bestBid={bestBid} bestOffer={bestOffer} />
      )}
    </div>
  );

  if (isInline) {
    return <div className="w-full">{content}</div>;
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-4xl">
        {content}
      </div>
    </div>
  );
}
