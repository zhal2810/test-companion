import React, { useState, useEffect } from 'react';
import { getMarketSnapshot } from '../api/apiClient';
import { TrendingUp, TrendingDown, ArrowUpDown, RefreshCw, AlertCircle, ShoppingCart, Tag, Menu, X } from 'lucide-react';
import ItemIcon from './ItemIcon';
import { GAME_ITEMS } from '../data/gameConfig';
import { computeMarketSignal, DEFAULT_AVG_WAGE_PER_PP, calculateOrderBookImbalance, extractAverageWagePerPP, type TradeSignal } from '../utils/signalEngine';
import { getCacheStats, formatPrice } from '../utils/priceHelper';

const PriceChartModal = React.lazy(() => import('./PriceChartModal'));
import { prefetchItemDetail } from './PriceChartModal';

function formatItemName(key: string): string {
  return key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase());
}

function formatChange(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  const num = Number(value);
  if (Number.isNaN(num)) return '—';
  const sign = num >= 0 ? '+' : '';
  return `${sign}${num.toFixed(2)}%`;
}

function formatVolume(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const num = Number(value);
  if (Number.isNaN(num)) return '—';

  const rounded = Math.round(num);
  return rounded.toLocaleString('id-ID');
}

function getNumericValue(value: any): number | null {
  const num = Number(value);
  return Number.isNaN(num) ? null : num;
}

// ─── SWR cache overview pasar (modul-level: tidak hilang saat pindah nav) ───
let overviewMemCache: { ts: number; items: any[] } | null = null;
let overviewInflight: Promise<any[] | null> | null = null;
const OVERVIEW_TTL_MS = 3 * 60 * 1000;
const OVERVIEW_LS_KEY = 'warera_market_overview';

function readOverviewLS(): any[] | null {
  try {
    const raw = JSON.parse(localStorage.getItem(OVERVIEW_LS_KEY) || 'null');
    if (raw && Array.isArray(raw.items) && Date.now() - raw.ts < OVERVIEW_TTL_MS) return raw.items;
  } catch { /* miss */ }
  return null;
}

function storeOverview(items: any[]): void {
  overviewMemCache = { ts: Date.now(), items };
  try {
    localStorage.setItem(OVERVIEW_LS_KEY, JSON.stringify({ ts: Date.now(), items }));
  } catch { /* ignore */ }
}

async function fetchOverview(): Promise<any[] | null> {
  // Dedupe: StrictMode double-mount / 2 pemanggil bersamaan = 1 request.
  if (overviewInflight) return overviewInflight;
  overviewInflight = (async () => {
    try {
      const r = await fetch('/api/tracker/market-overview');
      const j = await r.json().catch(() => null);
      if (j?.success && Array.isArray(j?.data?.items)) return j.data.items;
    } catch { /* jatuh ke null */ }
    return null;
  })();
  try {
    return await overviewInflight;
  } finally {
    overviewInflight = null;
  }
}

