import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, User as UserIcon, TrendingUp, Wallet, Package } from 'lucide-react';
import { fetchWarera, fetchWareraBatch } from '../api/apiClient';
import {
  getAccountIngest,
  getAccountTxs,
  getCountries,
  getTradingTxs,
  getUserOrders,
  getWealthHistory,
  postWealthSnapshot,
} from '../api/trackerApi';
import { logger } from '../core/logger';
import { type Result } from '../core/result';
import TransactionLedger from './TransactionLedger';
import ItemIcon from './ItemIcon';
import CurrencyIcon from './CurrencyIcon';
import { computeFifo, type Flip } from '../utils/fifo';
import { GAME_ITEMS } from '../data/gameConfig';
import { isoForCountry, flagImgUrl } from '../utils/countryFlag';

interface AkunPanelProps {
  userId: string | null;
  token: string | null;
  onLoadingChange?: (loading: boolean) => void;
  isSearchResult?: boolean;
  onSelectPlayer?: (userId: string) => void;
  onClearSearch?: () => void;
}

type PeriodKey = '1d' | '7d' | '30d' | 'today';
type DirFilter = 'all' | 'buy' | 'sell' | 'other';

interface AccountIngestPage {
  nextCursor?: string | null;
  done?: boolean;
  newRows?: number;
}

// Kepemilikan tx: HANYA trade yang di-split (stok pribadi vs stok negara via
// penanda sellerCountryId/buyerCountryId). Tipe lain (donasi, wage, case…)
// selalu arus kas akun sendiri — mis. donasi ke negara = uang lu keluar.
function ownership(tx: any, userId: string): 'country' | 'personal' | 'other' {
  const t = String(tx?.transactionType || '');
  if (t === 'trading' || t === 'itemMarket') {
    if (tx?.sellerId === userId) return tx?.sellerCountryId ? 'country' : 'personal';
    if (tx?.buyerId === userId) return tx?.buyerCountryId ? 'country' : 'personal';
  } else if (tx?.sellerId === userId || tx?.buyerId === userId) {
    return 'personal';
  }
  return 'other';
}

function moneyOf(tx: any): number {
  return Number(tx?.money || tx?.amount || tx?.price || 0) || 0;
}

function fmtCoins(v: number): string {
  if (!Number.isFinite(v)) return '—';
  return v.toLocaleString('id-ID', { maximumFractionDigits: 2 });
}

