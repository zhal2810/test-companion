// src/components/OnDemandTradingPanel.tsx
import React, { useState } from 'react';
import { useI18n } from '../i18n/I18nContext';
import { formatLocalTime } from '../utils/timeHelper';
import { fetchWarera } from '../api/apiClient';
import { getPaginatedTransactions } from '../services/warera/transactionService';
import { searchUsers } from '../services/warera/userService';
import { GAME_ITEMS } from '../data/gameConfig';
import { searchTradingHistory, cacheTradingHistory, isSupabaseBigdataConfigured } from '../services/db/supabaseBigdata';
import { Search, History, Calendar, Trash2, ArrowUpRight, ArrowDownLeft, AlertCircle, RefreshCw } from 'lucide-react';

const TRADING_TYPES = new Set(['trading', 'itemMarket', 'market', 'buyOrder', 'sellOrder']);

function mapTx(tx: any, searchKey: string, fallbackItem?: string) {
  const data = tx?.data || {};
  const type = tx?.transactionType || tx?.type || data?.transactionType || '';
  const itemCode = tx?.itemCode || data?.itemCode || fallbackItem || 'unknown';
  const quantity = Number(tx?.quantity ?? data?.quantity ?? 0);
  const total = Number(tx?.money ?? data?.money ?? 0);
  const unitPrice = Number(
    tx?.unitPrice ?? data?.unitPrice ?? (quantity > 0 ? total / quantity : 0),
  );
  return {
    search_key: searchKey,
    transaction_type: type,
    item_code: itemCode,
    buyer_id: tx?.buyerId || data?.buyerId || '',
    seller_id: tx?.sellerId || data?.sellerId || '',
    quantity,
    unit_price: unitPrice,
    total_value: total,
    tx_date: new Date(tx?.createdAt || Date.now()).toISOString().slice(0, 10),
    created_at: tx?.createdAt || new Date().toISOString(),
  };
}

function isTradingTx(row: any): boolean {
  if (!row?.transaction_type) return true;
  return TRADING_TYPES.has(String(row.transaction_type));
}