// Bangun PriceEntry kartu list dari 1 respons market-overview (tanpa fetch per item).
// Sinyal dihitung client-side dari spark + orderbook level (tanpa order user per item).
function buildOverviewEntries(items: any[]): PriceEntry[] {
  return (Array.isArray(items) ? items : []).map((it: any) => {
    const key = String(it?.itemCode || '');
    if (!key) return null;
    const configItem = GAME_ITEMS[key] || GAME_ITEMS[key.toLowerCase()];
    const price = Number(it?.price) || 0;
    const c24 = it?.change24h === null || it?.change24h === undefined ? null : Number(it.change24h);
    const c7 = it?.change7d === null || it?.change7d === undefined ? null : Number(it.change7d);
    const changeValue = Number.isFinite(c24 as number) ? Number(c24) : 0;
    const spark = Array.isArray(it?.spark)
      ? it.spark.map(Number).filter((p: number) => Number.isFinite(p) && p > 0)
      : [];
    const bookBuy = Array.isArray(it?.bookBuy) ? it.bookBuy : [];
    const bookSell = Array.isArray(it?.bookSell) ? it.bookSell : [];
    const orders = [
      ...bookBuy.map((l: any) => ({ type: 'buy' as const, price: Number(l?.price) || 0, quantity: Number(l?.quantity) || 0 })),
      ...bookSell.map((l: any) => ({ type: 'sell' as const, price: Number(l?.price) || 0, quantity: Number(l?.quantity) || 0 })),
    ].filter((o) => o.price > 0 && o.quantity > 0);
    const book = calculateOrderBookImbalance(orders, price);
    const bidPrices = bookBuy.map((l: any) => Number(l?.price)).filter((n: number) => Number.isFinite(n) && n > 0);
    const askPrices = bookSell.map((l: any) => Number(l?.price)).filter((n: number) => Number.isFinite(n) && n > 0);
    const bestBid = bidPrices.length > 0 ? Math.max(...bidPrices) : null;
    const bestOffer = askPrices.length > 0 ? Math.min(...askPrices) : null;
    const qtyAt = (levels: any[], p: number | null): number | null => {
      if (p === null) return null;
      const lv = levels.find((l: any) => Number(l?.price) === p);
      return lv ? Number(lv.quantity) : null;
    };
    const sig = computeMarketSignal(spark.length > 0 ? spark : [price], price, book, bestBid, bestOffer);
    const tbq = qtyAt(bookBuy, bestBid);
    const tsq = qtyAt(bookSell, bestOffer);
    
    const realtimePrice = bestOffer !== null && bestBid !== null 
      ? (bestOffer + bestBid) / 2 
      : (spark.length > 0 ? spark[spark.length - 1] : price);

    // Hitung ulang change24h menggunakan harga dari database (c24)
    // agar sinkron dengan data yang ditampilkan di chart detail modal.
    const effectiveChange24h = c24 !== null && Number.isFinite(c24) ? c24 : changeValue;

    const entry = {
      item: key,
      name: configItem?.name || formatItemName(key),
      price: realtimePrice,
      changeValue: effectiveChange24h,
      change: formatChange(effectiveChange24h),
      changeByRange: { all: effectiveChange24h, '24h': effectiveChange24h, '7d': c7, '30d': null, '90d': null },
      volumeValue: Number(it?.volume24h) || 0,
      volume: Number(it?.volume24h) || 0,
      points: spark.length > 0 ? spark : undefined,
      topBuy: bestBid !== null ? `${formatPrice(bestBid)} × ${tbq !== null ? formatVolume(tbq) : '—'}` : '—',
      topSell: bestOffer !== null ? `${formatPrice(bestOffer)} × ${tsq !== null ? formatVolume(tsq) : '—'}` : '—',
      offerText: null,
      signal: sig.signal,
      signalReason: sig.reasons[0] || 'Hold position',
      marginPercent: null,
      fairValue: sig.fairValue?.fairValue ?? null,
      bestBid,
      bestOffer,
      bidVolume: book.bidVolume,
      offerVolume: book.askVolume,
      imbalanceRatio: book.imbalanceRatio,
    };
    
    // Update titik spark terakhir agar mencerminkan harga realtime, 
    // tapi tetap mempertahankan persentase change yang berasal dari data database (c24).
    if (entry.points && entry.points.length > 0) {
      entry.points = [...entry.points];
      entry.points[entry.points.length - 1] = realtimePrice;
    }
    
    return entry as PriceEntry;
  }).filter((e): e is PriceEntry => e !== null);
}

function buildOrderSummary(order: any, kind: 'buy' | 'sell'): { price: number | null; quantity: number | null } | null {
  if (!order || typeof order !== 'object') return null;

  const normalizedKind = kind.toLowerCase();
  const side = String(order.side ?? order.type ?? order.orderType ?? order.kind ?? order.direction ?? '').toLowerCase();
  const matchesKind = !side || side.includes(normalizedKind) || 
    (normalizedKind === 'buy' && (side.includes('bid') || side.includes('buy'))) || 
    (normalizedKind === 'sell' && (side.includes('ask') || side.includes('sell')));

  if (!matchesKind) return null;

  const price = getNumericValue(order.price ?? order.unitPrice ?? order.avg ?? order.value ?? order.cost ?? order.buyPrice ?? order.sellPrice);
  const quantity = getNumericValue(order.quantity ?? order.amount ?? order.qty ?? order.size ?? order.count ?? order.volume ?? order.units);

  if (price === null && quantity === null) return null;

  return {
    price,
    quantity,
  };
}

function extractTopOrder(payload: any, kind: 'buy' | 'sell'): string {
  const list: any[] = [];
  const push = (value: any) => {
    if (Array.isArray(value)) {
      list.push(...value);
    } else if (value && typeof value === 'object') {
      list.push(value);
    }
  };

  if (Array.isArray(payload)) {
    list.push(...payload);
  } else if (payload && typeof payload === 'object') {
    push(payload.orders);
    push(payload.buyOrders);
    push(payload.sellOrders);
    push(payload.bids);
    push(payload.asks);
    push(payload.data);
    push(payload.items);
    push(payload.results);
    if (payload[0] && typeof payload[0] === 'object') {
      Object.values(payload).forEach(push);
    }
  }

  const summaries = list
    .map((entry) => buildOrderSummary(entry, kind))
    .filter(Boolean) as { price: number; quantity: number }[];
    
  summaries.sort((a, b) => {
    const left = a.price ?? 0;
    const right = b.price ?? 0;
    return kind === 'buy' ? right - left : left - right;
  });

  if (!summaries.length) return '—';

  const first = summaries[0];
  const priceText = first.price === null ? '—' : formatPrice(first.price);
  const qtyText = first.quantity === null ? '—' : formatVolume(first.quantity);
  return `${priceText} × ${qtyText}`;
}