function fmtCompact(v: number): string {
  if (!Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  if (abs >= 1000) return (v / 1000).toLocaleString('id-ID', { maximumFractionDigits: 1 }) + 'k';
  return v.toLocaleString('id-ID', { maximumFractionDigits: 2 });
}

// Batch nama+avatar lewat proxy server /api/players (upstream cache di VPS).
// Jangan panggil shim server-shared dari browser: tidak ada kredensial DB di
// browser, jadi upstream selalu kosong dan semua nama jatuh ke fallback ID.
// Menggantikan N x getUserById sequential yang gampang gantung.
async function batchUserLite(ids: string[]): Promise<{ id: string; name: string; avatar: string }[]> {
  if (ids.length === 0) return [];

  const calls = ids.map((id) => ({
    procedure: 'user.getUserById',
    input: { userId: id },
  }));
  const batch = await fetchWareraBatch(calls);
  const results = batch.results;
  const out: Record<string, { id: string; name: string; avatar: string }> = {};

  if (Array.isArray(results) && results.length > 0) {
    ids.forEach((id, index) => {
      // fetchWareraBatch menormalisasi payload: hasil[i] = objek user langsung.
      const user = results[index] as any;
      out[id] = {
        id,
        name: String(user?.username || user?.name || id.slice(0, 8)),
        avatar: String(user?.avatarUrl || user?.avatar || ''),
      };
    });
  } else {
    logger.warn('API_REQUEST', 'batch user lookup failed (empty result)');
  }

  for (const id of ids) {
    if (!out[id]) out[id] = { id, name: id.slice(0, 8), avatar: '' };
  }

  return ids.map((id) => out[id]);
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
}

// Format ala Tracking negara: 90100 -> 90.1K
function formatMoneyK(value: number): string {
  if (value === null || value === undefined || isNaN(value)) return '0';
  const absValue = Math.abs(value);
  if (absValue >= 1000) return (value / 1000).toFixed(1).replace(/\.0$/, '') + 'K';
  return parseFloat(value.toFixed(2)).toString();
}

// Pajak market default 1% bila negara tidak ketemu. Rate asli diambil dari
// negara player (country.getCountryById -> taxes.market) — misal Iceland 0% = bebas.
const MARKET_TAX_RATE_DEFAULT = 0.01;

// GEAR = item bertipe weapon/equipment (knife/gun/rifle/sniper/tank/jet +
// helmet/chest/boots/gloves/pants 1-6). Hanya gear yang kena pajak market;
// komoditas (oil/fish/...) tidak kena.
function isGearItem(code: string | undefined | null): boolean {
  if (!code) return false;
  const t = (GAME_ITEMS[code] || GAME_ITEMS[code.toLowerCase()])?.type;
  return t === 'weapon' || t === 'equipment';
}

function dayKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Kategori arus kas dari 1 tx (versi ringkas, selaras dengan TransactionLedger).
function categorize(tx: any, userId: string): { cat: string; label: string; dir: 'in' | 'out' | 'flat' } {
  const t = String(tx?.transactionType || '');
  const isBuy = tx?.buyerId === userId;
  const isSell = tx?.sellerId === userId;
  if (t === 'wage') {
    if (isSell) return { cat: 'wage-in', label: 'Gaji diterima', dir: 'in' };
    if (isBuy) return { cat: 'wage-out', label: 'Gaji dibayar', dir: 'out' };
    return { cat: 'wage', label: 'Gaji', dir: 'flat' };
  }
  if (t === 'trading' || t === 'itemMarket') {
    if (isBuy) return { cat: 'buy', label: 'Beli barang', dir: 'out' };
    if (isSell) return { cat: 'sell', label: 'Jual barang', dir: 'in' };
    return { cat: 'trade', label: 'Trading', dir: 'flat' };
  }
  if (t === 'openCase') return { cat: 'case', label: 'Buka case', dir: isBuy || (!isSell) ? 'out' : 'in' };
  if (/^articleTip$/i.test(t)) return { cat: 'tip', label: 'Tip Artikel', dir: isSell ? 'in' : 'out' };
  if (/donat|tip|donation/i.test(t)) return { cat: 'donation', label: 'Donasi/Tip', dir: isSell ? 'in' : 'out' };
  if (/consumption|konsumsi/i.test(t)) return { cat: 'consume', label: 'Konsumsi', dir: 'out' };
  if (/wear|repair|keausan|perbaikan/i.test(t)) return { cat: 'repair', label: 'Repair/Keausan', dir: 'out' };
  if (/loot|jarah|reward|bounty/i.test(t)) return { cat: 'loot', label: 'Loot/Reward', dir: 'in' };
  if (isSell) return { cat: 'other', label: `Lainnya (${t || '?'})`, dir: 'in' };
  if (isBuy) return { cat: 'other', label: `Lainnya (${t || '?'})`, dir: 'out' };
  return { cat: 'other', label: `Lainnya (${t || '?'})`, dir: 'flat' };
}

const PER_PAGE = 100;

export default function AkunPanel({ userId, token, onLoadingChange, isSearchResult, onSelectPlayer, onClearSearch }: AkunPanelProps) {
  const [txs, setTxs] = useState<any[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [ingestCursor, setIngestCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(false);
  // Teruskan status loading ke nav (ikon tab Akun jadi spinner).
  useEffect(() => {
    onLoadingChange?.(loading);
  }, [loading, onLoadingChange]);
  const [period, setPeriod] = useState<PeriodKey>('today');
  const [dirFilter, setDirFilter] = useState<DirFilter>('all');
  const [catFilter, setCatFilter] = useState<string | null>(null);
  const [cashOpen, setCashOpen] = useState(false);
  const [profile, setProfile] = useState<{ username: string; avatarUrl: string; countryId: string | null } | null>(null);
  const [wealth, setWealth] = useState<any>(null);
  const [wealthPrev, setWealthPrev] = useState<any>(null);
  const [wealthPrevDay, setWealthPrevDay] = useState<string | null>(null);
  // Snapshot wealth harian (1 row/hari, fire-and-forget) + ambil histori
  // buat badge delta vs snapshot sebelumnya.
  const [countryMap, setCountryMap] = useState<Record<string, { name: string; code: string | null }>>({});
  // Cari player lain (hasil override akun yang tampil).
  const [searchQ, setSearchQ] = useState('');
  const [searching, setSearching] = useState(false);
  const [autoBusy, setAutoBusy] = useState(false);
  const [noResult, setNoResult] = useState(false);
  const [searchResults, setSearchResults] = useState<{ id: string; name: string; avatar: string }[]>([]);
  const doSearchPlayer = async (manual = true) => {
    const raw = searchQ.trim();
    if (!raw) return;
    // API search case-sensitive: coba beberapa varian sekaligus
    // ("aer" -> "Aer", "AER"), gabung hasilnya.
    const variants = [...new Set([
      raw,
      raw.charAt(0).toUpperCase() + raw.slice(1),
      raw.toUpperCase(),
    ])];
    if (manual ? searching : autoBusy) return;
    if (manual) setSearching(true);
    else setAutoBusy(true);
    setNoResult(false);
    try {
      const settled = await Promise.all(variants.map((text) =>
        withTimeout(fetchWarera('search.searchAnything', { searchText: text }, token), 15000).catch(() => null),
      ));
      const seen = new Set<string>();
      const ids: string[] = [];
      for (const r of settled) {
        const userData = r?.data as any;
        const list: string[] = Array.isArray(userData?.userIds) ? userData.userIds : [];
        for (const id of list) {
          if (id && !seen.has(id)) {
            seen.add(id);
            ids.push(id);
            if (ids.length >= 8) break;
          }
        }
        if (ids.length >= 8) break;
      }
      let out: { id: string; name: string; avatar: string }[] = [];
      try {
        out = await batchUserLite(ids);
      } catch {
        out = [];
      }
      setSearchResults(out);
      if (out.length === 0) setNoResult(true);
    } catch {
      setSearchResults([]);
      setNoResult(true);
    } finally {
      if (manual) setSearching(false);
      else setAutoBusy(false);
    }
  };
  // Autocomplete: ketik -> dropdown saran (debounce, diam-diam tanpa putar tombol).
  useEffect(() => {
    const text = searchQ.trim();
    if (!text) {
      setSearchResults([]);
      setNoResult(false);
      return;
    }
    const t = setTimeout(() => {
      doSearchPlayer(false);
    }, 450);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQ]);
  useEffect(() => {
    if (!userId || !wealth || typeof wealth !== 'object') return;
    let cancelled = false;
    (async () => {
      try {
        const snapshot = await postWealthSnapshot<unknown>({ userId, wealth });
        if (!snapshot.success) {
          logger.warn('API_REQUEST', 'save wealth snapshot failed', snapshot.details);
        }

        const history = await getWealthHistory<{ snapshots?: any[] }>(userId);
        if (!history.success) {
          logger.warn('API_REQUEST', 'load wealth history failed', history.details);
          return;
        }
        if (cancelled) return;

        const snaps = Array.isArray(history.data.snapshots) ? history.data.snapshots : [];
        const today = new Date().toISOString().slice(0, 10);
        const prev = snaps.find((s: any) => String(s.captured_at || '').slice(0, 10) < today) || null;
        setWealthPrev(prev);
        setWealthPrevDay(prev ? String(prev.captured_at).slice(0, 10) : null);
      } catch (error) {
        logger.error('SYS_ERROR', 'failed loading wealth history', error);
      }
    })();
    return () => { cancelled = true; };
  }, [userId, wealth]);

  const wealthDelta = useMemo(() => {
    const cur = Number(wealth?.total);
    const prv = Number(wealthPrev?.total);
    if (!Number.isFinite(cur) || !Number.isFinite(prv) || prv === 0) return null;
    return ((cur - prv) / Math.abs(prv)) * 100;
  }, [wealth, wealthPrev]);
  const [countryVol, setCountryVol] = useState<number | null>(null);
  const [countryVolLoading, setCountryVolLoading] = useState(false);
  // Antrian order terbuka per akun (live) — section tampil hanya bila ada isinya.
  const [userOrders, setUserOrders] = useState<{ buys: any[]; sells: any[]; buyTotal: number; sellTotal: number } | null>(null);
  useEffect(() => {
    if (!userId) { setUserOrders(null); return; }
    let cancelled = false;
    (async () => {
      const result = await getUserOrders<{ buys: any[]; sells: any[]; buyTotal: number; sellTotal: number }>(userId);
      if (!result.success) {
        logger.warn('API_REQUEST', 'load user orders failed', result.details);
        return;
      }
      if (!cancelled) setUserOrders(result.data);
    })().catch((error) => {
      logger.error('SYS_ERROR', 'failed loading user orders', error);
    });
    return () => { cancelled = true; };
  }, [userId]);

  // Pajak market negara player (otomatis). Fallback 1% bila tidak ketemu.
  const [marketTaxRate, setMarketTaxRate] = useState(MARKET_TAX_RATE_DEFAULT);
  useEffect(() => {
    const cid = profile?.countryId;
    if (!cid) {
      setMarketTaxRate(MARKET_TAX_RATE_DEFAULT);
      return;
    }
    let cancelled = false;
    fetchWarera('country.getCountryById', { countryId: cid }, token)
      .then((res) => {
        if (cancelled) return;
        const t = Number(res?.data?.taxes?.market);
        setMarketTaxRate(Number.isFinite(t) && t >= 0 ? t / 100 : MARKET_TAX_RATE_DEFAULT);
      })
      .catch(() => {
        if (!cancelled) setMarketTaxRate(MARKET_TAX_RATE_DEFAULT);
      });
    return () => {
      cancelled = true;
    };
  }, [profile?.countryId, token]);

  // Profil + wealth (stats.wealth) — sekali per userId.
  useEffect(() => {
    if (!userId) { setProfile(null); setWealth(null); return; }
    fetchWarera('user.getUserById', { userId }, token).then((res) => {
      const d = res?.data || {};
      setProfile({
        username: d?.username || d?.name || userId.slice(0, 8),
        avatarUrl: d?.avatarUrl || d?.avatar || '',
        countryId: d?.countryId || d?.country || d?.country_id || null,
      });
      setWealth(d?.stats?.wealth || null);
    }).catch(() => { setProfile(null); setWealth(null); });
    (async () => {
      const result = await getCountries<{ countries?: any[] }>();
      if (!result.success) {
        logger.warn('API_REQUEST', 'load countries failed', result.details);
        return;
      }
      const list = Array.isArray(result.data.countries) ? result.data.countries : [];
      const m: Record<string, { name: string; code: string | null }> = {};
      for (const c of list) m[c.id] = { name: c.name, code: c.code || null };
      setCountryMap(m);
    })().catch((error) => {
      logger.error('SYS_ERROR', 'failed loading country map', error);
    });
  }, [userId, token]);

  // Batas tarikan sesuai tombol periode — JANGKAR KALENDER UTC (reset game 00:00 UTC).
  // MULAI = 00:00 UTC N hari lalu. AKHIR = tick (diupdate 60 dtk, bukan tiap
  // render — biar memo 30rb baris tidak recompute terus-menerus di HP kentang).
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => {
      if (!document.hidden) setNowTick(Date.now());
    }, 60000);
    return () => clearInterval(t);
  }, []);
  const periodDays = period === '1d' ? 1 : period === '7d' ? 7 : period === 'today' ? 0 : 30;
  const todayUTC00 = Date.UTC(
    new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate(),
  );
  const periodCutoff = todayUTC00 - periodDays * 86400000;
  const periodEndUTC = nowTick;
  const periodRangeLabel = (() => {
    const f = (t: number) => {
      const d = new Date(t);
      return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    };
    return period === 'today' ? `${f(todayUTC00)} • live` : `${f(periodCutoff)}–${f(todayUTC00)}+live`;
  })();

  // Baca instan dari Supabase (tabel account_tx) — tanpa pagination API.
  const loadFromSupabase = async (fromDate?: string): Promise<any[] | null> => {
    if (!userId) return null;
    try {
      const from = fromDate || '2026-10-01';
      const result = await getAccountTxs<{ txs?: any[] }>(userId, from, 20000);
      if (!result.success) {
        logger.warn('API_REQUEST', 'load account transactions failed', result.details);
        return null;
      }
      return Array.isArray(result.data.txs) ? result.data.txs : null;
    } catch (error) {
      logger.error('SYS_ERROR', 'failed loading account transactions', error);
      return null;
    }
  };

  const loadTx = async (reset = false) => {
    if (!userId) return;
    setLoading(true);
    const cut = periodCutoff;
    // Baca Supabase pas batas jendela (tanpa lookback: pairing ketat dalam window).
    const cutDate = cut > 0 ? new Date(cut).toISOString().slice(0, 10) : undefined;
    try {
      // Jalur utama: Supabase dulu (instan), lalu delta-ingest di server.
      if (reset) {
        const cached = await loadFromSupabase(cutDate);
        if (cached && cached.length > 0) {
          setTxs(cached);
          setHasMore(true);
          try {
            const result = await getAccountIngest<{
              nextCursor?: string | null;
              done?: boolean;
              newRows?: number;
            }>(userId, { pages: 25, stopAt: cut > 0 ? cut : undefined });
            if (!result.success) {
              logger.warn('API_REQUEST', 'account ingest delta failed', result.details);
            } else {
              const d = result.data;
              setIngestCursor(d.nextCursor || null);
              // done + masih ada cursor + periode berbatas = lanjut ke lebih tua.
              setHasMore(!d.done || (cut > 0 && !!d.nextCursor));
              if ((d.newRows || 0) > 0) {
                const fresh = await loadFromSupabase(cutDate);
                if (fresh && fresh.length > 0) setTxs(fresh);
              }
            }
          } catch (error) {
            logger.error('SYS_ERROR', 'failed ingesting account transactions', error);
          }
          return;
        }
        // Tabel kosong / player baru: backfill server-side sampai batas periode
        // (otomatis tersimpan di Supabase untuk kunjungan berikut), lalu baca.
        // Dibatasi stopAt + maks 8 ronde x 40 halaman.
        setIngestCursor(null);
        try {
          let cursorParam: string | null = null;
          let ingestDone = false;
          for (let round = 0; round < 8; round++) {
            const ingestResult: Result<AccountIngestPage> = await getAccountIngest<AccountIngestPage>(
              userId,
              { pages: 40, cursor: cursorParam, stopAt: cut > 0 ? cut : undefined }
            );
            if (!ingestResult.success) {
              logger.warn('API_REQUEST', 'account ingest backfill failed', ingestResult.details);
              break;
            }

            const d: AccountIngestPage = ingestResult.data;
            cursorParam = d.nextCursor || null;
            setIngestCursor(cursorParam);
            ingestDone = !!d.done;
            const fresh = await loadFromSupabase(cutDate);
            if (fresh && fresh.length > 0) setTxs(fresh);
            if (ingestDone) break;
          }
          const finalRows = await loadFromSupabase(cutDate);
          if (finalRows && finalRows.length > 0) {
            setTxs(finalRows);
            setHasMore(!ingestDone);
            return;
          }
        } catch (error) {
          logger.error('SYS_ERROR', 'failed backfilling account transactions', error);
        }
      } else if (ingestCursor) {
        // Lanjutan backfill via ingest server-side (cursor komunitas).
        try {
          const result = await getAccountIngest<{
            nextCursor?: string | null;
            done?: boolean;
          }>(userId, { pages: 10, cursor: ingestCursor, stopAt: cut > 0 ? cut : undefined });
          if (!result.success) {
            logger.warn('API_REQUEST', 'account ingest continuation failed', result.details);
          } else {
            const d = result.data;
            setIngestCursor(d.nextCursor || null);
            setHasMore(!d.done || (cut > 0 && !!d.nextCursor));
            const fresh = await loadFromSupabase(cutDate);
            if (fresh && fresh.length > 0) setTxs(fresh);
            return;
          }
        } catch (error) {
          logger.error('SYS_ERROR', 'failed continuing account ingest', error);
        }
      }
      const res = await fetchWarera('transaction.getPaginatedTransactions', {
        userId,
        limit: PER_PAGE,
        cursor: reset ? undefined : (cursor || undefined),
      }, token);
      if (res.success && res.data) {
        let rows = Array.isArray(res.data) ? res.data : (Array.isArray(res.data.items) ? res.data.items : []);
        // Batas periode dihitung dari halaman UTAMA saja (donasi-merge di bawah
        // bisa jauh lebih tua dan tidak boleh menghentikan pagination trade).
        let pageOldest = Infinity;
        for (const r of rows) {
          const t = new Date(r.createdAt || 0).getTime();
          if (Number.isFinite(t)) pageOldest = Math.min(pageOldest, t);
        }
        // Donasi tenggelam di ribuan trade terbaru → tarik pakai filter
        // transactionType sekalian (digabung, dedupe by _id). Filter periode
        // tetap berlaku di bawah via createdAt.
        if (reset) {
          try {
            const don = await fetchWarera('transaction.getPaginatedTransactions', {
              userId, limit: PER_PAGE, transactionType: 'donation',
            }, token);
            const drows = Array.isArray((don as any)?.data)
              ? (don as any).data
              : (Array.isArray((don as any)?.data?.items) ? (don as any).data.items : []);
            if (drows.length > 0) {
              const seen = new Set(rows.map((r: any) => r._id || r.id));
              rows = [...rows, ...drows.filter((r: any) => !seen.has(r._id || r.id))];
            }
          } catch { /* donasi opsional, jangan gagalkan load utama */ }
        }
        const nextCursor = res.data?.nextCursor ?? null;
        // Batas tarikan: halaman utama lebih tua dari cutoff -> stop.
        // (Donasi-merge dikecualikan — umurnya tidak mewakili progres paging.)
        let more = res.data?.hasMore ?? Boolean(nextCursor);
        let cur: string | null = nextCursor;
        if (cut > 0 && pageOldest !== Infinity && pageOldest <= cut) {
          more = false;
          cur = null;
        }
        setTxs((prev) => {
          if (reset) return rows;
          // Dedupe (pengaman auto-load): jangan gandakan tx yang sudah ada.
          const seen = new Set(prev.map((r: any) => r._id || r.id));
          return [...prev, ...rows.filter((r: any) => !seen.has(r._id || r.id))];
        });
        setCursor(cur);
        setHasMore(more);
      } else {
        if (reset) setTxs([]);
        setHasMore(false);
      }
    } catch {
      setHasMore(false);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (userId) {
      setTxs([]); setCursor(null); setIngestCursor(null); setHasMore(true);
      loadTx(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  // Auto load-more SEMUA periode: narik halaman berikut otomatis sampai
  // cakupan periode terpenuhi (Semua = sampai lengkap). Berhenti bila cursor macet.
  // Tx tertua yang sudah termuat — HANYA tipe trading/itemMarket (stream yang
  // di-page). Donasi/tipe lain umurnya acak dan tidak boleh jadi patokan cakupan.
  const oldestTx = useMemo(() => {
    let m = 0;
    for (const t of txs) {
      const tt = String(t?.transactionType || '');
      if (tt !== 'trading' && tt !== 'itemMarket') continue;
      const x = new Date(t.createdAt || 0).getTime();
      if (Number.isFinite(x) && x > 0 && (m === 0 || x < m)) m = x;
    }
    return m;
  }, [txs]);
  const covered = oldestTx > 0 && oldestTx <= periodCutoff;
  const autoGuard = useRef({ cursor: null as string | null, len: -1 });
  // Cermin nilai terbaru buat interval (hindari closure basi).
  const cutoffRef = useRef(0);
  cutoffRef.current = periodCutoff;
  const loadingRef = useRef(false);
  useEffect(() => {
    loadingRef.current = loading;
  }, [loading]);
  useEffect(() => {
    if (!hasMore || loading) return;
    if (covered) return;
    const cur = (cursor ?? ingestCursor ?? null) as string | null;
    if (txs.length === autoGuard.current.len && cur === autoGuard.current.cursor) return;
    autoGuard.current = { cursor: cur, len: txs.length };
    loadTx(txs.length === 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, hasMore, txs.length, loading, cursor, ingestCursor, covered]);

  // Cakupan belum memenuhi jendela dua sisi (lebih tua ATAU basi >10 mnt):
  // reset delta (murah bila Supabase hangat) agar/autolanjut mengisi.
  useEffect(() => {
    if (!userId || txs.length === 0) return;
    const needOlder = oldestTx > 0 && oldestTx > periodCutoff;
    let newest = 0;
    for (const t of txs) {
      const x = new Date(t.createdAt || 0).getTime();
      if (Number.isFinite(x) && x > newest) newest = x;
    }
    const needNewer = newest > 0 && newest < Date.now() - 10 * 60000;
    if (needOlder || needNewer) {
      setCursor(null); setIngestCursor(null); setHasMore(true);
      loadTx(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period]);

  // Refresh ringan 60 dtk: delta-ingest 5 halaman + baca ulang bila ada yang baru.
  // Biar mutasi ledger ikut update tanpa refresh manual.
  useEffect(() => {
    if (!userId) return;
    const t = setInterval(async () => {
      if (loadingRef.current || document.hidden) return;
      try {
        const cut = cutoffRef.current;
        const result = await getAccountIngest<{ newRows?: number }>(userId, {
          pages: 5,
          stopAt: cut > 0 ? cut : undefined,
        });
        if (!result.success) {
          logger.warn('API_REQUEST', 'account refresh ingest failed', result.details);
          return;
        }
        if ((result.data.newRows || 0) > 0) {
          const from = cut > 0 ? new Date(cut).toISOString().slice(0, 10) : undefined;
          const fresh = await loadFromSupabase(from);
          if (fresh && fresh.length > 0) setTxs(fresh);
        }
      } catch (error) {
        logger.warn('SYS_ERROR', 'account refresh tick failed', error);
      }
    }, 60000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  // Filter periode: [cutoff, sekarang]. Semua mode berbatas + live.
  const periodTx = useMemo(() => {
    const cut = periodCutoff;
    const end = periodEndUTC;
    return txs.filter((t) => {
      const x = new Date(t.createdAt).getTime();
      if (!Number.isFinite(x)) return false;
      if (x < cut) return false;
      if (end > 0 && x >= end) return false;
      return true;
    });
  }, [txs, period, periodCutoff, periodEndUTC]);

  // Tab Akun = transaksi PRIBADI saja (tanpa penanda negara).
  // Trade atas nama negara masuk tab Tracking.
  const scopedTx = useMemo(() => {
    if (!userId) return periodTx;
    return periodTx.filter((t) => ownership(t, userId) === 'personal');
  }, [periodTx, userId]);

  // Ringkasan trade + arus kas per kategori (dari periode aktif).
  const summary = useMemo(() => {
    if (!userId) return null;
    let buy = 0, sell = 0, gearSell = 0, buyQty = 0, sellQty = 0, buyTx = 0, sellTx = 0;
    const cats: Record<string, { label: string; in: number; out: number; n: number }> = {};
    const perItem: Record<string, { code: string; buyQty: number; sellQty: number; buy: number; sell: number; n: number }> = {};
    const perDay: Record<string, { buy: number; sell: number }> = {};
    for (const tx of scopedTx) {
      const m = moneyOf(tx);
      const { cat, label, dir } = categorize(tx, userId);
      if (!cats[cat]) cats[cat] = { label, in: 0, out: 0, n: 0 };
      cats[cat].n += 1;
      if (dir === 'in') cats[cat].in += m;
      else if (dir === 'out') cats[cat].out += m;
      const t = String(tx?.transactionType || '');
      const qty = Number(tx?.quantity || 0) || 0;
      if (t === 'trading' || t === 'itemMarket') {
        if (tx?.buyerId === userId) { buy += m; buyQty += qty; buyTx += 1; }
        if (tx?.sellerId === userId) { sell += m; sellQty += qty; sellTx += 1; if (isGearItem(tx?.itemCode)) gearSell += m; }
        const code = tx?.itemCode || 'unknown';
        if (!perItem[code]) perItem[code] = { code, buyQty: 0, sellQty: 0, buy: 0, sell: 0, n: 0 };
        const it = perItem[code];
        it.n += 1;
        if (tx?.buyerId === userId) { it.buy += m; it.buyQty += qty; }
        if (tx?.sellerId === userId) { it.sell += m; it.sellQty += qty; }
      }
      const dk = dayKey(tx.createdAt);
      if (dk) {
        if (!perDay[dk]) perDay[dk] = { buy: 0, sell: 0 };
        if (tx?.buyerId === userId && (t === 'trading' || t === 'itemMarket')) perDay[dk].buy += m;
        if (tx?.sellerId === userId && (t === 'trading' || t === 'itemMarket')) perDay[dk].sell += m;
      }
    }
    return { buy, sell, gearSell, buyQty, sellQty, buyTx, sellTx, cats, perItem, perDay };
  }, [scopedTx, userId]);

  // Share vs volume negara (periode sama) — dari trading_tx yg sudah diatribusikan.
  useEffect(() => {
    const cid = profile?.countryId;
    if (!cid || !summary) { setCountryVol(null); return; }
    const days = periodDays;
    // API baru pakai weekStart (Senin UTC). Hitung Senin dari periodeCutoff
    const ref = periodCutoff > 0 ? new Date(periodCutoff) : new Date();
    const diff = (ref.getUTCDay() + 6) % 7;
    const monday = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), ref.getUTCDate() - diff));
    const weekStart = monday.toISOString().slice(0, 10);
    setCountryVolLoading(true);
    (async () => {
      const result = await getTradingTxs<{ txs?: any[] }>(cid, weekStart);
      if (!result.success) {
        logger.warn('API_REQUEST', 'load country trading volume failed', result.details);
        setCountryVol(null);
        return;
      }

      const list = Array.isArray(result.data.txs) ? result.data.txs : [];
      let vol = 0;
      for (const t of list) {
        const m = Number(t?.money || 0);
        const q = Number(t?.quantity || 0);
        if (m > 0 && q > 0) vol += m;
      }
      setCountryVol(vol > 0 ? vol : null);
    })().catch((error) => {
      logger.error('SYS_ERROR', 'failed loading country trading volume', error);
      setCountryVol(null);
    }).finally(() => setCountryVolLoading(false));
  }, [profile?.countryId, period, summary !== null]);

  // Tx yang diteruskan ke ledger (filter kepemilikan + arah + kategori).
  const visibleTx = useMemo(() => {
    if (!userId) return scopedTx;
    return scopedTx.filter((tx) => {
      const { cat, dir } = categorize(tx, userId);
      // Filter khusus: hanya jual GEAR yang kena pajak market.
      if (catFilter === 'gear-tax') {
        const t = String(tx?.transactionType || '');
        if (t !== 'trading' && t !== 'itemMarket') return false;
        if (tx?.sellerId !== userId) return false;
        return isGearItem(tx?.itemCode);
      }
      if (catFilter && cat !== catFilter) return false;
      if (dirFilter === 'buy') {
        const t = String(tx?.transactionType || '');
        return (t === 'trading' || t === 'itemMarket') && tx?.buyerId === userId;
      }
      if (dirFilter === 'sell') {
        const t = String(tx?.transactionType || '');
        return (t === 'trading' || t === 'itemMarket') && tx?.sellerId === userId;
      }
      if (dirFilter === 'other') {
        const t = String(tx?.transactionType || '');
        return t !== 'trading' && t !== 'itemMarket' && t !== 'wage';
      }
      return true;
    });
  }, [scopedTx, dirFilter, catFilter, userId]);

  // Search player — dipakai di cabang kosong maupun isi.
  const renderSearch = () => (
    <div className="relative">
      <div className="flex items-center gap-1.5">
        <input
          value={searchQ}
          onChange={(e) => setSearchQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') doSearchPlayer(); if (e.key === 'Escape') setSearchResults([]); }}
          placeholder="Username Player"
          className="flex-1 min-w-0 bg-[#08090C] border border-slate-800/50 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 outline-none focus:border-emerald-500"
        />
        <button
          onClick={() => doSearchPlayer(true)}
          disabled={searching || !searchQ.trim()}
          className="text-[11px] font-bold px-3 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 cursor-pointer disabled:opacity-50 shrink-0"
        >
          {searching ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : 'Cari'}
        </button>
        {isSearchResult && onClearSearch && (
          <button
              onClick={() => { setSearchResults([]); setSearchQ(''); setNoResult(false); onClearSearch(); }}
            className="text-[11px] font-bold px-3 py-1.5 rounded-lg bg-slate-800 text-slate-300 border border-slate-700 cursor-pointer shrink-0"
          >
            ✕ Tutup
          </button>
        )}
      </div>
      {searchResults.length > 0 && (
        <div className="absolute top-full left-0 right-0 z-20 mt-1 border border-slate-700 rounded-lg overflow-hidden divide-y divide-slate-800/40 bg-[#0C0D13] shadow-2xl max-h-64 overflow-y-auto">
          {searchResults.map((s) => (
            <button
              key={s.id}
                onClick={() => { setSearchResults([]); setSearchQ(''); setNoResult(false); onSelectPlayer?.(s.id); }}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 hover:bg-slate-800/40 text-left cursor-pointer"
            >
                {s.avatar ? (
                  <img src={s.avatar} alt="" loading="lazy" decoding="async" className="w-6 h-6 rounded-full object-cover border border-slate-700 shrink-0" />
              ) : (
                <div className="w-6 h-6 rounded-full bg-slate-800 flex items-center justify-center text-[10px] font-bold text-slate-400 shrink-0">
                  {s.name.charAt(0).toUpperCase()}
                </div>
              )}
              <span className="text-xs font-bold text-slate-200 truncate">{s.name}</span>
            </button>
          ))}
        </div>
      )}
      {autoBusy && searchResults.length === 0 && searchQ.trim() && (
        <div className="absolute top-full left-0 right-0 z-20 mt-1 border border-slate-800/50 rounded-lg bg-[#0C0D13] px-2.5 py-2 text-[11px] text-slate-500">
          Mencari…
        </div>
      )}
      {!autoBusy && !searching && noResult && searchResults.length === 0 && searchQ.trim() && (
        <div className="absolute top-full left-0 right-0 z-20 mt-1 border border-slate-800/50 rounded-lg bg-[#0C0D13] px-2.5 py-2 text-[11px] text-slate-500">
          Tidak ada player cocok “{searchQ.trim()}”. Coba kata kunci lain (min. 3 huruf).
        </div>
      )}
    </div>
  );

  if (!userId) {
    return (
      <div className="bg-[#10121A]/80 backdrop-blur-md border border-slate-800/50 rounded-xl p-3 md:p-4 text-slate-100 shadow-xl space-y-4">
        {renderSearch()}
        <div className="border border-dashed border-slate-800/50 rounded-xl p-8 text-center">
          <UserIcon className="w-10 h-10 text-slate-600 mx-auto mb-2.5" />
          <h3 className="text-sm font-bold text-slate-300">Cari player untuk melihat akunnya</h3>
          <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
            Ringkasan trade, arus kas, dan riwayat transaksi per akun. Player yang baru pertama dibuka butuh backfill dulu.
          </p>
        </div>
      </div>
    );
  }

  const myTrade = (summary?.buy || 0) + (summary?.sell || 0);
  const share = countryVol && myTrade > 0 ? (myTrade / countryVol) * 100 : null;

  // FIFO realized ala TrackingPanel — BELI DAN JUAL harus dalam jendela yang sama.
  // Barang raw bisa kemakan produksi, jadi lot lama tidak valid buat flip.
  // Jual dari stok luar jendela diabaikan (tidak masuk tabel).
  const fifo = useMemo(() => {
    if (!userId) return { flips: [] as Flip[], realized: 0 };
    const trades = scopedTx
      .filter((tx) => {
        const t = String(tx?.transactionType || '');
        if (t !== 'trading' && t !== 'itemMarket') return false;
        const qty = Number(tx?.quantity || 0);
        const m = moneyOf(tx);
        if (!(qty > 0) || !(m > 0)) return false;
        const time = new Date(tx.createdAt).getTime();
        if (!Number.isFinite(time)) return false;
        return tx?.buyerId === userId || tx?.sellerId === userId;
      })
      .map((tx, i) => ({
        _id: String(tx._id || tx.id || i),
        itemCode: String(tx?.itemCode || ''),
        side: (tx?.buyerId === userId ? 'buy' : 'sell') as 'buy' | 'sell',
        quantity: Number(tx?.quantity || 0),
        unitPrice: moneyOf(tx) / (Number(tx?.quantity || 1)),
        time: new Date(tx.createdAt).getTime(),
        counterpartyName: '',
      }))
      .sort((a, b) => a.time - b.time);
    if (trades.length === 0) return { flips: [] as Flip[], realized: 0 };
    const r = computeFifo(trades);
    return { flips: r.flips, realized: r.realizedProfit };
  }, [scopedTx, userId]);

  // Realized bersih pajak: tiap flip GEAR dipotong 1% dari nilai jualnya.
  // Komoditas (oil/fish/…) tidak kena pajak. Hanya flip yang beli & jualnya
  // sama-sama dalam jendela (tanpa lookback lot lama).
  const fifoNet = useMemo(() => fifo.flips.map((f) => {
    const taxable = isGearItem(f.itemCode) ? f.sellUnitPrice * f.sellQty * marketTaxRate : 0;
    return { ...f, tax: taxable, net: f.profit - taxable };
  }), [fifo.flips, marketTaxRate]);
  const fifoTaxTotal = useMemo(() => fifoNet.reduce((s, f) => s + f.tax, 0), [fifoNet]);
  const fifoRealizedNet = useMemo(() => fifoNet.reduce((s, f) => s + f.net, 0), [fifoNet]);
  const fifoWinRate = fifoNet.length === 0
    ? 0
    : (fifoNet.filter((f) => f.net > 0).length / fifoNet.length) * 100;
  const fifoGross = useMemo(() => {
    let win = 0, loss = 0, winCount = 0, lossCount = 0;
    for (const f of fifoNet) {
      if (f.net > 0) { win += f.net; winCount++; }
      else if (f.net < 0) { loss += -f.net; lossCount++; }
    }
    return { win, loss, winCount, lossCount };
  }, [fifoNet]);
  // Profit FIFO bersih per item (untuk kolom Profit di tabel Per Item).
  const fifoProfitByItem = useMemo(() => {
    const m = new Map<string, number>();
    for (const f of fifoNet) {
      const k = String(f.itemCode || '').toLowerCase();
      m.set(k, (m.get(k) || 0) + f.net);
    }
    return m;
  }, [fifoNet]);
  const countryName = profile?.countryId ? (countryMap[profile.countryId]?.name || null) : null;
  const catRows = summary ? Object.entries(summary.cats).sort((a, b) => (b[1].in + b[1].out) - (a[1].in + a[1].out)) : [];
  const itemRows = summary ? Object.values(summary.perItem).sort((a, b) => (b.buy + b.sell) - (a.buy + a.sell)).slice(0, 15) : [];

  return (
    <div className="bg-[#10121A]/80 backdrop-blur-md border border-slate-800/50 rounded-xl p-3 md:p-4 text-slate-100 shadow-xl space-y-4">
      {renderSearch()}
      {/* PROFIL + PERIODE */}
      <div className="flex items-center justify-between gap-3 flex-wrap border-b border-slate-800/25 pb-3">
        <div className="flex items-center gap-2.5">
          {profile?.avatarUrl ? (
            <img src={profile.avatarUrl} alt="" loading="lazy" decoding="async" className="w-9 h-9 rounded-full border border-emerald-500/20 object-cover" />
          ) : (
            <div className="w-9 h-9 rounded-full bg-emerald-500/20 flex items-center justify-center text-emerald-400 font-bold">
              {(profile?.username || '?').charAt(0).toUpperCase()}
            </div>
          )}
          <div>
            <h3 className="text-sm font-bold text-white">{profile?.username || 'Akun Saya'}</h3>
            <p className="text-[10px] text-slate-500">
              {countryName || '—'} · {txs.length} tx termuat{hasMore ? '+' : ''}
            </p>
            {wealth && typeof wealth === 'object' && (
              <p className="text-[10px] font-mono text-slate-400 mt-0.5">
                Total <span className="text-emerald-400 font-black">{formatMoneyK(Number(wealth.total) || 0)}</span>
                {wealthDelta !== null && (
                  <span className={`font-bold ${wealthDelta >= 0 ? 'text-emerald-400' : 'text-rose-400'}`} title={wealthPrevDay ? `vs snapshot ${wealthPrevDay}` : ''}>
                    {' '}{wealthDelta >= 0 ? '▲' : '▼'}{Math.abs(wealthDelta) >= 10 ? Math.abs(wealthDelta).toFixed(0) : Math.abs(wealthDelta).toFixed(1)}%
                  </span>
                )}
                {(typeof wealth.money === 'number' || typeof wealth.companies === 'number' || typeof wealth.items === 'number' || typeof wealth.equipments === 'number' || typeof wealth.weapons === 'number') && (
                  <span className="text-slate-500">
                    {' '}· Cash {formatMoneyK(Number(wealth.money) || 0)}
                    {' '}· Co {formatMoneyK(Number(wealth.companies) || 0)}
                    {' '}· Item {formatMoneyK(Number(wealth.items) || 0)}
                    {' '}· Eq {formatMoneyK(Number(wealth.equipments) || 0)}
                    {' '}· Wpn {formatMoneyK(Number(wealth.weapons) || 0)}
                  </span>
                )}
              </p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {(['1d', '7d', '30d', 'today'] as PeriodKey[]).map((p) => (
            <button
              key={p}
              onClick={() => setPeriod(p)}
              className={`text-[10px] font-bold px-2.5 py-1 rounded-md transition cursor-pointer ${period === p ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30' : 'text-slate-500 hover:text-slate-300 border border-transparent'}`}
            >
              {p === '1d' ? '1 Hari' : p === '7d' ? '7 Hari' : p === '30d' ? '30 Hari' : 'Berjalan'}
            </button>
          ))}
          {periodRangeLabel && (
            <span className="text-[10px] font-mono text-slate-500 whitespace-nowrap" title="Rentang kalender UTC (hari penuh)">
              {periodRangeLabel}
            </span>
          )}
          <button onClick={() => loadTx(true)} disabled={loading} className="flex items-center gap-1 text-slate-400 hover:text-white text-xs px-2 py-1 cursor-pointer disabled:opacity-50">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* STATUS LOADING di dalam konten */}
      {loading && txs.length === 0 && (
        <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl p-8 flex flex-col items-center gap-2 text-center">
          <RefreshCw className="w-6 h-6 animate-spin text-emerald-400" />
          <div className="text-xs font-bold text-slate-200">Memuat riwayat transaksi…</div>
          <div className="text-[10px] text-slate-500">Menarik data dari API (akun lama bisa beberapa menit)</div>
        </div>
      )}
      {loading && txs.length > 0 && (
        <div className="flex items-center gap-2 text-[10px] text-sky-400/90 bg-sky-500/5 border border-sky-500/20 rounded-lg px-2.5 py-1.5">
          <RefreshCw className="w-3 h-3 animate-spin shrink-0" />
          <span>Memuat transaksi baru… angka di bawah bisa bertambah.</span>
        </div>
      )}
      {/* Peringatan: riwayat belum lengkap (backfill/auto-load masih jalan). */}
      {hasMore && txs.length > 0 && (
        <div className="flex items-center gap-2 text-[10px] text-amber-400/90 bg-amber-500/5 border border-amber-500/20 rounded-lg px-2.5 py-1.5">
          <span className="shrink-0">⚠️</span>
          <span>Riwayat belum lengkap ({txs.length} tx termuat+) Sabar.</span>
        </div>
      )}

      {/* RINGKASAN — layout sama kayak P&L Trading negara */}
      <div className="grid grid-cols-3 gap-2.5">
        <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl p-3">
          <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
            <Wallet className="w-3 h-3" /> Belanja
          </div>
          <div className="text-lg font-black font-mono text-rose-400 flex items-center gap-1 mt-1">
            {formatMoneyK(summary?.buy || 0)} <CurrencyIcon className="w-3.5 h-3.5" />
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">{(summary?.buyTx || 0).toLocaleString('id-ID')}× beli</div>
        </div>
        <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl p-3">
          <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
            <TrendingUp className="w-3 h-3" /> Pendapatan
          </div>
          <div className="text-lg font-black font-mono text-emerald-400 flex items-center gap-1 mt-1">
            {formatMoneyK(summary?.sell || 0)} <CurrencyIcon className="w-3.5 h-3.5" />
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">{(summary?.sellTx || 0).toLocaleString('id-ID')}× jual</div>
        </div>
        <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl p-3">
          <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
            <Package className="w-3 h-3" /> Net
          </div>
          <div className={`text-lg font-black font-mono mt-1 flex items-center gap-1 ${((summary?.sell || 0) - (summary?.buy || 0)) >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
            {((summary?.sell || 0) - (summary?.buy || 0)) >= 0 ? '+' : ''}{formatMoneyK((summary?.sell || 0) - (summary?.buy || 0))} <CurrencyIcon className="w-3.5 h-3.5" />
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">
            {((summary?.sell || 0) - (summary?.buy || 0)) >= 0 ? 'surplus' : 'defisit'}
            {countryVolLoading ? '' : share !== null ? ` · share ${share >= 10 ? share.toFixed(0) : share.toFixed(1)}% vs ${countryName || 'negara'}` : ''}
          </div>
        </div>
      </div>

      {/* REALIZED FIFO (yang sudah laku) — sama kayak Tracking */}
      <section>
        <div className="bg-[#12141C] border border-emerald-500/25 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Net Profit · Realized FIFO</div>
            <div className={`text-xl font-black font-mono mt-0.5 ${fifoRealizedNet >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
              {fifoRealizedNet >= 0 ? '+' : ''}{fmtCoins(fifoRealizedNet)}
            </div>
            <div className="text-[9px] font-mono text-slate-500 mt-0.5">
              gross {fmtCoins(fifoRealizedNet + fifoTaxTotal)} − pajak {fmtCoins(fifoTaxTotal)}
            </div>
          </div>
          <div className="text-right text-[11px] font-mono space-y-0.5">
            <div className="text-slate-400">{fifoNet.length} flip · win {fifoWinRate.toFixed(0)}%</div>
            <div className="text-slate-500">
              <span className="text-emerald-400/80">+{fmtCoins(fifoGross.win)} ({fifoGross.winCount})</span>
              {' · '}
              <span className="text-rose-400/80">−{fmtCoins(fifoGross.loss)} ({fifoGross.lossCount})</span>
            </div>
          </div>
        </div>
        {fifoNet.length > 0 && (
          <div className="mt-2">
            <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">Flip selesai (FIFO)</div>
            <div className="overflow-x-auto max-h-44 overflow-y-auto rounded-xl border border-slate-800/50">
              <table className="w-full text-left text-[11px] min-w-0">
                <thead className="sticky top-0 bg-[#12141C]">
                  <tr className="text-[9px] uppercase tracking-wider text-slate-500 border-b border-slate-800/25">
                    <th className="px-2 py-1.5 font-bold">Item</th>
                    <th className="px-2 py-1.5 font-bold text-right">Flip</th>
                    <th className="px-2 py-1.5 font-bold text-right">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {(() => {
                    const byItem = new Map<string, { net: number; n: number }>();
                    for (const f of fifoNet) {
                      let e = byItem.get(f.itemCode);
                      if (!e) { e = { net: 0, n: 0 }; byItem.set(f.itemCode, e); }
                      e.net += f.net; e.n += 1;
                    }
                    return [...byItem.entries()].sort((a, b) => b[1].net - a[1].net).map(([code, e]) => {
                      const nm = (GAME_ITEMS[code] || GAME_ITEMS[code.toLowerCase()])?.name || code;
                      return (
                        <tr key={code} className="border-b border-slate-800/25 hover:bg-slate-800/20">
                          <td className="px-2 py-1.5">
                            <div className="flex items-center gap-1.5">
                              <ItemIcon itemCode={code} size="sm" className="w-5 h-5 object-contain shrink-0" />
                              <span className="font-semibold text-slate-200 truncate max-w-[110px]" title={nm}>{nm}</span>
                            </div>
                          </td>
                          <td className="px-2 py-1.5 text-right font-mono text-slate-400 whitespace-nowrap">{e.n}×</td>
                          <td className={`px-2 py-1.5 text-right font-mono font-bold whitespace-nowrap ${e.net >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {e.net >= 0 ? '+' : ''}{fmtCoins(e.net)}
                          </td>
                        </tr>
                      );
                    });
                  })()}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* ARUS KAS — 1 bar ringkasan, klik buat buka rincian */}
      <section>
        <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
          Arus Kas · Uang Masuk vs Keluar {catFilter && <button onClick={() => setCatFilter(null)} className="ml-2 text-[9px] text-amber-400 underline cursor-pointer">reset filter</button>}
        </div>
        {(() => {
          const totIn = catRows.reduce((s, [, c]) => s + c.in, 0);
          const totOut = catRows.reduce((s, [, c]) => s + c.out, 0);
          const tot = totIn + totOut;
          const inPct = tot > 0 ? (totIn / tot) * 100 : 50;
          return (
            <button
              onClick={() => setCashOpen((v) => !v)}
              className="w-full text-left border border-slate-800/50 bg-[#07080C] hover:border-slate-700 rounded-lg px-2.5 py-1.5 transition cursor-pointer"
            >
              <div className="flex items-center justify-between text-[11px] mb-1">
                <span className="font-bold text-slate-200">
                  {cashOpen ? '▾' : '▸'} Total ({catRows.reduce((s, [, c]) => s + c.n, 0)} tx)
                </span>
                <span className="font-mono text-[10px]">
                  <span className="text-emerald-400">+{fmtCompact(totIn)}</span>
                  <span className="text-slate-600"> / </span>
                  <span className="text-rose-400">−{fmtCompact(totOut)}</span>
                </span>
              </div>
              <div className="h-1.5 rounded-full overflow-hidden flex bg-[#0A0C10]">
                <div className="bg-emerald-500/80" style={{ width: `${inPct}%` }} />
                <div className="bg-rose-500/80" style={{ width: `${100 - inPct}%` }} />
              </div>
            </button>
          );
        })()}
        {cashOpen && (
          <div className="space-y-1 mt-1">
            {catRows.length === 0 && !(summary && summary.gearSell > 0) && (
              <div className="text-[11px] text-slate-600">Belum ada data pada periode ini.</div>
            )}
            {summary && summary.gearSell > 0 && (
              <button
                onClick={() => setCatFilter((f) => (f === 'gear-tax' ? null : 'gear-tax'))}
                className={`w-full text-left border rounded-lg px-2.5 py-1.5 transition cursor-pointer ${catFilter === 'gear-tax' ? 'border-amber-500/50 bg-amber-500/5' : 'border-amber-500/20 bg-amber-500/5 hover:border-amber-500/40'}`}
                title="Estimasi fix 1% dari jual GEAR periode (weapon/equipment saja, contoh jet 438 → 4,38 ke kas negara). Klik untuk filter ledger ke transaksi gear yang kena pajak."
              >
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="font-bold text-slate-200">Pajak market gear (est {parseFloat((marketTaxRate * 100).toFixed(2))}%)</span>
                  <span className="font-mono text-[10px]">
                    <span className="text-slate-600">+0</span>
                    <span className="text-slate-600"> / </span>
                    <span className="text-rose-400">−{fmtCompact(summary.gearSell * marketTaxRate)}</span>
                  </span>
                </div>
                <div className="h-1.5 rounded-full overflow-hidden flex bg-[#0A0C10]">
                  <div className="bg-rose-500/80" style={{ width: '100%' }} />
                </div>
              </button>
            )}
            {catRows.map(([cat, c]) => {
              const tot = c.in + c.out;
              const inPct = tot > 0 ? (c.in / tot) * 100 : 50;
              return (
                <button
                  key={cat}
                  onClick={() => setCatFilter((f) => (f === cat ? null : cat))}
                  className={`w-full text-left border rounded-lg px-2.5 py-1.5 transition cursor-pointer ${catFilter === cat ? 'border-amber-500/50 bg-amber-500/5' : 'border-slate-800/50 bg-[#07080C] hover:border-slate-700'}`}
                >
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <span className="font-bold text-slate-200">{c.label} <span className="text-slate-600 font-normal">({c.n})</span></span>
                    <span className="font-mono text-[10px]">
                      <span className="text-emerald-400">+{fmtCompact(c.in)}</span>
                      <span className="text-slate-600"> / </span>
                      <span className="text-rose-400">−{fmtCompact(c.out)}</span>
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full overflow-hidden flex bg-[#0A0C10]">
                    <div className="bg-emerald-500/80" style={{ width: `${inPct}%` }} />
                    <div className="bg-rose-500/80" style={{ width: `${100 - inPct}%` }} />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* PER ITEM */}
      {itemRows.length > 0 && (() => {
        const tBuy = itemRows.reduce((s, it) => s + it.buy, 0);
        const tSell = itemRows.reduce((s, it) => s + it.sell, 0);
        return (
          <section>
            <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">Per Item (15 teratas)</div>
            <div className="overflow-x-auto max-h-56 overflow-y-auto rounded-xl border border-slate-800/50">
              <table className="w-full text-left text-[11px] min-w-0">
                <thead className="sticky top-0 bg-[#12141C]">
                  <tr className="text-[9px] uppercase tracking-wider text-slate-500 border-b border-slate-800/25">
                    <th className="px-2 py-1.5 font-bold">Item</th>
                    <th className="px-2 py-1.5 font-bold text-right">Beli</th>
                    <th className="px-2 py-1.5 font-bold text-right">Jual</th>
                    <th className="px-2 py-1.5 font-bold text-right">Net</th>
                    <th className="px-2 py-1.5 font-bold text-right">Profit</th>
                    <th className="px-2 py-1.5 font-bold text-right">Tx</th>
                  </tr>
                </thead>
                <tbody>
                  {itemRows.map((it) => {
                    const net = it.sell - it.buy;
                    const profit = fifoProfitByItem.get(String(it.code || '').toLowerCase());
                    const nm = (GAME_ITEMS[it.code] || GAME_ITEMS[it.code.toLowerCase()])?.name || it.code;
                    return (
                      <tr key={it.code} className="border-b border-slate-800/25 hover:bg-slate-800/20">
                        <td className="px-2 py-1.5 font-bold text-slate-200 truncate max-w-[130px]" title={it.code}>{nm}</td>
                        <td className="px-2 py-1.5 text-right font-mono text-rose-400 whitespace-nowrap">{fmtCompact(it.buy)}</td>
                        <td className="px-2 py-1.5 text-right font-mono text-emerald-400 whitespace-nowrap">{fmtCompact(it.sell)}</td>
                        <td className={`px-2 py-1.5 text-right font-mono font-bold whitespace-nowrap ${net >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{fmtCompact(net)}</td>
                        <td className={`px-2 py-1.5 text-right font-mono font-bold whitespace-nowrap ${profit === undefined ? 'text-slate-600' : profit >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                          {profit === undefined ? '—' : `${profit >= 0 ? '+' : ''}${fmtCompact(profit)}`}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono text-slate-500 whitespace-nowrap">{it.n}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="sticky bottom-0 bg-[#12141C]">
                  <tr className="text-[11px] border-t border-slate-800/25">
                    <td className="px-2 py-1.5 font-bold text-slate-400">Total</td>
                    <td className="px-2 py-1.5 text-right font-mono font-bold text-rose-400 whitespace-nowrap">{fmtCompact(tBuy)}</td>
                    <td className="px-2 py-1.5 text-right font-mono font-bold text-emerald-400 whitespace-nowrap">{fmtCompact(tSell)}</td>
                    <td className={`px-2 py-1.5 text-right font-mono font-black whitespace-nowrap ${tSell - tBuy >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{fmtCompact(tSell - tBuy)}</td>
                    <td className={`px-2 py-1.5 text-right font-mono font-black whitespace-nowrap ${fifoRealizedNet >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{fifoRealizedNet >= 0 ? '+' : ''}{fmtCompact(fifoRealizedNet)}</td>
                    <td className="px-2 py-1.5 text-right font-mono text-slate-500 whitespace-nowrap">{itemRows.reduce((s, it) => s + it.n, 0)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>
        );
      })()}

      {/* ANTRIAN ORDER terbuka (hanya tampil bila ada) */}
      {(userOrders && (userOrders.buys.length > 0 || userOrders.sells.length > 0)) && (() => {
        const fmtID = (v: number) => Number(v || 0).toLocaleString('id-ID', { maximumFractionDigits: 4 });
        const orderTable = (title: string, rows: { id: string; itemCode: string; price: number; quantity: number }[], color: string) => (
          <div className="border border-slate-800/50 rounded-xl overflow-hidden bg-[#07080C]">
            <div className="px-2.5 py-1.5 border-b border-slate-800/25 bg-slate-900/30 text-[9px] font-black uppercase tracking-wider">
              <span className={color}>{title}</span>
              <span className="text-slate-600 font-bold"> · {rows.length}</span>
            </div>
            <div className="grid grid-cols-3 px-2 py-1 border-b border-slate-800/25 text-[7.5px] uppercase tracking-wider font-bold text-slate-600">
              <div>Item</div><div className="text-right">Harga/U</div><div className="text-right">Qty</div>
            </div>
            <div className="divide-y divide-slate-800/30 max-h-44 overflow-y-auto">
                {rows.map((o) => {
                  const nm = (GAME_ITEMS[o.itemCode] || GAME_ITEMS[o.itemCode.toLowerCase()])?.name || o.itemCode;
                  const mu = String((o as any)?.mu || '');
                  const attrCid = String((o as any)?.country || '');
                  const attrInfo = attrCid ? countryMap[attrCid] : null;
                  return (
                    <div key={o.id} className="grid grid-cols-3 px-2 py-1 items-center hover:bg-slate-900/30">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <ItemIcon itemCode={o.itemCode} size="sm" className="w-5 h-5 object-contain shrink-0" />
                          <span className="text-[10px] font-bold text-slate-200 truncate" title={nm}>{nm}</span>
                        </div>
                        {mu ? (
                          <div className="text-[8px] font-bold text-amber-400/90 truncate pl-6" title={`MU ${mu}`}>
                            MU {mu.slice(0, 6)}…
                          </div>
                        ) : attrInfo?.name ? (
                          (() => {
                            const iso = isoForCountry(attrInfo.code, attrInfo.name);
                            return (
                              <div className="text-[8px] text-slate-500 truncate pl-6 flex items-center gap-1" title={`Order negara: ${attrInfo.name}`}>
                                {iso ? <img src={flagImgUrl(iso)} alt="" loading="lazy" className="w-3 h-2.5 object-cover rounded-[2px] shrink-0" /> : null}
                                <span className="truncate">{attrInfo.name}</span>
                              </div>
                            );
                          })()
                        ) : null}
                      </div>
                      <div className="text-right text-[10px] font-mono text-slate-300">{fmtID(o.price)}</div>
                      <div className="text-right text-[10px] font-mono text-slate-400">{fmtID(o.quantity)}</div>
                    </div>
                  );
                })}
            </div>
          </div>
        );
        return (
          <section className="space-y-2">
            <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Antrian Order</div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl p-3">
                <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Buy Orders Total</div>
                <div className="text-lg font-black font-mono text-sky-400 mt-0.5">{fmtID(userOrders.buyTotal)}</div>
              </div>
              <div className="bg-[#12141C] border border-slate-800/50 rounded-2xl p-3">
                <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Sell Orders Total</div>
                <div className="text-lg font-black font-mono text-slate-200 mt-0.5 text-right">{fmtID(userOrders.sellTotal)}</div>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {orderTable('Buy Order', userOrders.buys, 'text-sky-400')}
              {orderTable('Sell Order', userOrders.sells, 'text-rose-400')}
            </div>
          </section>
        );
      })()}

      {/* FILTER ARAH + DETAIL LEDGER */}
      <section className="space-y-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          <Wallet className="w-3.5 h-3.5 text-slate-500" />
          <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Detail Transaksi</span>
          <div className="flex gap-1 ml-1">
            {([['all', 'Semua'], ['buy', 'Beli'], ['sell', 'Jual'], ['other', 'Lainnya']] as [DirFilter, string][]).map(([v, label]) => (
              <button
                key={v}
                onClick={() => setDirFilter(v)}
                className={`text-[10px] font-bold px-2 py-0.5 rounded transition cursor-pointer ${dirFilter === v ? 'bg-slate-800 text-white border border-slate-700' : 'text-slate-500 hover:text-slate-300'}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <TransactionLedger
          transactions={visibleTx}
          userId={userId || ''}
          filterActive={dirFilter !== 'all' || !!catFilter}
          period={period}
          onPeriodChange={setPeriod}
        />
        {loading && visibleTx.length === 0 && (
          <div className="border border-slate-800/50 rounded-xl py-6 flex flex-col items-center gap-2 text-center">
            <RefreshCw className="w-5 h-5 animate-spin text-emerald-400" />
            <div className="text-[11px] font-bold text-slate-300">Memuat detail transaksi…</div>
          </div>
        )}
        {loading && visibleTx.length > 0 && (
          <div className="flex items-center justify-center gap-2 text-[10px] text-slate-500 py-1">
            <RefreshCw className="w-3 h-3 animate-spin" />
            <span>Memuat transaksi berikutnya…</span>
          </div>
        )}
        {hasMore && txs.length > 0 && (
          <div className="text-center pt-1">
            <button
              onClick={() => loadTx(false)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 bg-slate-900 border border-slate-800/50 hover:border-slate-700 text-slate-300 font-semibold px-5 py-2 rounded-xl text-xs cursor-pointer disabled:opacity-50"
            >
              {loading ? 'Mengunduh…' : 'Load More History'}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
