// src/components/TransactionLedgerContainer.tsx
import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  getPaginatedTransactions,
  getPublicOrdersByOwner,
  type PublicTradingOrders,
} from '../services/warera/transactionService';
import { getAccountTxs } from '../api/trackerApi';
import TransactionLedger, { utcStartOfToday, periodCutoffMs } from './TransactionLedger';
import { RefreshCw } from 'lucide-react';
import { logger } from '../core/logger';

type PeriodKey = '1d' | '7d' | '30d';
type EntityMode = 'personal' | 'mu' | 'country' | 'party';

interface TransactionLedgerContainerProps {
  userId?: string;
  token?: string;
}

export default function TransactionLedgerContainer({ userId, token }: TransactionLedgerContainerProps) {
  const [transactions, setTransactions] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [period, setPeriod] = useState<PeriodKey>('1d');
  const [hasMore, setHasMore] = useState(true);
  const [cursor, setCursor] = useState<string | null>(null);
  const [orders, setOrders] = useState<PublicTradingOrders | null>(null);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [entityMode, setEntityMode] = useState<EntityMode>('personal');

  const activeUserId = userId || (typeof window !== 'undefined' ? localStorage.getItem('warera_user_id') || '' : '');

  const loadTxs = async (reset = false) => {
    if (!activeUserId || loading) return;
    setLoading(true);
    try {
      // 1. Coba ambil dari Supabase (account_tx) jika reset/awal
      if (reset) {
        const fromDate = new Date(utcStartOfToday() - 30 * 86400000).toISOString().slice(0, 10);
        const result = await getAccountTxs<{ txs?: any[] }>(activeUserId, fromDate, 20000);
        if (result.success && Array.isArray(result.data?.txs) && result.data!.txs!.length > 0) {
          console.log(`[LedgerFetch] source=account_tx count=${result.data!.txs!.length}`);
          setTransactions(result.data!.txs!);
          setHasMore(false); // Supabase sudah memberikan histori penuh
          setLoading(false);
          return;
        }
      }

      // 2. Fallback / Lanjutan ke API Paginated
      const res = await getPaginatedTransactions({
        userId: activeUserId,
        limit: 100,
        cursor: reset ? undefined : (cursor || undefined),
      });

      if (res.success && res.data) {
        const { rows, nextCursor } = res.data;

        setTransactions(prev => {
          if (reset) return rows;
          const seen = new Set(prev.map((t: any) => t._id));
          return [...prev, ...rows.filter((t: any) => !seen.has(t._id))];
        });
        setCursor(nextCursor);
        setHasMore(!!nextCursor && rows.length > 0);
        console.log(`[LedgerFetch] source=paginated new=${rows.length} next=${!!nextCursor}`);
      }
    } catch (e) {
      logger.error('API_REQUEST', 'failed loading transaction ledger', e);
    } finally {
      setLoading(false);
    }
  };

  // Initial load
  useEffect(() => {
    loadTxs(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeUserId]);

  // Antrian order terbuka milik user (tradingOrder.getPublicOrdersByOwner).
  useEffect(() => {
    if (!activeUserId) {
      setOrders(null);
      return;
    }
    let cancelled = false;
    setOrdersLoading(true);
    getPublicOrdersByOwner(activeUserId, token || null)
      .then((res) => {
        if (!cancelled && res.success) setOrders(res.data);
      })
      .finally(() => {
        if (!cancelled) setOrdersLoading(false);
      });
    return () => { cancelled = true; };
  }, [activeUserId, token]);

  // Auto-load more jika periode yang dipilih belum tercover oleh data yang ada
  const oldestTxTime = useMemo(() => {
    if (transactions.length === 0) return Date.now();
    return Math.min(...transactions.map((t: any) => new Date(t.createdAt).getTime()).filter(Number.isFinite));
  }, [transactions]);

  const targetCutoff = periodCutoffMs(period);
  const isCovered = oldestTxTime <= targetCutoff;

  useEffect(() => {
    if (!isCovered && hasMore && !loading && transactions.length > 0) {
      console.log(`[LedgerAutoLoad] need older than ${new Date(oldestTxTime).toISOString()} for period ${period}`);
      loadTxs(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, isCovered, hasMore, loading, transactions.length]);

  // Tab entitas hanya muncul bila ada transaksi yang memakai kas entitas tsb
  // di sisi user (artinya user pejabat/commander/anggota partai berwenang).
  const entityAvailability = useMemo(() => {
    const avail = { mu: false, country: false, party: false };
    for (const tx of transactions) {
      if (tx?.buyerId === activeUserId) {
        if (tx?.buyerMuId) avail.mu = true;
        if (tx?.buyerCountryId) avail.country = true;
        if (tx?.buyerPartyId) avail.party = true;
      }
      if (tx?.sellerId === activeUserId) {
        if (tx?.sellerMuId) avail.mu = true;
        if (tx?.sellerCountryId) avail.country = true;
        if (tx?.sellerPartyId) avail.party = true;
      }
    }
    return avail;
  }, [transactions, activeUserId]);

  // Reset tab saat ganti akun.
  useEffect(() => {
    setEntityMode('personal');
  }, [activeUserId]);

  // Kembali ke Personal bila tab aktif tidak tersedia lagi.
  useEffect(() => {
    if (entityMode === 'personal') return;
    if (!entityAvailability[entityMode]) setEntityMode('personal');
  }, [entityAvailability, entityMode]);

  // Parent mengirim SEMUA transaksi yang termuat: FIFO butuh histori sebelum
  // periode. Penyaringan periode dilakukan di TransactionLedger.

  return (
    <div className="space-y-4 w-full min-w-0 max-w-7xl mx-auto">
      {loading && transactions.length === 0 ? (
        <div className="flex items-center justify-center p-12 text-slate-500 gap-2">
          <RefreshCw className="w-5 h-5 animate-spin text-emerald-400" />
          <span className="text-xs">Memuat buku transaksi...</span>
        </div>
      ) : (
        <TransactionLedger
          transactions={transactions}
          userId={activeUserId}
          period={period}
          onPeriodChange={(p) => setPeriod(p === 'today' ? '1d' : p)}
          orders={orders}
          ordersLoading={ordersLoading}
          entityMode={entityMode}
          onEntityModeChange={setEntityMode}
          entityAvailability={entityAvailability}
        />
      )}
      
      {hasMore && !isCovered && transactions.length > 0 && (
        <div className="flex items-center justify-center gap-2 text-[10px] text-slate-500 py-2 italic">
          <RefreshCw className="w-3 h-3 animate-spin" />
          <span>Menarik histori lebih lama untuk filter {period}...</span>
        </div>
      )}
    </div>
  );
}
