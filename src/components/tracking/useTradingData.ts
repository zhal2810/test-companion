import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { computeFifo, type Flip } from '../../utils/fifo';
import { resolveUserNames } from '../../utils/batchUsers';
import {
  getDonations,
  getMarketTax,
  getOpenOrders,
  getTradingPnl,
  getTradingTxs,
  ingestTrading,
} from '../../api/trackerApi';
import { logger } from '../../core/logger';
import { MAX_POLLS, TRUNCATED_ID_RE } from './helpers';
import type { DonationData, OpenOrder, PnlData, TaxData } from './types';

export function useTradingData(countryId: string, weekStart: string) {
  const [donation, setDonation] = useState<DonationData | null>(null);
  const [donLoading, setDonLoading] = useState(true);
  const [donError, setDonError] = useState<string | null>(null);
  const [donorSearch, setDonorSearch] = useState('');

  const [tax, setTax] = useState<TaxData | null>(null);
  const [taxLoading, setTaxLoading] = useState(true);
  const [taxError, setTaxError] = useState<string | null>(null);
  const [ingesting, setIngesting] = useState(false);
  const [pollCount, setPollCount] = useState(0);
  const pollRef = useRef(0);

  const [fifoFlips, setFifoFlips] = useState<Flip[]>([]);
  const [fifoRealized, setFifoRealized] = useState(0);
  const [fifoLoading, setFifoLoading] = useState(false);

  const [openBuys, setOpenBuys] = useState<OpenOrder[]>([]);
  const [openSells, setOpenSells] = useState<OpenOrder[]>([]);
  const [openBuyLocked, setOpenBuyLocked] = useState(0);
  const [openSellExpected, setOpenSellExpected] = useState(0);

  const [pnl, setPnl] = useState<PnlData | null>(null);
  const [pnlLoading, setPnlLoading] = useState(true);
  const [pnlError, setPnlError] = useState<string | null>(null);

  const [donationMonth, setDonationMonth] = useState<DonationData | null>(null);
  const [usernameCache, setUsernameCache] = useState<Record<string, string>>({});
  const [avatarCache, setAvatarCache] = useState<Record<string, string>>({});
  const pendingRef = useRef<Set<string>>(new Set());
  const noAvatarRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setFifoLoading(true);
      try {
        const result = await getTradingTxs<{ txs: any[] }>(countryId, weekStart);
        if (!result.success) {
          logger.warn('API_REQUEST', 'load trading txs failed', result.details);
          return;
        }

        const list = Array.isArray(result.data.txs) ? result.data.txs : [];
        if (!cancelled && list.length >= 0) {
          const r = computeFifo(
            list.map((t: any, i: number) => ({
              _id: String(i),
              itemCode: String(t.item || ''),
              side: t.side === 'sell' ? 'sell' : ('buy' as const),
              quantity: Number(t.qty) || 0,
              unitPrice: Number(t.price) || 0,
              time: new Date(t.at || 0).getTime(),
              counterpartyName: '',
            })),
          );
          setFifoFlips(r.flips);
          setFifoRealized(r.realizedProfit);
        }
      } catch (error) {
        logger.error('SYS_ERROR', 'failed computing FIFO from trading transactions', error);
      } finally {
        if (!cancelled) setFifoLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [countryId, weekStart]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const result = await getOpenOrders<{
          buys?: OpenOrder[];
          sells?: OpenOrder[];
          buyLocked?: number;
          sellExpected?: number;
        }>(countryId);
        if (!result.success) {
          logger.warn('API_REQUEST', 'load open orders failed', result.details);
          return;
        }
        if (!cancelled) {
          setOpenBuys(Array.isArray(result.data.buys) ? result.data.buys : []);
          setOpenSells(Array.isArray(result.data.sells) ? result.data.sells : []);
          setOpenBuyLocked(Number(result.data.buyLocked) || 0);
          setOpenSellExpected(Number(result.data.sellExpected) || 0);
        }
      } catch (error) {
        logger.error('SYS_ERROR', 'failed loading open orders', error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [countryId]);

  const fifoWinRate = useMemo(() => {
    if (fifoFlips.length === 0) return 0;
    return (fifoFlips.filter((f) => f.profit > 0).length / fifoFlips.length) * 100;
  }, [fifoFlips]);

  const fifoGross = useMemo(() => {
    let win = 0;
    let loss = 0;
    let winCount = 0;
    let lossCount = 0;
    for (const f of fifoFlips) {
      if (f.profit > 0) {
        win += f.profit;
        winCount++;
      } else if (f.profit < 0) {
        loss += -f.profit;
        lossCount++;
      }
    }
    return { win, loss, winCount, lossCount };
  }, [fifoFlips]);

  const fifoRecent = useMemo(
    () => [...fifoFlips].sort((a, b) => b.sellTime - a.sellTime).slice(0, 30),
    [fifoFlips],
  );

  const loadPnl = useCallback(
    async (force = false) => {
      setPnlLoading(true);
      setPnlError(null);
      try {
        const result = await getTradingPnl<PnlData>(countryId, weekStart, force);
        if (!result.success) {
          setPnlError(result.error);
          return;
        }
        setPnl(result.data);
      } catch (error) {
        logger.error('SYS_ERROR', 'failed loading trading P&L', error);
        setPnlError('Terjadi kesalahan');
      } finally {
        setPnlLoading(false);
      }
    },
    [countryId, weekStart],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await loadPnl();
      if (cancelled) return;
      try {
        const result = await ingestTrading<{ newRows?: number }>(countryId, weekStart, 5);
        if (!result.success) {
          logger.warn('API_REQUEST', 'trading ingest failed', result.details);
          return;
        }
        if (!cancelled && (result.data.newRows || 0) > 0) await loadPnl();
      } catch (error) {
        logger.error('SYS_ERROR', 'failed ingesting trading transactions', error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [countryId, weekStart, loadPnl]);

  const loadDonations = useCallback(
    async (force = false) => {
      setDonLoading(true);
      setDonError(null);
      try {
        const result = await getDonations<DonationData>(countryId, weekStart, force);
        if (!result.success) {
          setDonError(result.error);
          return;
        }
        setDonation(result.data);

        const monthStart = weekStart.substring(0, 8) + '01';
        const monthResult = await getDonations<DonationData>(countryId, monthStart);
        if (monthResult.success) {
          setDonationMonth(monthResult.data);
        } else {
          logger.warn('API_REQUEST', 'load monthly donations failed', monthResult.details);
        }
      } catch (error) {
        logger.error('SYS_ERROR', 'failed loading donations', error);
        setDonError('Terjadi kesalahan');
      } finally {
        setDonLoading(false);
      }
    },
    [countryId, weekStart],
  );

  useEffect(() => {
    loadDonations();
  }, [loadDonations]);

  const fetchTaxPage = useCallback(
    async (cursor: string | null, week: string, cid: string, force = false) => {
      const result = await getMarketTax<TaxData>(cid, week, { cursor, pages: 25, force });
      if (!result.success) throw new Error(result.error);
      return result.data;
    },
    [],
  );

  const refreshTax = useCallback(() => {
    pollRef.current += 1;
    const runId = pollRef.current;
    setTax(null);
    setTaxLoading(true);
    setTaxError(null);
    setPollCount(0);

    (async () => {
      try {
        let cursor: string | null = null;
        let rounds = 0;
        // eslint-disable-next-line no-constant-condition
        while (true) {
          if (pollRef.current !== runId) return;
          const data = await fetchTaxPage(cursor, weekStart, countryId, rounds === 0);
          if (pollRef.current !== runId) return;
          setTax(data);
          setTaxLoading(false);
          rounds += 1;
          setPollCount(rounds);
          if (data.ingest.done || !data.ingest.nextCursor || rounds >= MAX_POLLS) {
            setIngesting(false);
            return;
          }
          setIngesting(true);
          cursor = data.ingest.nextCursor;
        }
      } catch (error) {
        if (pollRef.current === runId) {
          const message = error instanceof Error ? error.message : 'Terjadi kesalahan';
          logger.error('SYS_ERROR', 'failed polling market tax', error);
          setTaxError(message);
          setTaxLoading(false);
          setIngesting(false);
        }
      }
    })();
  }, [countryId, weekStart, fetchTaxPage]);

  useEffect(() => {
    refreshTax();
    return () => {
      pollRef.current += 1;
    };
  }, [refreshTax]);

  useEffect(() => {
    const ids = new Set<string>();
    const consider = (id: string, name: string, avatar: string) => {
      if (!id) return;
      const needName = !name || TRUNCATED_ID_RE.test(name);
      const needAvatar = !avatar && !noAvatarRef.current.has(id);
      if ((!needName || usernameCache[id]) && (!needAvatar || avatarCache[id])) return;
      if (needName && !usernameCache[id] && pendingRef.current.has(id)) return;
      if (!needName && needAvatar && !avatarCache[id] && pendingRef.current.has(id)) return;
      ids.add(id);
    };
    for (const d of donation?.topDonors || []) consider(d.userId, d.username, d.avatarUrl);
    for (const e of donation?.recent || []) consider(e.donorId, e.donorName, e.donorAvatar);
    for (const s of tax?.topSellers || []) consider(s.sellerId, s.name, s.avatarUrl);
    for (const t of tax?.recent || []) consider(t.sellerId, t.sellerName, t.sellerAvatar);
    for (const p of pnl?.recent || []) consider(p.counterpartyId, p.counterpartyName, '');
    if (ids.size === 0) return;
    ids.forEach((id) => pendingRef.current.add(id));
    (async () => {
      try {
        const merged = await resolveUserNames(Array.from(ids));
        if (Object.keys(merged).length === 0) return;
        const names: Record<string, string> = {};
        const avatars: Record<string, string> = {};
        for (const [id, v] of Object.entries(merged)) {
          if (v.username && !TRUNCATED_ID_RE.test(v.username)) {
            names[id] = v.username;
            if (!v.avatarUrl) noAvatarRef.current.add(id);
          }
          if (v.avatarUrl) avatars[id] = v.avatarUrl;
        }
        const newNames = Object.fromEntries(Object.entries(names).filter(([id, v]) => usernameCache[id] !== v));
        const newAvatars = Object.fromEntries(Object.entries(avatars).filter(([id, v]) => avatarCache[id] !== v));
        if (Object.keys(newNames).length > 0) setUsernameCache((prev) => ({ ...prev, ...newNames }));
        if (Object.keys(newAvatars).length > 0) setAvatarCache((prev) => ({ ...prev, ...newAvatars }));
      } finally {
        ids.forEach((id) => pendingRef.current.delete(id));
      }
    })().catch((error) => {
      logger.error('SYS_ERROR', 'failed resolving donor identities', error);
    });
  }, [donation, tax, pnl, usernameCache, avatarCache]);

  const donorName = useCallback(
    (id: string, fallback: string): string => {
      if (fallback && !TRUNCATED_ID_RE.test(fallback)) return fallback;
      return usernameCache[id] || (id ? id.slice(0, 8) : '—');
    },
    [usernameCache],
  );

  const avatarFor = useCallback(
    (id: string, fallback: string): string => avatarCache[id] || fallback || '',
    [avatarCache],
  );

  const filteredTopDonors = useMemo(() => {
    const q = donorSearch.trim().toLowerCase();
    const list = donation?.topDonors || [];
    if (!q) return list;
    return list.filter((d) => donorName(d.userId, d.username).toLowerCase().includes(q));
  }, [donation, donorSearch, donorName]);

  return {
    donation,
    donLoading,
    donError,
    donorSearch,
    setDonorSearch,
    tax,
    taxLoading,
    taxError,
    ingesting,
    pollCount,
    refreshTax,
    fifoFlips,
    fifoRealized,
    fifoLoading,
    fifoWinRate,
    fifoGross,
    fifoRecent,
    openBuys,
    openSells,
    openBuyLocked,
    openSellExpected,
    pnl,
    pnlLoading,
    pnlError,
    loadPnl,
    donationMonth,
    loadDonations,
    usernameCache,
    avatarCache,
    donorName,
    avatarFor,
    filteredTopDonors,
  };
}
