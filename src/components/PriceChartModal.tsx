import React, { useEffect, useState } from 'react';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { X, TrendingUp, TrendingDown, RefreshCw } from 'lucide-react';
import ItemIcon from './ItemIcon';
import CandleChart from './CandleChart';
import { GAME_ITEMS } from '../data/gameConfig';
import { Candle, LiveTransaction, fetchWarera, type MarketOrder } from '../api/apiClient';
import OrderBook from './OrderBook';
import CurrencyIcon from './CurrencyIcon';
import { DEFAULT_USERNAME, DEFAULT_USER_ID } from '../config/appDefaults';
import { calculateProductionMargin, calculateOrderBookImbalance, computeMarketSignal, DEFAULT_AVG_WAGE_PER_PP, computeTechnicalSignal } from '../utils/signalEngine';
import { getConsistentPrice, formatPrice, computeRollingChange } from '../utils/priceHelper';
import { getCountryMap, isoForCountry, flagImgUrl, type CountryInfo } from '../utils/countryFlag';
import { resolveUserNames } from '../utils/batchUsers';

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
  priceMap?: Record<string, number>;
  avgWagePerPP?: number;
  isInline?: boolean;
  paused?: boolean;
}

function formatVolume(value: any): string {
  const num = Number(value);
  if (Number.isNaN(num)) return '—';
  return Math.round(num).toLocaleString('id-ID');
}

// ─── Cache detail per item+tf (modul-level, semua instance + prefetch) ───
// SWR: tampil instan dari cache, revalidasi di background. TTL 60 dtk.
const DETAIL_TTL_MS = 60 * 1000;
const detailCache = new Map<string, { ts: number; data: any }>();
const detailInflight = new Map<string, Promise<any | null>>();

export async function fetchItemDetail(
  itemCode: string,
  tf: 'week' | 'month' = 'week',
): Promise<any | null> {
  try {
    const r = await fetch(`/api/tracker/item-detail?itemCode=${encodeURIComponent(itemCode)}&tf=${tf}`);
    const j: any = await r.json().catch(() => null);
    return j?.success ? j.data : null;
  } catch {
    return null;
  }
}

// Prefetch: hover (desktop) / 3 teratas (HP, tanpa hover). Idempoten.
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