export default function OnDemandTradingPanel() {
  const { t, lang } = useI18n();
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<any[]>([]);
  const [source, setSource] = useState<'cache' | 'api' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanQuery = query.trim();
    if (!cleanQuery) return;

    setLoading(true);
    setErrorMsg(null);
    setResults([]);

    try {
      const searchKey = cleanQuery.toLowerCase();

      // 1. Coba baca dari Supabase Akun 2 (Big Data Cache)
      if (isSupabaseBigdataConfigured()) {
        const cached = await searchTradingHistory(searchKey);
        if (cached.success && cached.data.length > 0) {
          setResults(cached.data);
          setSource('cache');
          setLoading(false);
          return;
        }
      }

      // 2. Jika tidak ada di cache, tarik langsung lewat proxy resmi WarEra
      //    (tanpa API token — endpoint privat dilayani proxy server).
      let apiRows: any[] = [];

      const itemMatch =
        Object.entries(GAME_ITEMS).find(
          ([code, meta]: any) =>
            code.toLowerCase() === searchKey ||
            String(meta?.name || '').toLowerCase() === searchKey,
        )?.[0] || null;

      if (itemMatch) {
        // Pencarian per kode/nama barang.
        const txRes = await fetchWarera('transaction.getPaginatedTransactions', {
          itemCode: itemMatch,
          limit: 100,
          transactionType: 'trading',
        });
        const items = Array.isArray(txRes.data)
          ? txRes.data
          : (txRes.data?.items || []);
        apiRows = items.map((tx: any) => mapTx(tx, searchKey, itemMatch));
      } else {
        // Cek apakah query adalah userId hex24
        const isHex24 = /^[0-9a-f]{24}$/i.test(cleanQuery);
        let targetUserId: string | null = isHex24 ? cleanQuery : null;

        if (!targetUserId) {
          // Cari userId dari username jika input bukan ID
          const searchRes = await searchUsers(cleanQuery);
          const userIds = searchRes.data?.userIds || [];
          if (userIds.length > 0) targetUserId = userIds[0];
        }

        if (targetUserId) {
          const txRes = await getPaginatedTransactions({ userId: targetUserId, limit: 100 });
          if (!txRes.success) throw new Error(txRes.error || 'Gagal mengambil riwayat transaksi.');
          apiRows = (txRes.data?.rows || []).map((tx: any) => mapTx(tx, searchKey));
        }
      }

      apiRows = apiRows.filter(isTradingTx);

      setResults(apiRows);
      setSource('api');

      // 3. Simpan hasil ke Supabase 2 (Trigger Postgres otomatis buang hari > 30)
      if (apiRows.length > 0 && isSupabaseBigdataConfigured()) {
        await cacheTradingHistory(apiRows);
      }
    } catch (err: any) {
      const msg = err?.message || 'Gagal mengambil riwayat transaksi.';
      setErrorMsg(
        /X-API-Key|401|token/i.test(msg)
          ? `${msg} — endpoint transaksi butuh OWNER_API_TOKEN di server (bukan token browser).`
          : msg,
      );
    } finally {
      setLoading(false);
    }
  };

  const totalVolume = results.reduce((acc, r) => acc + (r.quantity || 0), 0);
  const totalValue = results.reduce((acc, r) => acc + (r.total_value || 0), 0);

  return (
    <div className="space-y-4 max-w-7xl mx-auto">
      {/* HEADER BANNER & PENJELASAN RETENSI 30 HARI */}
      <div className="bg-slate-900/60 border border-slate-800/50 rounded-xl p-4 md:p-5 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <History className="w-5 h-5 text-emerald-400" />
            {t('ondemand_search_title')}
          </h2>
          <p className="text-xs text-slate-400 mt-1 max-w-2xl">
            {t('ondemand_search_desc')}
          </p>
        </div>
        <div className="flex items-center gap-2 bg-emerald-950/30 border border-emerald-500/20 px-3 py-1.5 rounded-lg text-emerald-400 text-xs font-mono shrink-0">
          <Trash2 className="w-3.5 h-3.5 text-emerald-400" />
          <span>{t('retention_notice')}</span>
        </div>
      </div>

      {/* SEARCH FORM */}
      <form onSubmit={handleSearch} className="flex gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('search_by_user_or_item')}
            className="w-full bg-slate-900 border border-slate-800/50 rounded-lg pl-9 pr-4 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500/50"
          />
        </div>
        <button
          type="submit"
          disabled={loading || !query.trim()}
          className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-medium px-5 py-2.5 rounded-lg text-xs flex items-center gap-2 transition cursor-pointer shrink-0"
        >
          {loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
          <span>{t('search_btn')}</span>
        </button>
      </form>

      {/* ERROR MESSAGE */}
      {errorMsg && (
        <div className="bg-rose-950/30 border border-rose-500/30 rounded-lg p-3 text-xs text-rose-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* KPI METRIC CARDS */}
      {results.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-slate-900/40 border border-slate-800/50 rounded-lg p-3">
            <span className="text-[10px] text-slate-500 uppercase font-mono">Total Transaksi</span>
            <div className="text-sm sm:text-base font-bold text-white mt-1">
              {results.length.toLocaleString(lang === 'en' ? 'en-US' : 'id-ID')}
            </div>
          </div>
          <div className="bg-slate-900/40 border border-slate-800/50 rounded-lg p-3">
            <span className="text-[10px] text-slate-500 uppercase font-mono">Total Volume Item</span>
            <div className="text-sm sm:text-base font-bold text-emerald-400 mt-1">
              {Math.round(totalVolume).toLocaleString(lang === 'en' ? 'en-US' : 'id-ID')}
            </div>
          </div>
          <div className="bg-slate-900/40 border border-slate-800/50 rounded-lg p-3">
            <span className="text-[10px] text-slate-500 uppercase font-mono">Total Nilai (Gold)</span>
            <div className="text-sm sm:text-base font-bold text-amber-400 mt-1">
              {totalValue.toLocaleString(lang === 'en' ? 'en-US' : 'id-ID', { maximumFractionDigits: 2 })}
            </div>
          </div>
          <div className="bg-slate-900/40 border border-slate-800/50 rounded-lg p-3">
            <span className="text-[10px] text-slate-500 uppercase font-mono">Sumber Data</span>
            <div className="text-xs font-semibold text-slate-300 mt-1.5 flex items-center gap-1.5">
              <span className={`w-2 h-2 rounded-full ${source === 'cache' ? 'bg-cyan-400' : 'bg-emerald-400'}`} />
              <span>{source === 'cache' ? 'Supabase 2 Cache' : 'Live Official WarEra API'}</span>
            </div>
          </div>
        </div>
      )}

      {/* TABLE HASIL TRANSAKSI */}
      {results.length > 0 && (
        <div className="bg-slate-900/40 border border-slate-800/50 rounded-xl overflow-hidden shadow-lg">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950/70 border-b border-slate-800/25 text-[10px] text-slate-400 uppercase font-mono">
                <tr>
                  <th className="py-2.5 px-3">Waktu (Lokal)</th>
                  <th className="py-2.5 px-3">Komoditas / Item</th>
                  <th className="py-2.5 px-3 text-right">Jumlah</th>
                  <th className="py-2.5 px-3 text-right">Harga Satuan</th>
                  <th className="py-2.5 px-3 text-right">Total Nilai</th>
                  <th className="py-2.5 px-3">Pihak Transaksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/40 font-mono">
                {results.map((r, idx) => (
                  <tr key={idx} className="hover:bg-slate-800/20 transition">
                    <td className="py-2 px-3 text-slate-300 whitespace-nowrap">
                      {formatLocalTime(r.created_at || r.tx_date, { showSeconds: false, showDate: true })}
                    </td>
                    <td className="py-2 px-3 text-white font-semibold flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-amber-400/80" />
                      <span>{r.item_code}</span>
                    </td>
                    <td className="py-2 px-3 text-right text-emerald-400">
                      {Number(r.quantity || 0).toLocaleString(lang === 'en' ? 'en-US' : 'id-ID')}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-300">
                      {Number(r.unit_price || 0).toLocaleString(lang === 'en' ? 'en-US' : 'id-ID', { maximumFractionDigits: 4 })}
                    </td>
                    <td className="py-2 px-3 text-right text-amber-300 font-bold">
                      {Number(r.total_value || 0).toLocaleString(lang === 'en' ? 'en-US' : 'id-ID', { maximumFractionDigits: 2 })}
                    </td>
                    <td className="py-2 px-3 text-[11px] text-slate-400">
                      {r.seller_id ? `Seller: ${r.seller_id.slice(0, 8)}...` : '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* EMPTY STATE */}
      {!loading && results.length === 0 && (
        <div className="bg-slate-900/20 border border-slate-800/50 rounded-xl p-8 text-center text-slate-500">
          <History className="w-8 h-8 mx-auto mb-2 opacity-40" />
          <p className="text-xs">
            {query.trim()
              ? 'Tidak ditemukan riwayat trading untuk kata kunci tersebut.'
              : 'Silakan masukkan username pemain, ID pemain, atau kode barang untuk mencari.'}
          </p>
        </div>
      )}
    </div>
  );
}