function resolveChangeValue(statsEntry: any, candidates: string[], fallback: number | null = null, range: string = 'all'): number | null {
  if (!statsEntry || typeof statsEntry !== 'object') {
    return fallback;
  }

  for (const key of candidates) {
    const raw = statsEntry[key];
    if (raw === undefined || raw === null || raw === '') continue;
    const value = Number(raw);
    if (!Number.isNaN(value)) {
      return value;
    }
  }

  // Filter out any 0, null, negative, or invalid data points representing empty trade intervals
  const rawPoints = Array.isArray(statsEntry.points) ? statsEntry.points : null;
  const points = rawPoints
    ? rawPoints.map(Number).filter((p: number) => !Number.isNaN(p) && p > 0)
    : null;

  if (points && points.length > 1) {
    const lastPoint = points[points.length - 1];
    const targetWindow = ({
      '24h': 24,
      '7d': 24 * 7,
      '30d': 24 * 30,
      '90d': 24 * 90,
      all: 0,
    } as Record<string, number>)[range] ?? 0;

    const baselineIndex = Math.max(0, points.length - 1 - targetWindow);
    const baselinePoint = points[baselineIndex];

    if (baselinePoint > 0 && lastPoint > 0) {
      return ((lastPoint - baselinePoint) / baselinePoint) * 100;
    }
  }

  return fallback;
}

interface PriceEntry {
  item: string;
  name: string;
  price: number;
  changeValue: number;
  change: string;
  changeByRange: {
    all: number;
    '24h': number | null;
    '7d': number | null;
    '30d': number | null;
    '90d': number | null;
  };
  volumeValue: number;
  volume: any;
  points?: number[];
  topBuy?: string;
  topSell?: string;
  offerText?: string | null;
  signal?: 'buy' | 'sell' | 'hold';
  signalReason?: string;
  marginPercent?: number | null;
  fairValue?: number | null;
  bestBid?: number | null;
  bestOffer?: number | null;
  bidVolume?: number;
  offerVolume?: number;
  imbalanceRatio?: number;
}