export default function PriceChartModal({ item, onClose, priceMap = {}, avgWagePerPP, isInline = false, paused = false, activeSubTab = 'chart' }: PriceChartModalProps & { activeSubTab?: string }) {
  // Mobile: hanya sub-tab aktif yang tampil. Desktop (sm+): semua tampil.
  const show = (tab: string) => `${activeSubTab === tab ? 'block' : 'hidden'} sm:block`;
  // Line default, candle balik tersedia via toggle.
  const [chartView, setChartView] = React.useState<'line' | 'candle'>('line');
  const [displayTf, setDisplayTf] = useState('day'); // 'day' 24H default (sama kayak Interval Bursa), 'week' 7D, 'month' 30D
  const [candles, setCandles] = useState<Candle[]>([]);
  const [candleSource, setCandleSource] = useState<'own' | 'pulse' | 'series' | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [orderBookRaw, setOrderBookRaw] = useState<{ buy: { price: number; quantity: number }[]; sell: { price: number; quantity: number }[] } | null>(null);
  const [orderBookError, setOrderBookError] = useState('');
  const [marketOrders, setMarketOrders] = useState<{ buyOrders: MarketOrder[]; sellOrders: MarketOrder[] }>({
    buyOrders: [],
    sellOrders: [],
  });
  const [marketOrdersLoading, setMarketOrdersLoading] = useState(false);
  const [marketOrdersError, setMarketOrdersError] = useState('');
  const [liveTrades, setLiveTrades] = useState<LiveTransaction[]>([]);
  const [liveTradesLoading, setLiveTradesLoading] = useState(false);
  const [liveMineOnly, setLiveMineOnly] = useState(false);
  const [liveUserQuery, setLiveUserQuery] = useState('');
  const [isFilteredByItem, setIsFilteredByItem] = useState(false);
  const [priceSource, setPriceSource] = useState<'candle' | 'cache' | 'api' | 'fallback' | 'live' | 'snapshot'>('fallback');
  const [manualWagePerPP, setManualWagePerPP] = useState<string>(() => {
    const saved = localStorage.getItem('warera_wage_per_pp');
    return saved !== null ? saved : '';
  });
  const [manualBonusPP, setManualBonusPP] = useState<string>(() => {
    const saved = localStorage.getItem('warera_bonus_pp');
    return saved !== null ? saved : '';
  });
  // Peta negara + nama MU + expand rincian depth (atribusi per sisi).
  const [countryInfo, setCountryInfo] = useState<Record<string, CountryInfo>>({});
  const [depthMuNames, setDepthMuNames] = useState<Record<string, string>>({});
  const [depthExpand, setDepthExpand] = useState<Record<string, boolean>>({});
  // Cari posisi antrian order (username / potongan id). Kosong = tampilkan ordermu sendiri.
  const [depthQuery, setDepthQuery] = useState('');
  useEffect(() => {
    getCountryMap().then(setCountryInfo).catch(() => {});
  }, []);
  useEffect(() => {
    const ids = [...new Set(
      [...marketOrders.buyOrders, ...marketOrders.sellOrders]
        .map((o) => String((o as any)?.mu || ''))
        .filter(Boolean),
    )];
    if (ids.length === 0) return;
    let aliases: Record<string, string> = {};
    try {
      const raw = JSON.parse(localStorage.getItem('warera_mu_alias') || '{}');
      if (raw && typeof raw === 'object') aliases = raw;
    } catch { /* ignore */ }
    const known: Record<string, string> = {};
    const missing = ids.filter((id) => {
      if (typeof aliases[id] === 'string' && aliases[id]) {
        known[id] = aliases[id];
        return false;
      }
      return true;
    });
    if (Object.keys(known).length > 0) setDepthMuNames((p) => ({ ...p, ...known }));
    if (missing.length === 0) return;
    let cancelled = false;
    (async () => {
      const got: Record<string, string> = {};
      await Promise.all(missing.map(async (id) => {
        try {
          const r = await fetch(`/api/players/mu.getById?muId=${encodeURIComponent(id)}`);
          const j = await r.json().catch(() => null);
          const nm = j?.result?.data?.name || j?.result?.data?.title;
          if (nm) got[id] = String(nm);
        } catch { /* fallback id */ }
      }));
      if (cancelled || Object.keys(got).length === 0) return;
      setDepthMuNames((p) => ({ ...p, ...got }));
      try {
        localStorage.setItem('warera_mu_alias', JSON.stringify({ ...aliases, ...got }));
      } catch { /* ignore */ }
    })();
    return () => { cancelled = true; };
  }, [marketOrders]);

  const points = Array.isArray(item.points) ? item.points : [];
  const chartData = points.map((price, index) => ({ index, price }));

  // Range server: 'week' (7D · 1H) dan 'month' (30D · 1H) — semua candle 1 jam.
  // 24H pakai week lalu slice rolling 24 jam di filteredCandles.

  // Detail item via 1 request batch (item-detail): candles + topOrders +
  // orderbook + trades. 1 poll menggantikan 4 interval lama.
  const loadSeq = React.useRef(0);
  // Key (item+tf) yang sedang di-fetch. Sama -> lewati (anti double-fetch).
  // Beda -> supersede: klik cepat pindah item tidak macet menunggu.
  const busyRef = React.useRef<string | null>(null);
  // Cache per item+tf (modul-level, berbagi semua instance modal).
  // SWR: tampil instan dari cache, revalidasi di background.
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
      const candles = Array.isArray(d.candles) ? d.candles : [];
      if (candles.length === 0) return false;
      setCandles(candles);
      setCandleSource('own');
      const buys = Array.isArray(d.topOrders?.buyOrders) ? d.topOrders.buyOrders : [];
      const sells = Array.isArray(d.topOrders?.sellOrders) ? d.topOrders.sellOrders : [];
      setMarketOrders({ buyOrders: buys, sellOrders: sells });
      setMarketOrdersError('');
      const ob = d.orderbook;
      if (ob && Array.isArray(ob.buy) && Array.isArray(ob.sell)) {
        setOrderBookRaw(ob);
        setOrderBookError('');
      }
      const trades = Array.isArray(d.trades) ? (d.trades as LiveTransaction[]) : [];
      setLiveTrades(trades);
      setIsFilteredByItem(trades.length > 0);
      return true;
    };
    if (!silent) {
      // SWR + keepPreviousData: cache dulu (tanpa skeleton bila kena),
      // data lama tetap tampil bila belum ada cache.
      const hit = detailCache.get(cacheKey);
      if (hit && Date.now() - hit.ts < DETAIL_TTL_MS && paintDetail(hit.data)) {
        setLoading(false);
        setMarketOrdersLoading(false);
        setLiveTradesLoading(false);
      } else {
        setLoading(true);
        setErrorMsg('');
        setMarketOrdersLoading(true);
      }
    }
    try {
      // Dedupe inflight antar instance/poll; simpan ke cache bila sukses.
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
      const candles = Array.isArray(d.candles) ? d.candles : [];
      if (candles.length === 0 && !silent) setErrorMsg('Belum ada data candle buat item ini.');
      setCandles(candles);
      setCandleSource(candles.length > 0 ? 'own' : null);
      const buys = Array.isArray(d.topOrders?.buyOrders) ? d.topOrders.buyOrders : [];
      const sells = Array.isArray(d.topOrders?.sellOrders) ? d.topOrders.sellOrders : [];
      setMarketOrders({ buyOrders: buys, sellOrders: sells });
      setMarketOrdersError('');
      const ob = d.orderbook;
      if (ob && Array.isArray(ob.buy) && Array.isArray(ob.sell)) {
        setOrderBookRaw(ob);
        setOrderBookError('');
      } else if (!silent) {
        setOrderBookError('Order book tidak tersedia');
      }
      const trades = Array.isArray(d.trades) ? (d.trades as LiveTransaction[]) : [];
      setLiveTrades(trades);
      setIsFilteredByItem(trades.length > 0);
      // Lengkapi username yang masih ID via browser (IP rumah lolos blokir
      // CF; hasil cache LS 7 hari). Terutama order di luar 15 teratas + feed live.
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
      const needTradeIds = [...new Set(
        trades.flatMap((t: any) => {
          const out: string[] = [];
          const b = String(t?.buyerId || '');
          const s = String(t?.sellerId || '');
          const bn = String(t?.username || '');
          const sn = String(t?.usernameSeller || '');
          if (b && (!bn || bn === 'Unknown' || bn === b.slice(0, 8))) out.push(b);
          if (s && (!sn || sn === b.slice(0, 8) || sn === s.slice(0, 8))) out.push(s);
          return out;
        }),
      )];
      const allNeed = [...new Set([...needIds, ...needTradeIds])];
      if (allNeed.length > 0) {
        resolveUserNames(allNeed).then((m) => {
          if (!alive()) return;
          const realName = (id: string): string | null => {
            const e = m[id];
            if (!e || !e.username || e.username === id.slice(0, 8)) return null;
            return e.username;
          };
          const patchOrder = (o: any) => {
            const nm = realName(String(o?.user || ''));
            if (!nm) return o;
            const e = m[String(o?.user || '')];
            return { ...o, username: nm, avatarUrl: e.avatarUrl || o?.avatarUrl };
          };
          setMarketOrders((prev) => {
            const nb = prev.buyOrders.map(patchOrder);
            const ns = prev.sellOrders.map(patchOrder);
            return { buyOrders: nb, sellOrders: ns };
          });
          setLiveTrades((prev) => {
            let changed = false;
            const next = (prev as LiveTransaction[]).map((t: any) => {
              const b = String(t?.buyerId || '');
              const s = String(t?.sellerId || '');
              const bn = realName(b);
              const sn = realName(s);
              if (!bn && !sn) return t;
              changed = true;
              const be = b ? m[b] : null;
              const se = s ? m[s] : null;
              return {
                ...t,
                username: bn || t?.username,
                avatarUrl: (be && be.avatarUrl) || t?.avatarUrl,
                usernameSeller: sn || t?.usernameSeller,
                avatarUrlSeller: (se && se.avatarUrl) || t?.avatarUrlSeller,
              };
            });
            return changed ? (next as LiveTransaction[]) : prev;
          });
        }).catch(() => {});
      }
    } catch {
      if (!silent && alive()) setErrorMsg('Gagal mengambil detail item.');
    } finally {
      if (busyRef.current === cacheKey) busyRef.current = null;
      if (alive()) {
        setLoading(false);
        setMarketOrdersLoading(false);
        setLiveTradesLoading(false);
      }
    }
  };

  useEffect(() => {
    setOrderBookError('');
    setOrderBookRaw(null);
    if (!paused) loadDetail(false);

    // Poll 30 dtk untuk semuanya; lewati bila request sebelumnya masih jalan
    // (endpoint lambat), tab disembunyikan, atau tab app lain yang dibuka.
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

  // Refresh manual tombol riwayat — muat ulang seluruh detail (1 request).
  const loadLiveTrades = () => {
    setLiveTradesLoading(true);
    loadDetail(true).finally(() => setLiveTradesLoading(false));
  };

  // Identitas sendiri (buat filter "Saya") — dari koneksi tersimpan.
  const selfIdentity = React.useMemo(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('warera_config') || '{}');
      const username = String(saved.username || DEFAULT_USERNAME || '').toLowerCase();
      const userId = String(saved.userId || saved.user?._id || DEFAULT_USER_ID || '');
      return { username, userId };
    } catch {
      return { username: String(DEFAULT_USERNAME || '').toLowerCase(), userId: String(DEFAULT_USER_ID || '') };
    }
  }, []);

  const isOwnTrade = (offer: any) => {
    const names = [offer.username, offer.usernameSeller].map((s) => String(s || '').toLowerCase());
    const ids = [offer.user, offer.userId, offer.buyerId, offer.sellerId].map((s) => String(s || ''));
    if (selfIdentity.username && names.includes(selfIdentity.username)) return true;
    if (selfIdentity.userId && ids.includes(selfIdentity.userId)) return true;
    return false;
  };

  // Filter feed: milik saya (pembeli/penjual = akun sendiri) + cari username.
  const visibleTrades = React.useMemo(() => {
    const q = liveUserQuery.trim().toLowerCase();
    return liveTrades.filter((offer: any) => {
      if (liveMineOnly && !isOwnTrade(offer)) return false;
      if (q) {
        const hay = `${offer.username || ''} ${offer.usernameSeller || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveTrades, liveMineOnly, liveUserQuery]);

  // Sort candles chronologically to guarantee correct first/last selection
  const sortedCandles = React.useMemo(() => {
    if (!candles || candles.length === 0) return [];
    return [...candles].sort((a, b) => Number(a.time) - Number(b.time));
  }, [candles]);

  // Saring candle sesuai timeframe visual — POTONG BERDASAR WAKTU (rolling),
  // bukan jumlah candle. Bucket sepi itu bolong-bolong.
  const filteredCandles = React.useMemo(() => {
    if (sortedCandles.length === 0) return [];
    if (displayTf === 'day') {
      const lastT = Number(sortedCandles[sortedCandles.length - 1].time);
      const win = sortedCandles.filter((c) => Number(c.time) >= lastT - 24 * 3600);
      // Item super sepi (<2 bucket dalam 24 jam): fallback 24 candle terakhir
      return win.length >= 2 ? win : sortedCandles.slice(-24);
    }
    // 'week' (7D · 1H) dan 'month' (30D · 1H) menampilkan semua candle yang ditarik
    return sortedCandles;
  }, [sortedCandles, displayTf]);

  const hasCandles = filteredCandles.length > 0;
  const lastCandle = hasCandles ? filteredCandles[filteredCandles.length - 1] : null;
  const firstCandle = hasCandles ? filteredCandles[0] : null;

  // Live price realtime dari transaksi terakhir
  const liveLatestPrice = React.useMemo(() => {
    if (!liveTrades || liveTrades.length === 0) return null;
    const tx = liveTrades[0] as any;
    const p = Number(tx?.price ?? (tx?.money && tx?.quantity ? tx.money/tx.quantity : 0));
    if (!Number.isFinite(p) || p <= 0) return null;
    const t = tx?.createdAt ? new Date(tx.createdAt).getTime() : (tx?.offerAt ? new Date(tx.offerAt).getTime() : 0);
    // pakai kalau transaksi < 30 menit
    if (t && Date.now() - t > 30*60*1000) return null;
    return p;
  }, [liveTrades]);

  const displayPrice = liveLatestPrice ?? (lastCandle ? lastCandle.close : item.price);
  const isLivePrice = liveLatestPrice !== null && Number.isFinite(liveLatestPrice) && liveLatestPrice !== lastCandle?.close;

  // Get consistent price from cache/candle (for price source indicator)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const fallback = lastCandle ? lastCandle.close : item.price;
      const result = await getConsistentPrice(item.item, fallback);
      if (!cancelled) setPriceSource(result.source as any);
    })();
    return () => {
      cancelled = true;
    };
  }, [item.item, lastCandle, liveLatestPrice]);
  
  // % perubahan 24 jam — dihitung dari candle sendiri.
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
    ? Math.max(...filteredCandles.map(c => c.high)) 
    : (points.length ? Math.max(...points) : item.price);

  const displayLow = hasCandles 
    ? Math.min(...filteredCandles.map(c => c.low)) 
    : (points.length ? Math.min(...points) : item.price);

  // Volume dari candle sendiri (jumlah money per bucket, window sama kayak High/Low).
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

  // Upah/PP efektif: manual (0 = tanpa pekerja) jika diisi, else fallback ke snapshot/auto
  const effectiveWagePerPP = React.useMemo(() => {
    if (manualWagePerPP.trim() === '') return avgWagePerPP ?? DEFAULT_AVG_WAGE_PER_PP;
    const num = Number(manualWagePerPP);
    return Number.isFinite(num) && num >= 0 ? num : (avgWagePerPP ?? DEFAULT_AVG_WAGE_PER_PP);
  }, [manualWagePerPP, avgWagePerPP]);

  // Bonus PP manual % — otomatis dari tab Bonus (region tertinggi item ini) bila kosong.
  const [autoBonusPP, setAutoBonusPP] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    setAutoBonusPP(null);
    fetchWarera('company.getRecommendedRegionIdsByItemCode', { itemCode: item.item }, null)
      .then((res) => {
        if (cancelled) return;
        const list = Array.isArray(res?.data) ? res.data : [];
        let max = 0;
        for (const r of list) {
          const b = Number(r?.bonus) || 0;
          if (b > max) max = b;
        }
        if (max > 0) setAutoBonusPP(max);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [item.item]);
  const effectiveBonusPP = React.useMemo(() => {
    if (manualBonusPP.trim() === '') return autoBonusPP ?? 0;
    const n = Number(manualBonusPP);
    return Number.isFinite(n) && n >= 0 ? n : (autoBonusPP ?? 0);
  }, [manualBonusPP, autoBonusPP]);

  const marginResult = React.useMemo(
    () => calculateProductionMargin(item.item, priceMap, effectiveWagePerPP, effectiveBonusPP),
    [item.item, priceMap, effectiveWagePerPP, effectiveBonusPP]
  );

  const orderBookImbalance = React.useMemo(() => {
    if (!orderBookRaw) return null;
    const referencePrice = displayPrice || item.price;
    if (!referencePrice || referencePrice <= 0) return null;

    const orders = [
      ...orderBookRaw.buy.map((o) => ({ type: 'buy' as const, price: o.price, quantity: o.quantity })),
      ...orderBookRaw.sell.map((o) => ({ type: 'sell' as const, price: o.price, quantity: o.quantity })),
    ];
    return calculateOrderBookImbalance(orders, referencePrice);
  }, [orderBookRaw, displayPrice, item.price]);

  // Item raw (bahan mentah): analisis lebih fokus supply & demand
  const isRaw = (GAME_ITEMS[item.item] || GAME_ITEMS[item.item.toLowerCase()])?.type === 'raw';

  // Persentase volume beli terhadap total volume
  const bidSharePercent = React.useMemo(() => {
    if (!orderBookImbalance) return null;
    const total = orderBookImbalance.bidVolume + orderBookImbalance.askVolume;
    if (total <= 0) return 50;
    return (orderBookImbalance.bidVolume / total) * 100;
  }, [orderBookImbalance]);

  const bestBid = React.useMemo(() => {
    const prices = orderBookRaw?.buy?.map((o) => Number(o.price)).filter((p) => Number.isFinite(p) && p > 0) || [];
    return prices.length ? Math.max(...prices) : null;
  }, [orderBookRaw]);

  const bestOffer = React.useMemo(() => {
    const prices = orderBookRaw?.sell?.map((o) => Number(o.price)).filter((p) => Number.isFinite(p) && p > 0) || [];
    return prices.length ? Math.min(...prices) : null;
  }, [orderBookRaw]);

  // Spread = selisih ask terendah dan bid tertinggi (persen terhadap harga tengah)
  const spread = React.useMemo(() => {
    if (bestBid === null || bestOffer === null) return null;
    const abs = bestOffer - bestBid;
    const mid = (bestOffer + bestBid) / 2;
    const pct = mid > 0 ? (abs / mid) * 100 : 0;
    return { abs, pct };
  }, [bestBid, bestOffer]);

  // Simulator Lokal Buy/Sell tanpa fee - setelah bestBid/bestOffer biar tidak TDZ
  const [simBuyPrice, setSimBuyPrice] = useState<string>('');
  const [simBuyQty, setSimBuyQty] = useState<string>('100');
  const [simSellPrice, setSimSellPrice] = useState<string>('');
  const [simSellQty, setSimSellQty] = useState<string>('100');
  useEffect(()=>{
    if(!simBuyPrice && bestOffer) setSimBuyPrice(String(bestOffer));
    if(!simSellPrice && bestBid) setSimSellPrice(String(bestBid));
  }, [bestOffer, bestBid]);
  // Reset simulasi saat ganti item
  useEffect(()=>{ setSimBuyPrice(''); setSimSellPrice(''); }, [item.item]);

  const signalResult = React.useMemo(
    () => computeMarketSignal(
      sortedCandles.map((c) => Number(c.close)).filter((p) => Number.isFinite(p) && p > 0),
      Number(displayPrice),
      orderBookImbalance,
      bestBid,
      bestOffer
    ),
    [sortedCandles, displayPrice, orderBookImbalance, bestBid, bestOffer]
  );

  const signalStyle = {
    buy: { label: 'BUY', className: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' },
    sell: { label: 'SELL', className: 'bg-rose-500/15 text-rose-400 border-rose-500/30' },
    hold: { label: 'HOLD', className: 'bg-slate-500/15 text-slate-400 border-slate-500/30' },
  }[signalResult.signal];

  const productionStatus = marginResult
    ? {
        label: marginResult.marginPercent >= 0 ? 'PRODUKSI MENGUNTUNGKAN' : 'PRODUKSI TIDAK MENGUNTUNGKAN',
        className: marginResult.marginPercent >= 0
          ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
          : 'bg-rose-500/15 text-rose-400 border-rose-500/30'
      }
    : {
        label: 'SKIP tidak ada Produksi',
        className: 'bg-slate-500/15 text-slate-400 border-slate-500/30'
      };

  // Sinyal teknikal ikut timeframe chart (24H/7D/30D)
  const technicalSignalResult = React.useMemo(
    () => computeTechnicalSignal(filteredCandles),
    [filteredCandles]
  );

  // Periode data yang benar-benar dipakai untuk indikator teknikal (MA/RSI)
  const techDataPeriod = React.useMemo(() => {
    if (filteredCandles.length === 0) return 'Tanpa Data';
    const times = filteredCandles.map((c) => Number(c.time));
    const spanHours = (Math.max(...times) - Math.min(...times)) / 3600;
    if (spanHours < 24) return `${Math.max(1, Math.round(spanHours))} Jam`;
    if (spanHours < 720) return `${Math.round(spanHours / 24)} Hari`;
    return `${Math.round(spanHours / 720)} Bulan`;
  }, [filteredCandles]);

  const techSignalStyle = {
    buy: { label: 'BUY', className: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' },
    sell: { label: 'SELL', className: 'bg-rose-500/15 text-rose-400 border-rose-500/30' },
    hold: { label: 'HOLD', className: 'bg-slate-500/15 text-slate-400 border-slate-500/30' },
  }[technicalSignalResult.signal];

  const tfLabel = React.useMemo(() => {
    if (usingFallback) return 'All-time, data candle kosong';
    return '24 Jam';
  }, [usingFallback]);

  // Data line/area: pakai close candle bila ada, fallback ke points.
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
    <div className={`bg-[#0C0D13] border border-slate-800 rounded-2xl w-full shadow-2xl overflow-hidden ${isInline ? '' : 'max-w-4xl max-h-[92vh] overflow-y-auto'}`}>
      {/* HEADER (selalu tampil di semua sub-tab) */}
      <div className="flex items-center justify-between p-3 sm:p-4 border-b border-slate-800 bg-[#10121A]">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 bg-slate-900/80 border border-slate-800 rounded-lg flex items-center justify-center shrink-0">
            <ItemIcon itemCode={item.item} size="md" />
          </div>
          <div>
            <div className="text-sm font-bold text-white flex items-center gap-1.5">
              {item.name}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {/* PRICE & CHANGE BADGE IN HEADER - realtime indicator */}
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

      {/* 1. PRICE CHART (LINE/AREA + CANDLE) — sub-tab: chart */}
      <div className={`p-3 sm:p-4 border-b border-slate-800/80 bg-[#090A0F] ${show('chart')}`}>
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
            buyLevels={orderBookRaw?.buy ?? []}
            sellLevels={orderBookRaw?.sell ?? []}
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

      {/* 2. KONTEN DI BAWAH CHART — flex-col gap supaya elemen hidden tidak meninggalkan jarak */}
      <div className="p-3 sm:p-4 flex flex-col gap-4">

        {/* ── SUB-TAB: CHART → Keterangan, Ringkasan, Top Bid/Ask ── */}
        <div className={`space-y-4 ${show('chart')}`}>
          <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5 border-b border-slate-800/60 pb-1.5">
            <span>Keterangan & Ringkasan Pasar</span>
          </div>

          {/* PRICE SUMMARY GRID */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-3 bg-slate-900/30 border border-slate-800/60 rounded-xl">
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

          {/* TOP BID · SPREAD · TOP ASK */}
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

        {/* ── SUB-TAB: BID & OFFER → Depth + OrderBook ── */}
        <div className={`space-y-4 ${show('orderbook')}`}>
          {/* DEPTH mirrored: kumulatif + bar, bid kiri / ask kanan */}
          {(() => {
            const agg = (orders: { price: number; quantity: number }[], desc: boolean) => {
              const m = new Map<number, { qty: number; n: number }>();
              for (const o of orders) {
                const p = Number((o as any)?.price);
                const q = Number((o as any)?.quantity) || 0;
                if (!Number.isFinite(p) || p <= 0) continue;
                const e = m.get(p) || { qty: 0, n: 0 };
                e.qty += q; e.n += 1; m.set(p, e);
              }
              const rows = [...m.entries()].map(([price, e]) => ({ price, ...e }));
              rows.sort((a, b) => (desc ? b.price - a.price : a.price - b.price));
              let cum = 0;
              return rows.map((r) => ({ ...r, depth: (cum += r.qty) }));
            };
            const buyDepth = agg(marketOrders.buyOrders, true);
            const sellDepth = agg(marketOrders.sellOrders, false);
            if (buyDepth.length === 0 && sellDepth.length === 0) return null;
            // Peringkat harga + pencocokan order milik sendiri / query.
            const sortSide = (list: any[], desc: boolean) => [...list].sort((a, b) =>
              (desc ? Number(b?.price) - Number(a?.price) : Number(a?.price) - Number(b?.price)) ||
              (new Date(a?.offerAt || 0).getTime() - new Date(b?.offerAt || 0).getTime()));
            const sBuyAll = sortSide(marketOrders.buyOrders, true);
            const sSellAll = sortSide(marketOrders.sellOrders, false);
            const qnorm = depthQuery.trim().toLowerCase();
            const matchOrder = (o: any): boolean => {
              const uid = String(o?.user || '');
              const nm = String(o?.username || '').toLowerCase();
              if (qnorm) return (nm && nm.includes(qnorm)) || (uid && (uid === qnorm || uid.toLowerCase().startsWith(qnorm)));
              if (selfIdentity.userId && uid === selfIdentity.userId) return true;
              return !!selfIdentity.username && !!nm && nm === selfIdentity.username;
            };
            const hotIds = new Set<string>();
            [...marketOrders.buyOrders, ...marketOrders.sellOrders].forEach((o) => {
              if (matchOrder(o)) {
                hotIds.add(String(o?.user || ''));
                if (o?.username) hotIds.add(String(o.username).toLowerCase());
              }
            });
            // Skala bar per sisi (bid vs ask dinormalisasi sendiri-sendiri).
            const buyMax = Math.max(1, buyDepth.length ? buyDepth[buyDepth.length - 1].depth : 0);
            const sellMax = Math.max(1, sellDepth.length ? sellDepth[sellDepth.length - 1].depth : 0);
            const fmtQty = (v: number) => Math.round(v).toLocaleString('id-ID');
            const rowCount = Math.max(buyDepth.length, sellDepth.length);
            const numCls = 'px-2 py-[3px] text-right text-[8px] font-mono tabular-nums whitespace-nowrap overflow-hidden text-ellipsis';
            const bidRows = buyDepth.map((r) => (
              <tr
                key={r.price}
                className="border-b border-slate-800/30 [content-visibility:auto] [contain-intrinsic-size:auto_24px]"
                style={{ background: `linear-gradient(to right, rgb(16 185 129 / 0.15) ${(r.depth / buyMax) * 100}%, transparent ${(r.depth / buyMax) * 100}%)` }}
              >
                <td className="px-2 py-[3px] text-left text-[8px] font-mono tabular-nums whitespace-nowrap overflow-hidden text-ellipsis text-slate-500">{fmtQty(r.depth)}</td>
                <td className={`${numCls} text-slate-300`}>{fmtQty(r.qty)}</td>
                <td className={`${numCls} font-black text-emerald-400`}>{formatPrice(r.price)}</td>
                <td className={`${numCls} text-slate-400`}>{r.n}</td>
                <td className={`${numCls} text-slate-200`}>{fmtQty(r.price * r.qty)}</td>
              </tr>
            ));
            const askRows = sellDepth.map((r) => (
              <tr
                key={r.price}
                className="border-b border-slate-800/30 [content-visibility:auto] [contain-intrinsic-size:auto_24px]"
                style={{ background: `linear-gradient(to left, rgb(244 63 94 / 0.15) ${(r.depth / sellMax) * 100}%, transparent ${(r.depth / sellMax) * 100}%)` }}
              >
                <td className={`${numCls} text-slate-200`}>{fmtQty(r.price * r.qty)}</td>
                <td className={`${numCls} text-slate-400`}>{r.n}</td>
                <td className={`${numCls} font-black text-rose-400`}>{formatPrice(r.price)}</td>
                <td className={`${numCls} text-slate-300`}>{fmtQty(r.qty)}</td>
                <td className={`${numCls} text-slate-500`}>{fmtQty(r.depth)}</td>
              </tr>
            ));
            const headCls = 'px-2 py-1 text-right text-[8px] uppercase tracking-wider font-bold text-slate-500 whitespace-nowrap';
            return (
              <div className="border border-slate-800/70 rounded-xl overflow-hidden bg-[#07080C]">
                <div className="px-2.5 py-1.5 border-b border-slate-800/60 bg-slate-900/30">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[9px] font-black uppercase tracking-wider text-slate-400">
                      Depth <span className="text-slate-600 font-bold">· {buyDepth.length + sellDepth.length} level</span>
                    </div>
                    <input
                      value={depthQuery}
                      onChange={(e) => setDepthQuery(e.target.value)}
                      placeholder="Cari ordermu…"
                      title="Ketik username untuk lihat nomor antrian"
                      className="w-28 bg-[#08090C] border border-slate-800 rounded-md px-1.5 py-0.5 text-[9px] text-slate-200 outline-none focus:border-sky-500"
                    />
                  </div>
                  {(() => {
                    const posOf = (sorted: any[]) => {
                      const out: string[] = [];
                      sorted.forEach((o, i) => {
                        if (hotIds.has(String(o?.user || ''))) out.push(`#${i + 1} @${formatPrice(Number(o?.price))}`);
                      });
                      return out;
                    };
                    const bPos = posOf(sBuyAll);
                    const sPos = posOf(sSellAll);
                    if (bPos.length === 0 && sPos.length === 0) return null;
                    return (
                      <div className="mt-1 text-[9px] font-mono text-sky-300 bg-sky-500/5 border border-sky-500/20 rounded-md px-2 py-1 break-words">
                        {qnorm ? `“${depthQuery.trim()}”` : 'Ordermu'}: {[
                          bPos.length > 0 ? `BID ${bPos.join(' · ')}` : '',
                          sPos.length > 0 ? `ASK ${sPos.join(' · ')}` : '',
                        ].filter(Boolean).join('  |  ')}
                      </div>
                    );
                  })()}
                  {(() => {
                    const totBuy = buyDepth.reduce((s, r) => s + r.qty, 0);
                    const totSell = sellDepth.reduce((s, r) => s + r.qty, 0);
                    const tot = totBuy + totSell;
                    const buyPct = tot > 0 ? (totBuy / tot) * 100 : 50;
                    const fmtC = (v: number) => v >= 1000000 ? `${(v / 1000000).toFixed(1)}M` : v >= 1000 ? `${(v / 1000).toFixed(1)}K` : `${Math.round(v)}`;
                    const segLabel = (pct: number, v: number) => {
                      if (pct >= 25) return `${pct.toFixed(0)}% · ${fmtC(v)}`;
                      if (pct >= 15) return `${pct.toFixed(0)}%`;
                      return '';
                    };
                    return (
                      <div className="flex h-4 rounded-full overflow-hidden mt-1.5 bg-slate-800/60" title={`Bid ${fmtQty(totBuy)} vs Ask ${fmtQty(totSell)}`}>
                        <div className="bg-emerald-500/80 flex items-center justify-center" style={{ width: `${buyPct}%` }}>
                          <span className="text-[8px] font-black font-mono text-white/90 whitespace-nowrap px-1">{segLabel(buyPct, totBuy)}</span>
                        </div>
                        <div className="bg-rose-500/80 flex items-center justify-center" style={{ width: `${100 - buyPct}%` }}>
                          <span className="text-[8px] font-black font-mono text-white/90 whitespace-nowrap px-1">{segLabel(100 - buyPct, totSell)}</span>
                        </div>
                      </div>
                    );
                  })()}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 max-h-64 overflow-y-auto">
                  <table className="w-full table-fixed border-collapse">
                    <thead className="sticky top-0 bg-[#07080C] z-10">
                      <tr className="border-b border-slate-800/40">
                        <th className="px-2 py-1 text-left text-[8px] uppercase tracking-wider font-bold text-slate-500 whitespace-nowrap">Depth</th><th className={headCls}>Size</th><th className={headCls}>Price</th><th className={headCls}>Ord</th><th className={headCls}>Total</th>
                      </tr>
                    </thead>
                    <tbody>{bidRows}</tbody>
                  </table>
                  <table className="w-full table-fixed border-collapse border-t sm:border-t-0 sm:border-l border-slate-800/40">
                    <thead className="sticky top-0 bg-[#07080C] z-10">
                      <tr className="border-b border-slate-800/40">
                        <th className={headCls}>Total</th><th className={headCls}>Ord</th><th className={headCls}>Price</th><th className={headCls}>Size</th><th className={headCls}>Depth</th>
                      </tr>
                    </thead>
                    <tbody>{askRows}</tbody>
                  </table>
                </div>
                <div className="border-t border-slate-800/60 px-2.5 py-1.5 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {(() => {
                    // Ribuan -> K biar muat (1,5K).
                    const fmtK = (v: number) => v >= 1000
                      ? `${parseFloat((v / 1000).toFixed(1)).toLocaleString('id-ID')}K`
                      : Math.round(v).toLocaleString('id-ID');
                    const isMu = (o: any) => !!String(o?.mu || '');
                    const isCountry = (o: any) => !isMu(o) && !!String(o?.country || '');
                    // Agregasi per entitas, URUT PRIORITAS HARGA (antrian depth):
                    // bid = harga tertinggi dulu, ask = termurah dulu. Seri -> qty besar dulu.
                    const byKey = (list: any[], keyFn: (o: any) => string, desc: boolean) => {
                      const m = new Map<string, { qty: number; money: number; best: number; ids: string[] }>();
                      for (const o of list) {
                        const k = keyFn(o);
                        if (!k) continue;
                        const q = Number(o?.quantity) || 0;
                        const p = Number(o?.price) || 0;
                        const e = m.get(k) || { qty: 0, money: 0, best: desc ? 0 : Infinity, ids: [] as string[] };
                        e.qty += q;
                        e.money += p * q;
                        e.best = desc ? Math.max(e.best, p) : Math.min(e.best, p);
                        if (o?._id) e.ids.push(String(o._id));
                        m.set(k, e);
                      }
                      return [...m.entries()]
                        .map(([key, e]) => ({ key, qty: e.qty, avg: e.qty > 0 ? e.money / e.qty : 0, best: e.best, ids: e.ids }))
                        .sort((a, b) => (desc ? b.best - a.best : a.best - b.best) || b.qty - a.qty);
                    };
                    const muLabel = (id: string) => depthMuNames[id] || `${id.slice(0, 6)}…`;
                    const userNameOf = (list: any[], id: string) => {
                      const o = list.find((x: any) => String(x?.user || '') === id);
                      return String(o?.username || o?.user || id).slice(0, 16) || id.slice(0, 8);
                    };
                    const group = (
                      side: 'bid' | 'ask',
                      kind: 'personal' | 'mu' | 'country',
                      title: string,
                      total: number,
                      countLabel: string,
                      detail: { key: string; icon: React.ReactNode; name: string; qty: number; avg: number; hot?: boolean; rank: string }[],
                    ) => {
                      const gk = `${side}:${kind}`;
                      const open = !!depthExpand[gk];
                      return (
                        <div>
                          <button
                            onClick={() => setDepthExpand((p) => ({ ...p, [gk]: !p[gk] }))}
                            className="w-full flex items-center justify-between gap-1 cursor-pointer"
                          >
                            <span className="text-[8px] uppercase tracking-wider text-slate-600 font-bold">
                              {open ? '▾' : '▸'} {title}
                            </span>
                            <span className="text-[8px] font-mono text-slate-500">{countLabel}</span>
                            <span className="text-[10px] font-mono font-black text-slate-200">{fmtK(total)}</span>
                          </button>
                          {open && detail.length > 0 && (
                            <div className="mt-0.5 space-y-px max-h-28 overflow-y-auto">
                              {detail.map((d) => (
                                <div key={d.key} className={`flex items-center gap-2 text-[9px] font-mono rounded px-0.5 [content-visibility:auto] [contain-intrinsic-size:auto_20px] ${d.hot ? 'bg-sky-500/10 outline outline-1 outline-sky-500/30' : ''}`}>
                                  <span className="text-slate-500 shrink-0 min-w-[52px]" title="Posisi di depth">{d.rank}</span>
                                  {d.icon}
                                  <span className="flex-1 truncate min-w-0 text-slate-300">{d.name}</span>
                                  <span className="text-slate-600 shrink-0 min-w-[64px] text-right">@{d.avg > 0 ? formatPrice(d.avg) : '—'}</span>
                                  <span className="text-slate-400 shrink-0 min-w-[44px] text-right">{fmtK(d.qty)}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    };
                    const sideBlock = (side: 'bid' | 'ask', list: any[]) => {
                      const desc = side === 'bid';
                      // Rank GLOBAL di depth sisi ini (prioritas harga + waktu).
                      const ranked = [...list].sort((a, b) =>
                        (desc ? Number(b?.price) - Number(a?.price) : Number(a?.price) - Number(b?.price)) ||
                        (new Date(a?.offerAt || 0).getTime() - new Date(b?.offerAt || 0).getTime()));
                      const rankById = new Map<string, number>();
                      ranked.forEach((o, i) => {
                        const id = String(o?._id || '');
                        if (id && !rankById.has(id)) rankById.set(id, i + 1);
                      });
                      const rankOf = (ids: string[]): string => {
                        const rs = [...new Set(
                          ids.map((id) => rankById.get(id)).filter((n): n is number => typeof n === 'number'),
                        )].sort((a, b) => a - b);
                        if (rs.length === 0) return '—';
                        if (rs.length === 1) return `#${rs[0]}`;
                        return `#${rs[0]}–${rs[rs.length - 1]}`;
                      };
                      const muRows = byKey(list, (o) => String(o?.mu || '').trim(), desc).filter((r) => !!r.key);
                      const cRows = byKey(list, (o) => (isMu(o) ? '' : String(o?.country || '').trim()), desc).filter((r) => !!r.key);
                      const pRows = byKey(
                        list.filter((o) => !isMu(o) && !isCountry(o)),
                        (o) => String(o?.user || ''),
                        desc,
                      );
                      // Personal di luar book (rank 1–10 sudah tampil di daftar order):
                      // hanya entitas yang rank terbaiknya > 10.
                      const minRankOf = (ids: string[]): number => {
                        const rs = ids
                          .map((id) => rankById.get(id))
                          .filter((n): n is number => typeof n === 'number');
                        return rs.length > 0 ? Math.min(...rs) : Infinity;
                      };
                      const pRowsShown = pRows.filter((r) => minRankOf(r.ids) > 10);
                      const pTotal = pRows.reduce((s, r) => s + r.qty, 0);
                      const muTotal = muRows.reduce((s, r) => s + r.qty, 0);
                      const cTotal = cRows.reduce((s, r) => s + r.qty, 0);
                      return (
                        <div className="space-y-1">
                          <div className={`text-[8px] font-black uppercase tracking-wider mb-0.5 ${side === 'bid' ? 'text-emerald-500/80' : 'text-rose-500/80'}`}>
                            {side === 'bid' ? 'Bid · user total' : 'Ask · user total'}
                          </div>
                          {group(side, 'personal', 'Personal', pTotal, `${pRowsShown.length} orang`,
                            pRowsShown.slice(0, 8).map((r) => ({
                              key: r.key, icon: null, name: userNameOf(list, r.key), qty: r.qty, avg: r.avg,
                              hot: hotIds.has(r.key) || hotIds.has(userNameOf(list, r.key).toLowerCase()),
                              rank: rankOf(r.ids),
                            })))}
                          {pRowsShown.length === 0 && (
                            <div className="text-[8px] font-mono text-slate-600">semua sudah di book ↑</div>
                          )}
                          {group(side, 'mu', 'MU', muTotal, `${muRows.length} MU`,
                            muRows.map((r) => ({
                              key: r.key, icon: null, name: muLabel(r.key), qty: r.qty, avg: r.avg,
                              hot: hotIds.has(r.key) || hotIds.has(muLabel(r.key).toLowerCase()),
                              rank: rankOf(r.ids),
                            })))}
                          {group(side, 'country', 'Country', cTotal, `${cRows.length} negara`,
                            cRows.map((r) => {
                              const info = countryInfo[r.key];
                              const iso = info ? isoForCountry(info.code, info.name) : '';
                              return {
                                key: r.key,
                                icon: iso ? <img src={flagImgUrl(iso)} alt="" loading="lazy" className="w-3 h-2.5 object-cover rounded-[2px] shrink-0" /> : null,
                                name: info?.name || r.key.slice(0, 8),
                                qty: r.qty,
                                avg: r.avg,
                                hot: false,
                                rank: rankOf(r.ids),
                              };
                            }))}
                        </div>
                      );
                    };
                    return (
                      <>
                        {sideBlock('bid', marketOrders.buyOrders)}
                        {sideBlock('ask', marketOrders.sellOrders)}
                      </>
                    );
                  })()}
                </div>
              </div>
            );
          })()}

          {/* BURSA PASAR — BID / OFFER */}
          <OrderBook
            buyOrders={marketOrders.buyOrders}
            sellOrders={marketOrders.sellOrders}
            loading={marketOrdersLoading}
            error={marketOrdersError}
          />
        </div>

        {/* ── SUB-TAB: FAIR VALUE → Sinyal Ekonomi & Fair Value ── */}
        <div className={`border border-slate-800/80 bg-slate-900/10 rounded-xl p-3 space-y-3 ${show('economy')}`}>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            
            {/* COLUMN 1: FUNDAMENTAL/EKONOMI PRODUKSI */}
            <div className="border border-slate-800/50 bg-[#0E1017] rounded-lg p-3">
              <div className="flex items-center justify-between mb-2 border-b border-slate-800/60 pb-1.5">
                <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">
                  Ekonomi Produksi
                </span>
                <span className={`text-[9px] font-black px-1.5 py-0.5 rounded border uppercase tracking-wider ${productionStatus.className}`}>
                  {productionStatus.label}
                </span>
              </div>

              <div className="flex items-center gap-1 mb-2 flex-nowrap overflow-x-auto">
                <span className="text-[8.5px] uppercase text-slate-500 font-bold whitespace-nowrap">Upah</span>
                <input
                  type="number"
                  min={0}
                  step={0.001}
                  value={manualWagePerPP}
                  onChange={(e) => {
                    setManualWagePerPP(e.target.value);
                    localStorage.setItem('warera_wage_per_pp', e.target.value);
                  }}
                  placeholder={Number(avgWagePerPP ?? DEFAULT_AVG_WAGE_PER_PP).toFixed(3)}
                  title="Upah per PP untuk hitung biaya produksi. Kosongkan = otomatis (snapshot). Isi 0 = tanpa pekerja."
                  className="w-14 shrink-0 bg-slate-900 border border-slate-800 rounded px-1.5 py-0.5 text-[10px] font-mono text-white text-center outline-none focus:border-indigo-500"
                />
                {manualWagePerPP.trim() !== '' ? (
                  <button
                    onClick={() => {
                      setManualWagePerPP('');
                      localStorage.removeItem('warera_wage_per_pp');
                    }}
                    className="text-[8.5px] text-amber-400 hover:text-amber-300 font-bold cursor-pointer shrink-0"
                  >
                    reset
                  </button>
                ) : (
                  <span className="text-[8.5px] text-slate-600 shrink-0">auto</span>
                )}
                <span className="text-[8.5px] uppercase text-slate-500 font-bold ml-1 whitespace-nowrap">Bonus%</span>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={manualBonusPP}
                  onChange={(e) => {
                    setManualBonusPP(e.target.value);
                    localStorage.setItem('warera_bonus_pp', e.target.value);
                  }}
                  placeholder="0"
                  title="Bonus produksi % - mengurangi PP efektif. Misal 20% = PP 10 jadi 8.33, Upah turun."
                  className="w-12 shrink-0 bg-slate-900 border border-slate-800 rounded px-1.5 py-0.5 text-[10px] font-mono text-white text-center outline-none focus:border-indigo-500"
                />
                {manualBonusPP.trim() !== '' && (
                  <button
                    onClick={() => {
                      setManualBonusPP('');
                      localStorage.removeItem('warera_bonus_pp');
                    }}
                    className="text-[8.5px] text-amber-400 hover:text-amber-300 font-bold cursor-pointer shrink-0"
                  >
                    reset
                  </button>
                )}
                {manualBonusPP.trim() === '' && autoBonusPP !== null && (
                  <span className="text-[8.5px] text-slate-600 shrink-0" title="Bonus tertinggi region (tab Bonus)">auto {autoBonusPP}%</span>
                )}
              </div>
              
              {marginResult ? (
                <>
                  <div className="grid grid-cols-3 gap-1.5 mb-2 text-[10px]">
                    <div>
                      <div className="text-[8.5px] uppercase text-slate-500 font-bold">Cost/Unit</div>
                      <div className="font-mono font-bold text-slate-300">{formatPrice(marginResult.costPerUnit)}</div>
                    </div>
                    <div>
                      <div className="text-[8.5px] uppercase text-slate-500 font-bold">Harga Pasar</div>
                      <div className="font-mono font-bold text-slate-300">{formatPrice(marginResult.marketPrice)}</div>
                    </div>
                    <div>
                      <div className="text-[8.5px] uppercase text-slate-500 font-bold">Margin</div>
                      <div className={`font-mono font-bold ${marginResult.marginPercent >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {marginResult.marginPercent >= 0 ? '+' : ''}{marginResult.marginPercent.toFixed(1)}%
                      </div>
                    </div>
                  </div>
                  <div className="text-[8.5px] text-slate-600 mb-2 -mt-1">
                    Bahan baku: {formatPrice(marginResult.materialCost)} • Upah: {formatPrice(marginResult.laborCost)}
                  </div>
                </>
              ) : null}

              {orderBookImbalance && (
                <div className="grid grid-cols-3 gap-1.5 mb-2 text-[10px] border-t border-slate-800/30 pt-1.5">
                  <div>
                    <div className="text-[8.5px] uppercase text-slate-500 font-bold">Bid Vol</div>
                    <div className="font-mono font-bold text-emerald-400">{orderBookImbalance.bidVolume.toLocaleString('id-ID')}</div>
                  </div>
                  <div>
                    <div className="text-[8.5px] uppercase text-slate-500 font-bold">Ask Vol</div>
                    <div className="font-mono font-bold text-rose-400">{orderBookImbalance.askVolume.toLocaleString('id-ID')}</div>
                  </div>
                  <div>
                    <div className="text-[8.5px] uppercase text-slate-500 font-bold">Ratio</div>
                    <div className="font-mono font-bold text-slate-300">
                      {Number.isFinite(orderBookImbalance.imbalanceRatio) ? orderBookImbalance.imbalanceRatio.toFixed(2) : '∞'}
                    </div>
                  </div>
                </div>
              )}

              {/* Alasan analisis disembunyikan dulu biar rapi */}
              {false && (
              <ul className="space-y-0.5 mt-1">
                {marginResult && (
                  <li className="text-[9.5px] text-slate-500 flex gap-1 leading-snug">
                    <span>•</span>
                    <span>
                      Margin produksi {marginResult.marginPercent >= 0 ? 'positif' : 'negatif'}
                      ({marginResult.marginPercent >= 0 ? '+' : ''}{marginResult.marginPercent.toFixed(1)}%)
                      — {marginResult.marginPercent >= 0 ? 'produksi masih ekonomis pada harga saat ini.' : 'harga pasar berada di bawah biaya produksi.'}
                    </span>
                  </li>
                )}
                {orderBookImbalance && (
                  isRaw ? (
                    <>
                      <li className="text-[9.5px] text-slate-500 flex gap-1 leading-snug">
                        <span>•</span>
                        <span>
                          {orderBookImbalance.askVolume > orderBookImbalance.bidVolume
                            ? `Ask ${orderBookImbalance.askVolume.toLocaleString('id-ID')} vs Bid ${orderBookImbalance.bidVolume.toLocaleString('id-ID')} (Ratio ${Number.isFinite(orderBookImbalance.imbalanceRatio) ? orderBookImbalance.imbalanceRatio.toFixed(2) : '∞'}) — supply lebih besar daripada demand → harga cenderung turun.`
                            : orderBookImbalance.bidVolume > orderBookImbalance.askVolume
                              ? `Bid ${orderBookImbalance.bidVolume.toLocaleString('id-ID')} vs Ask ${orderBookImbalance.askVolume.toLocaleString('id-ID')} (Ratio ${Number.isFinite(orderBookImbalance.imbalanceRatio) ? orderBookImbalance.imbalanceRatio.toFixed(2) : '∞'}) — demand lebih besar daripada supply → harga cenderung naik.`
                              : `Bid & Ask seimbang (${orderBookImbalance.bidVolume.toLocaleString('id-ID')} masing-masing) — harga cenderung sideways.`}
                        </span>
                      </li>
                      {bidSharePercent != null && (
                        <li className="text-[9.5px] text-slate-500 flex gap-1 leading-snug">
                          <span>•</span>
                          <span>
                            {bidSharePercent < 40
                              ? `Bid share hanya ${bidSharePercent.toFixed(0)}% dari total volume — tekanan jual sangat mendominasi pasar item ini.`
                              : bidSharePercent < 50
                                ? `Bid share ${bidSharePercent.toFixed(0)}% dari total volume — tekanan jual lebih mendominasi pasar item ini.`
                                : bidSharePercent > 60
                                  ? `Bid share ${bidSharePercent.toFixed(0)}% dari total volume — tekanan beli sangat mendominasi pasar item ini.`
                                  : bidSharePercent > 50
                                    ? `Bid share ${bidSharePercent.toFixed(0)}% dari total volume — tekanan beli lebih mendominasi pasar item ini.`
                                    : `Bid share ${bidSharePercent.toFixed(0)}% dari total volume — pasokan & permintaan relatif seimbang.`}
                          </span>
                        </li>
                      )}
                    </>
                  ) : (
                    <li className="text-[9.5px] text-slate-500 flex gap-1 leading-snug">
                      <span>•</span>
                      <span>
                        {orderBookImbalance.askVolume > orderBookImbalance.bidVolume
                          ? `Offer lebih besar dari Bid (${orderBookImbalance.askVolume.toLocaleString('id-ID')} vs ${orderBookImbalance.bidVolume.toLocaleString('id-ID')}) — supply lebih besar daripada demand.`
                          : `Bid lebih besar atau setara dengan Offer (${orderBookImbalance.bidVolume.toLocaleString('id-ID')} vs ${orderBookImbalance.askVolume.toLocaleString('id-ID')}) — demand relatif lebih kuat.`}
                      </span>
                    </li>
                  )
                )}
                {marginResult?.missingInputPrices?.length ? (
                  <li className="text-[9.5px] text-amber-500/80 flex gap-1 leading-snug">
                    <span>•</span>
                    <span>Harga bahan baku tidak lengkap: {marginResult.missingInputPrices.join(', ')}.</span>
                  </li>
                ) : null}
              </ul>
              )}
            </div>

            {/* COLUMN 2: FAIR VALUE ANCHOR (ganti Teknikal) */}
            <div className="border border-slate-800/50 bg-[#0E1017] rounded-lg p-3">
              <div className="flex items-center justify-between mb-2 border-b border-slate-800/60 pb-1.5">
                <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Fair Value Anchor</span>
                <span className={`text-[9px] font-black px-1.5 py-0.5 rounded border uppercase tracking-wider ${signalStyle.className}`}>{signalStyle.label}</span>
              </div>
              {signalResult.fairValue ? (
                <>
                  <div className="grid grid-cols-2 gap-1.5 mb-2 text-[10px]">
                    <div><div className="text-[8.5px] uppercase text-slate-500 font-bold">Fair</div><div className="font-mono font-bold text-slate-300">{formatPrice(signalResult.fairValue.fairValue)}</div></div>
                    <div><div className="text-[8.5px] uppercase text-slate-500 font-bold">Ask/Bid</div><div className="font-mono font-bold text-slate-300">{formatPrice(bestOffer ?? 0)} / {formatPrice(bestBid ?? 0)}</div></div>
                    <div><div className="text-[8.5px] uppercase text-slate-500 font-bold">Max Buy</div><div className="font-mono font-bold text-emerald-400">{formatPrice(signalResult.bestOffer ?? signalResult.fairValue.orderBookMid ?? signalResult.fairValue.fairValue)}</div></div>
                    <div><div className="text-[8.5px] uppercase text-slate-500 font-bold">Rich Sell</div><div className="font-mono font-bold text-rose-400">{formatPrice(signalResult.bestBid ?? signalResult.fairValue.orderBookMid ?? signalResult.fairValue.fairValue)}</div></div>
                    <div className="col-span-2"><div className="text-[8.5px] uppercase text-slate-500 font-bold">Deviation</div><div className={`font-mono font-bold ${signalResult.fairValue.deviationPercent>=0?'text-rose-400':'text-emerald-400'}`}>{signalResult.fairValue.deviationPercent>=0?'+':''}{signalResult.fairValue.deviationPercent.toFixed(2)}% vs Fair</div></div>
                  </div>
                  {/* Alasan analisis disembunyikan dulu biar rapi */}
                  {false && (
                    <ul className="space-y-0.5 mt-1">
                      {signalResult.reasons.slice(0,4).map((r,i)=>(
                        <li key={i} className="text-[9.5px] text-slate-500 flex gap-1 leading-snug"><span>•</span><span>{r}</span></li>
                      ))}
                    </ul>
                  )}
                </>
              ) : (
                <div className="text-[9.5px] text-slate-500">Fair Value tidak tersedia</div>
              )}
            </div>

          </div>

          {/* OVERALL CROSS-CONFIRMATION disembunyikan dulu biar rapi */}
          {false && (
          <div className="p-2.5 bg-slate-950/40 border border-slate-800/40 rounded-lg flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5">
            <div className="w-full">
              <div className="text-[8.5px] uppercase tracking-wider text-slate-500 font-black">
                Konfirmasi Pasar + Teknikal
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5 leading-snug">
                {signalResult.signal === 'buy' && technicalSignalResult.signal === 'buy' ? (
                  <span className="text-emerald-400 font-bold flex items-center gap-1">
                    🔥 BUY terkonfirmasi: Fair Value/order book dan teknikal sama-sama mendukung.
                  </span>
                ) : signalResult.signal === 'sell' && technicalSignalResult.signal === 'sell' ? (
                  <span className="text-rose-400 font-bold flex items-center gap-1">
                    🚨 SELL terkonfirmasi: Fair Value/order book dan teknikal sama-sama mendukung.
                  </span>
                ) : (signalResult.signal === 'buy' && technicalSignalResult.signal === 'sell') || (signalResult.signal === 'sell' && technicalSignalResult.signal === 'buy') ? (
                  <span className="text-amber-400 font-bold flex items-center gap-1">
                    ⚠️ Sinyal pasar dan teknikal bertentangan. Gunakan HOLD sampai arah lebih jelas.
                  </span>
                ) : (
                  <span className="text-slate-400">
                    Sinyal pasar tetap menjadi keputusan utama; RSI/MA hanya berfungsi sebagai konfirmasi.
                  </span>
                )}
              </div>
            </div>
          </div>
          )}

          <div className="text-[8.5px] text-slate-600">
            ⚠️ biaya produksi memakai Wage {effectiveWagePerPP.toFixed(3)} cc/PP {manualWagePerPP.trim() !== '' ? '(manual)' : ''}.
          </div>
        </div>

        {/* ── SUB-TAB: SIMULASI → Simulator Lokal ── */}
        <div className={`border border-slate-800/80 bg-[#0E1017] rounded-xl p-2.5 sm:p-3 space-y-2 ${show('sim')}`}>
          <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider border-b border-slate-800/60 pb-1.5">Simulasi Lokal</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="bg-slate-900/40 border border-slate-800 rounded-lg p-2 overflow-hidden">
              <div className="text-[9px] uppercase text-emerald-500 font-bold mb-1">BUY</div>
              <div className="flex gap-1 mb-1">
                <input type="number" step={0.001} value={simBuyPrice} onChange={e=>setSimBuyPrice(e.target.value)} placeholder={bestOffer?String(bestOffer):'1.654'} className="flex-1 min-w-0 bg-slate-950 border border-slate-800 rounded px-1.5 py-1 text-xs font-mono text-white" />
                <span className="text-[10px] text-slate-500 self-center shrink-0">×</span>
                <input type="number" step={1} value={simBuyQty} onChange={e=>setSimBuyQty(e.target.value)} placeholder="100" className="w-16 shrink-0 bg-slate-950 border border-slate-800 rounded px-1.5 py-1 text-xs font-mono text-white text-center" />
              </div>
              <div className="flex gap-1 flex-wrap mb-1">
                {[100,500,1000,5000,10000].map(v=>(
                  <button key={v} onClick={()=>setSimBuyQty(String(v))} className={`text-[8.5px] px-1.5 py-0.5 rounded border ${simBuyQty===String(v)?'bg-emerald-500/20 text-emerald-400 border-emerald-500/30':'bg-slate-800 text-slate-500 border-slate-700'}`}>{v>=1000?`${v/1000}k`:v}</button>
                ))}
              </div>
              <div className="text-[9px] font-mono text-slate-400 flex items-center gap-1 flex-wrap">Total: <span className="text-white font-bold">{(() => { const p=Number(simBuyPrice), q=Number(simBuyQty); return Number.isFinite(p)&&Number.isFinite(q)? formatPrice(p*q):'—'; })()}</span> <CurrencyIcon className="w-2.5 h-2.5 inline-block" /></div>
            </div>
            <div className="bg-slate-900/40 border border-slate-800 rounded-lg p-2 overflow-hidden">
              <div className="text-[9px] uppercase text-rose-500 font-bold mb-1">SELL</div>
              <div className="flex gap-1 mb-1">
                <input type="number" step={0.001} value={simSellPrice} onChange={e=>setSimSellPrice(e.target.value)} placeholder={bestBid?String(bestBid):'1.655'} className="flex-1 min-w-0 bg-slate-950 border border-slate-800 rounded px-1.5 py-1 text-xs font-mono text-white" />
                <span className="text-[10px] text-slate-500 self-center shrink-0">×</span>
                <input type="number" step={1} value={simSellQty} onChange={e=>setSimSellQty(e.target.value)} placeholder="100" className="w-16 shrink-0 bg-slate-950 border border-slate-800 rounded px-1.5 py-1 text-xs font-mono text-white text-center" />
              </div>
              <div className="flex gap-1 flex-wrap mb-1">
                {[100,500,1000,5000,10000].map(v=>(
                  <button key={v} onClick={()=>setSimSellQty(String(v))} className={`text-[8.5px] px-1.5 py-0.5 rounded border ${simSellQty===String(v)?'bg-rose-500/20 text-rose-400 border-rose-500/30':'bg-slate-800 text-slate-500 border-slate-700'}`}>{v>=1000?`${v/1000}k`:v}</button>
                ))}
              </div>
              <div className="text-[9px] font-mono text-slate-400 flex items-center gap-1 flex-wrap">Total: <span className="text-white font-bold">{(() => { const p=Number(simSellPrice), q=Number(simSellQty); return Number.isFinite(p)&&Number.isFinite(q)? formatPrice(p*q):'—'; })()}</span> <CurrencyIcon className="w-2.5 h-2.5 inline-block" /></div>
            </div>
          </div>
          {(() => {
            const bp=Number(simBuyPrice), bq=Number(simBuyQty), sp=Number(simSellPrice), sq=Number(simSellQty);
            if(!Number.isFinite(bp)||!Number.isFinite(bq)||!Number.isFinite(sp)||!Number.isFinite(sq)||bq<=0||sq<=0) return <div className="text-[10px] text-slate-600 text-center">Isi harga & qty buy/sell</div>;
            const totalBuy=bp*bq, totalSell=sp*sq;
            const gross=totalSell-totalBuy;
            const roi= totalBuy>0? (gross/totalBuy*100):0;
            const profitPerUnit = sq>0? gross/sq : 0;
            const breakEven = sq>0? totalBuy/sq : 0;
            const fair = signalResult.fairValue?.fairValue ?? displayPrice;
            const vsFairBuy = fair>0? ((bp-fair)/fair*100):0;
            const vsFairSell = fair>0? ((sp-fair)/fair*100):0;
            return (
              <div className="grid grid-cols-2 gap-2 text-[9px] font-mono">
                <div className="bg-slate-950/60 border border-slate-800 rounded p-1.5 text-center overflow-hidden"><div className="text-slate-500 uppercase text-[7.5px]">Gross</div><div className={`font-bold text-[10px] flex items-center justify-center gap-1 ${gross>=0?'text-emerald-400':'text-rose-400'}`}>{gross>=0?'+':''}{formatPrice(gross)} <CurrencyIcon className="w-2.5 h-2.5 inline-block" /></div></div>
                <div className="bg-slate-950/60 border border-slate-800 rounded p-1.5 text-center overflow-hidden"><div className="text-slate-500 uppercase text-[7.5px]">ROI</div><div className={`font-bold text-[10px] ${roi>=0?'text-emerald-400':'text-rose-400'}`}>{roi>=0?'+':''}{roi.toFixed(2)}%</div></div>
                <div className="bg-slate-950/60 border border-slate-800 rounded p-1.5 text-center overflow-hidden"><div className="text-slate-500 uppercase text-[7.5px]">Profit/Unit</div><div className={`font-bold text-[10px] flex items-center justify-center gap-1 ${profitPerUnit>=0?'text-emerald-400':'text-rose-400'}`}>{profitPerUnit>=0?'+':''}{formatPrice(profitPerUnit)} <CurrencyIcon className="w-2.5 h-2.5 inline-block" /></div></div>
                <div className="bg-slate-950/60 border border-slate-800 rounded p-1.5 text-center overflow-hidden"><div className="text-slate-500 uppercase text-[7.5px]">Break-even</div><div className="font-bold text-[10px] text-slate-300 flex items-center justify-center gap-1">{formatPrice(breakEven)} <CurrencyIcon className="w-2.5 h-2.5 inline-block" /></div></div>
                <div className="col-span-2 text-[8px] text-slate-500 text-center leading-tight">vs Fair {formatPrice(fair)}: Buy {vsFairBuy>=0?'+':''}{vsFairBuy.toFixed(2)}% / Sell {vsFairSell>=0?'+':''}{vsFairSell.toFixed(2)}%</div>
              </div>
            );
          })()}
        </div>

        {/* ── SUB-TAB: BID & OFFER → Live Trade Feed ── */}
        <div className={`border-t border-slate-800/40 pt-3 ${show('orderbook')}`}>
          <div className="flex items-center justify-between mb-1.5">
            <div className="flex items-center gap-1.5">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
              </span>
              <span className="text-[10px] font-bold text-slate-300 uppercase tracking-wider">
                Live Market Offers {item.name || item.item}
              </span>
            </div>
            <button 
              onClick={loadLiveTrades} 
              disabled={liveTradesLoading}
              className="text-[9.5px] text-emerald-400 hover:text-emerald-300 font-bold flex items-center gap-1 cursor-pointer transition disabled:opacity-50"
            >
              <RefreshCw className={`w-2.5 h-2.5 ${liveTradesLoading ? 'animate-spin' : ''}`} />
              Muat Ulang
            </button>
          </div>
          <div className="bg-[#07080C] border border-slate-800/50 rounded-lg overflow-hidden">
            <div className="grid grid-cols-12 gap-1 px-2 py-1 bg-slate-900/40 border-b border-slate-800/40 text-[7.5px] uppercase tracking-wider font-bold text-slate-500">
              <div className="col-span-2">Waktu</div>
              <div className="col-span-2 hidden sm:block">Tipe</div>
              <div className="col-span-2 sm:col-span-2 text-left">Pembeli</div>
              <div className="col-span-3 sm:col-span-2 text-left">Penjual</div>
              <div className="col-span-2 text-right">Qty</div>
              <div className="col-span-3 sm:col-span-2 text-right">Harga/u</div>
            </div>

            {liveTradesLoading && liveTrades.length === 0 ? (
              <div className="text-center py-4 text-xs text-slate-600 animate-pulse">Menghubungkan ke WarEra API...</div>
            ) : visibleTrades.length === 0 ? (
              <div className="text-center py-4 text-xs text-slate-600">
                {(liveMineOnly || liveUserQuery.trim()) ? 'Tidak ada transaksi yang cocok dengan filter.' : 'Tidak ada transaksi terbaru untuk item ini.'}
              </div>
            ) : (
              <div className="max-h-[160px] overflow-y-auto divide-y divide-slate-800/30 scrollbar-thin">
                {visibleTrades.map((offer: any, idx) => {
                  const date = new Date(offer.offerAt || offer.createdAt);
                  const timeStr = date.toLocaleTimeString('id-ID', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit'
                  });
                  const typeColor = 'text-sky-400';

                  return (
                    <div key={offer._id || offer.offerId || idx} className={`grid grid-cols-12 gap-1 items-center px-2 py-1 hover:bg-slate-900/30 text-[9.5px] font-mono transition duration-150 ${isOwnTrade(offer) ? 'bg-emerald-500/5 border-l-2 border-l-emerald-500/60' : ''}`}>
                      <div className="col-span-2 text-slate-500 text-[8px] leading-none">{timeStr.slice(0,5)}</div>
                      <div className={`hidden sm:block col-span-2 font-bold text-[7.5px] uppercase leading-none ${typeColor}`}>
                        TRADING
                      </div>
                      <div className="col-span-2 flex items-center gap-1 min-w-0">
                        {offer.avatarUrl && (
                          <img 
                            src={offer.avatarUrl} 
                            alt={offer.username} 
                            loading="lazy"
                            decoding="async"
                            className="w-3.5 h-3.5 rounded-full shrink-0 bg-slate-800"
                          />
                        )}
                        <span className="text-slate-300 truncate text-[7.5px] leading-none">{offer.username || 'Unknown'}</span>
                      </div>
                      <div className="col-span-3 sm:col-span-2 flex items-center gap-1 min-w-0">
                        {offer.avatarUrlSeller && (
                          <img 
                            src={offer.avatarUrlSeller} 
                            alt={offer.usernameSeller} 
                            loading="lazy"
                            decoding="async"
                            className="w-3.5 h-3.5 rounded-full shrink-0 bg-slate-800"
                          />
                        )}
                        <span className="text-slate-300 truncate text-[7.5px] leading-none">{offer.usernameSeller || 'Unknown'}</span>
                      </div>
                      <div className="col-span-2 text-right text-slate-300 font-bold text-[8px] leading-none">{(offer.quantity || 0).toLocaleString('id-ID')}</div>
                      <div className="col-span-3 sm:col-span-2 text-right leading-none flex items-center justify-end gap-0.5">
                        <span className="text-emerald-400 font-bold text-[8px]">{formatPrice(offer.price || 0)}</span>
                        <CurrencyIcon className="w-2 h-2 inline-block shrink-0" />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

      </div>
    </div>
  );

  if (isInline) {
    return content;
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