function normalizePrices(data: any, previousPrices: Record<string, number> = {}, statsMap: Record<string, any> = {}): PriceEntry[] {
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object') {
    const entries = Object.entries(data).map(([key, value]: [string, any]) => {
      const configItem = GAME_ITEMS[key] || GAME_ITEMS[key.toLowerCase()];
      const baseName = configItem?.name || formatItemName(key);
      let price: number = 0;
      let volume: any = '—';
      let changeValue: number = 0;
      let change: string = '—';
      let changeByRange = {
        all: 0,
        '24h': null as number | null,
        '7d': null as number | null,
        '30d': null as number | null,
        '90d': null as number | null,
      };

      const statsEntry = statsMap[key] || statsMap[key.toLowerCase()] || null;

      if (typeof value === 'number') {
        price = value;
      } else if (value && typeof value === 'object') {
        price = value.avg ?? value.price ?? value.value ?? 0;
        volume = value.vol ?? value.volume ?? '—';
        const rawChange = value.change ?? value.trend;
        if (rawChange !== undefined && rawChange !== null && rawChange !== '') {
          changeValue = Number(rawChange) || 0;
          change = formatChange(changeValue);
        }
      }

      if (statsEntry) {
        const statsPrice = Number(statsEntry.avg ?? statsEntry.price ?? statsEntry.value ?? price) || 0;
        const statsVolume = statsEntry.vol ?? statsEntry.volume ?? volume;
        const statsChange = statsEntry.change ?? statsEntry.trend;

        if (statsPrice > 0) {
          price = statsPrice;
        }
        if (statsVolume !== undefined && statsVolume !== null && statsVolume !== '') {
          volume = statsVolume;
        }
        if (statsChange !== undefined && statsChange !== null && statsChange !== '') {
          changeValue = Number(statsChange) || 0;
          change = formatChange(changeValue);
        }
      }

      const overallChange = Number(statsEntry?.change ?? statsEntry?.trend ?? changeValue) || 0;
      changeValue = overallChange;
      change = formatChange(changeValue);

      // Hitung perubahan dari points array (Pulse Gateway) — lebih akurat
      const rawPoints = Array.isArray(statsEntry?.points) ? statsEntry.points : null;
      const cleanPoints = rawPoints
        ? rawPoints.map(Number).filter((p: number) => !Number.isNaN(p) && p > 0)
        : null;

      // Coba ambil change24h native dari Pulse dulu (paling akurat, sama dengan candle)
      const pulseChange24h = (() => {
        const candidates = ['change24h', 'change_24h', 'change24', 'change24H', 'change1d', 'changeDay', 'change'];
        for (const k of candidates) {
          const v = statsEntry?.[k];
          if (v !== undefined && v !== null && v !== '') {
            const n = Number(v);
            if (!Number.isNaN(n)) return n;
          }
        }
        return null;
      })();

      const calcChangeFromPoints = (windowHours: number): number | null => {
        if (!cleanPoints || cleanPoints.length < 2) return null;
        const last = cleanPoints[cleanPoints.length - 1];
        // Pulse points bisa berbeda interval — pakai seluruh window yang tersedia jika < windowHours
        const baseIdx = Math.max(0, cleanPoints.length - 1 - windowHours);
        const base = cleanPoints[baseIdx];
        if (base > 0 && last > 0) return ((last - base) / base) * 100;
        return null;
      };

      changeByRange = {
        all: overallChange,
        '24h': pulseChange24h ?? calcChangeFromPoints(24) ?? null,
        '7d': calcChangeFromPoints(24 * 7) ?? resolveChangeValue(statsEntry, ['change7d', 'change7D', 'change7', 'changeWeek'], null, '7d'),
        '30d': calcChangeFromPoints(24 * 30) ?? resolveChangeValue(statsEntry, ['change30d', 'change30D', 'change30', 'change1m', 'change1M'], null, '30d'),
        '90d': calcChangeFromPoints(24 * 90) ?? resolveChangeValue(statsEntry, ['change90d', 'change90D', 'change90', 'change3m', 'change3M'], null, '90d'),
      };

      const numericPrice = Number(price) || 0;
      const previousPrice = Number(previousPrices[key]) || 0;

      if (change === '—' && previousPrice > 0 && numericPrice > 0) {
        changeValue = ((numericPrice - previousPrice) / previousPrice) * 100;
        change = formatChange(changeValue);
      } else if (change === '—' && previousPrice === 0 && numericPrice > 0) {
        changeValue = 0;
        change = '—';
      }

      return {
        item: key,
        name: configItem?.name || (typeof value === 'object' && value && value.name ? value.name : baseName),
        price: numericPrice,
        changeValue,
        change,
        changeByRange,
        volumeValue: Number(volume) || 0,
        volume,
        points: cleanPoints ?? undefined,
      };
    }).filter(Boolean);

    return entries;
  }
  return [];
}

interface MarketIntelProps {
  token: string | null;
  paused?: boolean;
}

function SignalBadge({ signal }: { signal: TradeSignal }) {
  const config = {
    buy: { label: 'BUY', className: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' },
    sell: { label: 'SELL', className: 'bg-rose-500/15 text-rose-400 border-rose-500/30' },
    hold: { label: 'HOLD', className: 'bg-slate-500/15 text-slate-400 border-slate-500/30' },
  }[signal];

  return (
    <span className={`text-[9px] font-black px-2 py-0.5 rounded-full border uppercase tracking-wider ${config.className}`}>
      {config.label}
    </span>
  );
}

export default function MarketIntel({ token, paused = false }: MarketIntelProps) {
  const [prices, setPrices] = useState<PriceEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [sortBy, setSortBy] = useState<'volume' | 'price' | 'change' | 'name'>('change');
  const [sortDirection, setSortDirection] = useState<'desc' | 'asc'>('asc');
  const [changeRange, setChangeRange] = useState<'24h' | '7d' | '30d' | '90d' | 'all'>('24h');
  const [selectedItem, setSelectedItem] = useState<PriceEntry | null>(null);
  const [averageWagePerPP, setAverageWagePerPP] = useState(DEFAULT_AVG_WAGE_PER_PP);
  const [showMarketList, setShowMarketList] = useState(false);
  const [marketSubTab, setMarketSubTab] = useState<'chart' | 'orderbook' | 'economy' | 'sim'>('chart');

  // List Market via 1 request batch (market-overview) + SWR cache modul-level.
  // Chart/orderbook/riwayat HANYA untuk item terpilih (di PriceChartModal via item-detail).
  const loadMarketData = async (force = false) => {
    // Upah (1 request ringan, non-blocking) — dipakai modal buat margin produksi.
    getMarketSnapshot()
      .then((r) => { if (r?.success) setAverageWagePerPP(extractAverageWagePerPP(r.data)); })
      .catch(() => {});
    const paint = (items: any[]) => setPrices(buildOverviewEntries(items));
    const memFresh = overviewMemCache && Date.now() - overviewMemCache.ts < OVERVIEW_TTL_MS
      ? overviewMemCache.items
      : null;
    const cached = memFresh ?? readOverviewLS();
    if (cached && cached.length > 0 && !force) {
      paint(cached);
      setLoading(false);
      // Revalidasi diam-diam di background.
      fetchOverview().then((items) => {
        if (items && items.length > 0) {
          storeOverview(items);
          paint(items);
        }
      }).catch(() => {});
      return;
    }
    setLoading(true);
    try {
      const items = await fetchOverview();
      if (items && items.length > 0) {
        storeOverview(items);
        paint(items);
      } else if (cached && cached.length > 0) {
        paint(cached);
      } else {
        setPrices([]);
      }

    } catch (e) {
      console.error('Failed to load market intelligence data', e);
      setPrices([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadMarketData();
  }, [token]);

  const priceEntries = Array.isArray(prices) ? [...prices] : [];

  const getDisplayChangeValue = (entry: PriceEntry) => {
    const value = entry?.changeByRange?.[changeRange];
    return value === null || value === undefined ? entry?.changeValue ?? 0 : Number(value);
  };

  const priceMap = React.useMemo(
    () => Object.fromEntries(priceEntries.map((e) => [e.item, Number(e.price)])),
    [priceEntries]
  );

  const sortedEntries = [...priceEntries].sort((a, b) => {
    let comparison = 0;

    switch (sortBy) {
      case 'volume':
        comparison = (b.volumeValue || 0) - (a.volumeValue || 0);
        break;
      case 'price':
        comparison = Number(b.price) - Number(a.price);
        break;
      case 'change':
        comparison = (getDisplayChangeValue(b) || 0) - (getDisplayChangeValue(a) || 0);
        break;
      case 'name':
        comparison = String(a.name).localeCompare(String(b.name));
        break;
      default:
        comparison = 0;
    }
    return sortDirection === 'desc' ? comparison : -comparison;
  });

  const getChangeBadgeClasses = (value: number) => {
    if (value > 0) return 'text-emerald-400 bg-emerald-950/25 border-emerald-500/20';
    if (value < 0) return 'text-rose-400 bg-rose-950/25 border-rose-500/20';
    return 'text-amber-400 bg-amber-950/25 border-amber-500/20';
  };

  useEffect(() => {
    if (!selectedItem) {
      if (sortedEntries.length > 0) setSelectedItem(sortedEntries[0]);
      return;
    }
    // Sinkronkan selectedItem dengan entry segar (list refresh ~3 menit),
    // supaya changeByRange yang diteruskan ke PriceChartModal selalu up-to-date
    // dan % chart header tidak beda dengan % kartu list.
    const fresh = sortedEntries.find((e) => e.item === selectedItem.item);
    if (fresh && fresh !== selectedItem) setSelectedItem(fresh);
  }, [sortedEntries]);

  // Prefetch 3 teratas (HP tanpa hover + desktop sebelum hover sempat).
  const prefetchedRef = React.useRef<string>('');
  useEffect(() => {
    if (sortedEntries.length === 0) return;
    const key = sortedEntries.slice(0, 3).map((e) => e.item).join(',');
    if (prefetchedRef.current === key) return;
    prefetchedRef.current = key;
    sortedEntries.slice(0, 3).forEach((e) => prefetchItemDetail(e.item));
  }, [sortedEntries]);

  return (
    <div className="bg-[#10121A]/80 backdrop-blur-md border border-slate-800/80 rounded-xl p-3 md:p-4 text-slate-100 shadow-xl space-y-3">
      
      {/* HEADER TITLE & CONTROLS BAR */}
      <div className="flex items-center justify-between gap-3 border-b border-slate-800/80 pb-3">
        <div>
          <div className="flex items-center gap-2 mb-0.5">
            <TrendingUp className="w-4 h-4 text-sky-400" />
            <h3 className="text-sm font-bold tracking-tight text-white uppercase">
              Item-Market
            </h3>
          </div>
        </div>
        
        <div className="flex items-center gap-2 flex-wrap">
          {/* INTERVAL + URUTAN disembunyikan dulu (default: 24 Jam, Fluktuasi Terendah) */}
          {false && (
          <>
          {/* INTERVAL TREN SELECTOR */}
          <div className="flex items-center gap-1.5 bg-[#08090C] border border-slate-800 px-2 py-1 rounded-lg">
            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Interval:</span>
            <select
              value={changeRange}
              onChange={(e) => setChangeRange(e.target.value as any)}
              className="bg-transparent text-slate-300 text-xs font-semibold cursor-pointer outline-none"
            >
              <option value="24h">24 Jam</option>
              <option value="7d">7 Hari</option>
              <option value="30d">30 Hari</option>
              <option value="90d">90 Hari</option>
              <option value="all">Semua Historis</option>
            </select>
          </div>

          {/* SORT SELECTOR */}
          <div className="flex items-center gap-1 bg-[#08090C] border border-slate-800 px-2 py-1 rounded-lg">
            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Urutan:</span>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className="bg-transparent text-slate-300 text-xs font-semibold cursor-pointer outline-none"
            >
              <option value="price">Harga Ticker</option>
              <option value="volume">Volume Bursa</option>
              <option value="change">Fluktuasi Persen</option>
              <option value="name">Nama Komoditas</option>
            </select>
            <select
              value={sortDirection}
              onChange={(e) => setSortDirection(e.target.value as any)}
              className="bg-transparent text-slate-300 text-xs font-semibold cursor-pointer outline-none"
            >
              <option value="desc">↓ Tertinggi</option>
              <option value="asc">↑ Terendah</option>
            </select>
          </div>
          </>
          )}

          {/* REFRESH BUTTON */}
          <button 
            onClick={() => loadMarketData(true)} 
            disabled={loading}
            className="flex items-center gap-1 bg-[#161924] hover:bg-slate-800 border border-slate-800 text-sky-400 text-xs px-2.5 py-1 rounded-lg transition cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            {loading ? 'MEMUAT...' : 'SINKRON'}
          </button>
        </div>
      </div>

      {/* MOBILE MARKET SUBTABS (Item Market Price Chart, Bursa Bid & Offer, Ekonomi Produksi, Simulasi Lokal) */}
      <div className="sm:hidden flex border border-slate-800 rounded-xl bg-[#08090C] overflow-x-auto scrollbar-none p-1 gap-1">
        <button
          onClick={() => setMarketSubTab('chart')}
          className={`flex-1 min-w-0 py-1.5 px-2 rounded-lg text-[10px] font-bold uppercase tracking-wider transition cursor-pointer text-center truncate ${marketSubTab === 'chart' ? 'bg-sky-500/20 text-sky-400 border border-sky-500/30' : 'text-slate-400 hover:text-slate-200'}`}
        >
          Chart
        </button>
        <button
          onClick={() => setMarketSubTab('orderbook')}
          className={`flex-1 min-w-0 py-1.5 px-2 rounded-lg text-[10px] font-bold uppercase tracking-wider transition cursor-pointer text-center truncate ${marketSubTab === 'orderbook' ? 'bg-sky-500/20 text-sky-400 border border-sky-500/30' : 'text-slate-400 hover:text-slate-200'}`}
        >
          Order
        </button>
        <button
          onClick={() => setMarketSubTab('economy')}
          className={`flex-1 min-w-0 py-1.5 px-2 rounded-lg text-[10px] font-bold uppercase tracking-wider transition cursor-pointer text-center truncate ${marketSubTab === 'economy' ? 'bg-sky-500/20 text-sky-400 border border-sky-500/30' : 'text-slate-400 hover:text-slate-200'}`}
        >
          Ekonomi
        </button>
        <button
          onClick={() => setMarketSubTab('sim')}
          className={`flex-1 min-w-0 py-1.5 px-2 rounded-lg text-[10px] font-bold uppercase tracking-wider transition cursor-pointer text-center truncate ${marketSubTab === 'sim' ? 'bg-sky-500/20 text-sky-400 border border-sky-500/30' : 'text-slate-400 hover:text-slate-200'}`}
        >
          Simulasi
        </button>
      </div>

      {/* MARKET COMMODITIES CARDS (ROW) */}
      {loading && priceEntries.length === 0 ? (
        <div className="text-center py-8 text-xs text-slate-500 flex flex-col items-center gap-2">
          <RefreshCw className="w-5 h-5 animate-spin text-sky-500" />
          <span>Mengunduh data ticker pasar global...</span>
        </div>
      ) : priceEntries.length > 0 ? (
        <div className="space-y-3">
          {/* MOBILE HAMBURGER BAR - MARKETS / CHANGE */}
          <div className="sm:hidden border border-slate-800 rounded-xl overflow-hidden bg-[#08090C] mb-2">
            <button
              onClick={() => setShowMarketList(v=>!v)}
              className="w-full flex items-center justify-between px-3 py-2.5 text-xs font-bold cursor-pointer"
            >
              <span className="flex items-center gap-2 text-slate-400 uppercase tracking-wider text-[10px]">
                MARKETS
                <span className="text-sky-400 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-sky-400 inline-block" />
                  {selectedItem ? `${selectedItem.item.toUpperCase()} ${formatPrice(selectedItem.price)}` : `${sortedEntries.length} ITEMS`}
                </span>
              </span>
              <span className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10px] font-black uppercase tracking-wider transition ${showMarketList ? 'bg-sky-500/20 text-sky-400 border-sky-500/30' : 'bg-slate-900 text-slate-400 border-slate-800'}`}>
                {showMarketList ? <X className="w-3 h-3"/> : <Menu className="w-3 h-3"/>}
                {selectedItem ? formatChange(getDisplayChangeValue(selectedItem)) : 'CHANGE'}
              </span>
            </button>
            {showMarketList && (
              <div className="border-t border-slate-800 max-h-[50vh] overflow-y-auto">
                {sortedEntries.map((entry)=>{
                  const isSelected = selectedItem?.item === entry.item;
                  const displayChangeValue = getDisplayChangeValue(entry);
                  const isPositive = displayChangeValue > 0;
                  return (
                    <button
                      key={entry.item}
                      onClick={()=>{ setSelectedItem(entry); setShowMarketList(false); }}
                      onMouseEnter={() => prefetchItemDetail(entry.item)}
                      className={`w-full flex items-center justify-between px-3 py-2 border-b border-slate-800/40 last:border-0 text-left transition ${isSelected ? 'bg-sky-950/30' : 'bg-[#0B0D14] hover:bg-[#0F121D]'}`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span className="w-5 h-5 flex items-center justify-center shrink-0"><ItemIcon itemCode={entry.item} size="sm" className="w-full h-full object-contain" /></span>
                        <span className="flex flex-col min-w-0">
                          <span className="text-[11px] font-black text-white uppercase truncate leading-none flex items-center gap-1">{entry.item} <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[8px] font-black border shrink-0 leading-none ${entry.signal==='buy'?'bg-emerald-500/15 text-emerald-400 border-emerald-500/30': entry.signal==='sell'?'bg-rose-500/15 text-rose-400 border-rose-500/30':'bg-slate-800 text-slate-500 border-slate-700'}`}>{entry.signal==='buy'?'B':entry.signal==='sell'?'S':'H'}</span></span>
                          <span className="text-[9px] text-slate-500 truncate">{entry.name}</span>
                        </span>
                      </span>
                      <span className="flex items-center gap-2 shrink-0">
                        <span className="text-[11px] font-mono font-bold text-white">{formatPrice(entry.price)}</span>
                        <span className={`text-[10px] font-mono font-bold w-8 h-4 rounded-full flex items-center justify-center ${isPositive ? 'bg-emerald-500/15 text-emerald-400' : displayChangeValue < 0 ? 'bg-rose-500/15 text-rose-400' : 'bg-slate-800 text-slate-500'}`}>{formatChange(displayChangeValue)}</span>
                        <span className="w-12 h-6 hidden xs:block opacity-60">
                          {/* sparkline mini */}
                          <svg viewBox="0 0 40 12" className="w-full h-full">
                            {(entry.points && entry.points.length > 1) && (
                              <polyline
                                fill="none"
                                stroke={isPositive ? '#34D399' : displayChangeValue < 0 ? '#FB7185' : '#64748B'}
                                strokeWidth="1.2"
                                points={entry.points.slice(-20).map((p,i,arr)=>{
                                  const min = Math.min(...arr);
                                  const max = Math.max(...arr);
                                  const range = max - min || 1;
                                  const x = (i/(arr.length-1))*40;
                                  const y = 12 - ((p - min)/range)*12;
                                  return `${x},${y}`;
                                }).join(' ')}
                              />
                            )}
                          </svg>
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* TOP ITEM CARDS RESPONSIVE GRID (NO SIDE SCROLL) - desktop only */}
          <div className="hidden sm:block">
            <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2 flex items-center justify-between">
              <span>Pilih Komoditas Pasar</span>
              <span className="text-[9.5px] text-slate-500 font-normal">Klik item untuk melihat Grafik Candle di bawah</span>
            </div>
            
            <div className="grid grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2">
              {sortedEntries.map((entry) => {
                const isSelected = selectedItem?.item === entry.item;
                const displayChangeValue = getDisplayChangeValue(entry);
                const displayChange = formatChange(displayChangeValue);
                const isPositive = displayChangeValue > 0;
                const isNegative = displayChangeValue < 0;

                return (
                  <div
                    key={entry.item}
                    onClick={() => setSelectedItem(entry)}
                    onMouseEnter={() => prefetchItemDetail(entry.item)}
                    className={`cursor-pointer rounded-xl overflow-hidden border transition-all duration-150 select-none flex flex-col justify-between ${
                      isSelected
                        ? 'ring-2 ring-sky-400 border-sky-400 bg-sky-950/30 shadow-lg shadow-sky-500/15 scale-[1.02] z-10'
                        : 'border-slate-800/90 bg-[#0B0D14] hover:border-slate-700 hover:bg-[#0F121D]'
                    }`}
                  >
                    {/* TOP HEADER: ITEM CODE & BID/ASK */}
                    <div className="bg-[#07080E] p-2 border-b border-slate-800/60">
                      <div className="text-[11px] font-black text-white truncate tracking-wider uppercase leading-tight flex items-center gap-1">
                        {entry.item}
                        <span className={`w-4 h-4 shrink-0 rounded-full flex items-center justify-center text-[8px] font-black border leading-none ${entry.signal==='buy'?'bg-emerald-500/15 text-emerald-400 border-emerald-500/30': entry.signal==='sell'?'bg-rose-500/15 text-rose-400 border-rose-500/30':'bg-slate-800 text-slate-500 border-slate-700'}`}>{entry.signal==='buy'?'B':entry.signal==='sell'?'S':'H'}</span>
                      </div>
                      <div className="flex justify-between items-center text-[8.5px] font-mono leading-none mt-1">
                        <span className="text-emerald-400/90 font-bold truncate">
                          <span className="text-[7.5px] text-slate-500">B</span> {entry.topBuy || '—'}
                        </span>
                        <span className="text-rose-400/90 font-bold truncate ml-1">
                          <span className="text-[7.5px] text-slate-500">A</span> {entry.topSell || '—'}
                        </span>
                      </div>
                      <div className="flex justify-between items-center text-[7.5px] font-mono mt-1 text-slate-600">
                        <span>FV {entry.fairValue != null ? formatPrice(entry.fairValue) : '—'}</span>
                        <span>R {entry.imbalanceRatio != null ? (Number.isFinite(entry.imbalanceRatio) ? entry.imbalanceRatio.toFixed(2) : '∞') : '—'}</span>
                      </div>
                    </div>

                    {/* BOTTOM BODY: ASSET ICON, PERCENTAGE & TRIANGLE ARROW */}
                    <div
                      className={`p-2 flex items-center justify-between transition duration-200 ${
                        isNegative
                          ? 'bg-rose-950/25 text-rose-400'
                          : isPositive
                          ? 'bg-emerald-950/25 text-emerald-400'
                          : 'bg-slate-900/40 text-slate-400'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <div className="w-6 h-6 shrink-0 flex items-center justify-center">
                          <ItemIcon itemCode={entry.item} size="sm" className="w-full h-full object-contain" />
                        </div>
                        <span className="text-[11px] font-mono font-black tracking-tight leading-none">
                          {displayChange}
                        </span>
                      </div>

                      {/* PROMINENT INDICATOR TRIANGLE */}
                      <div className="shrink-0 pl-1">
                        {isNegative ? (
                          <div className="w-0 h-0 border-l-[6px] border-l-transparent border-r-[6px] border-r-transparent border-t-[9px] border-t-rose-500" />
                        ) : isPositive ? (
                          <div className="w-0 h-0 border-l-[6px] border-l-transparent border-r-[6px] border-r-transparent border-b-[9px] border-b-emerald-400" />
                        ) : (
                          <span className="text-[10px] text-slate-500">●</span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          {/* mobile hint when list hidden */}
          <div className="sm:hidden text-[9px] text-slate-600 text-center -mt-1 mb-1">Pilih MARKETS → CHANGE untuk ganti item</div>

          {/* MAIN CENTER CANDLE CHART & DETAILS PANEL */}
          {selectedItem && (
            <div className="mt-2">
              <React.Suspense fallback={
                <div className="bg-[#0C0D13] border border-slate-800 rounded-2xl p-8 flex flex-col items-center justify-center gap-2">
                  <RefreshCw className="w-6 h-6 animate-spin text-sky-500" />
                  <span className="text-xs text-slate-400">Memuat Chart Candle...</span>
                </div>
              }>
                <PriceChartModal
                  item={selectedItem}
                  onClose={() => {}}
                  priceMap={priceMap}
                  avgWagePerPP={averageWagePerPP}
                  isInline={true}
                  paused={paused}
                  activeSubTab={marketSubTab}
                />
              </React.Suspense>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-[#12141C] border border-slate-800 rounded-xl p-8 text-center text-slate-500 text-xs flex flex-col items-center gap-2">
          <AlertCircle className="w-8 h-8 text-slate-600 mb-1" />
          <span>Gagal memuat ticker pasar. Layanan official WarEra API sedang tidak responsif atau proxy terganggu.</span>
        </div>
      )}

    </div>
  );
}