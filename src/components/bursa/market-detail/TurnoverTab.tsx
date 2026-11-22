import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import CurrencyIcon from '../../CurrencyIcon';
import { getItemTurnover } from '../../../api/trackerApi';
import { formatPrice } from '../../../utils/priceHelper';
import { logger } from '../../../core/logger';

interface TurnoverUser {
  userId: string;
  username: string;
  avatarUrl: string;
  source?: 'mu' | 'country' | 'personal';
  country?: string;
  mu?: string;
  quantity: number;
  money: number;
  txCount: number;
  avgPrice: number;
}

interface TurnoverTrade {
  _id: string;
  quantity: number;
  money: number;
  price: number;
  createdAt: string;
  buyerId: string;
  sellerId: string;
  buyerName: string;
  buyerAvatar: string;
  buyerSource?: 'mu' | 'country' | 'personal';
  buyerCountry?: string;
  sellerName: string;
  sellerAvatar: string;
  sellerSource?: 'mu' | 'country' | 'personal';
  sellerCountry?: string;
}

interface TurnoverData {
  itemCode: string;
  windowHours: number;
  totals: {
    money: number;
    quantity: number;
    txCount: number;
    uniqueBuyers: number;
    uniqueSellers: number;
    avgPrice: number;
  };
  topBuyers: TurnoverUser[];
  topSellers: TurnoverUser[];
  recent: TurnoverTrade[];
  partial: boolean;
  partialReason: 'page-cap' | 'api-failed' | null;
  scanned: number;
  pages: number;
}

interface TurnoverTabProps {
  itemCode: string;
  itemName: string;
}

function formatMoney(value: number): string {
  return Number(value || 0).toLocaleString('id-ID', { maximumFractionDigits: 2 });
}

function formatQty(value: number): string {
  return Math.round(Number(value) || 0).toLocaleString('id-ID');
}

function UserCell({
  name,
  avatar,
  userId,
  source,
  country,
}: {
  name: string;
  avatar: string;
  userId: string;
  source?: 'mu' | 'country' | 'personal';
  country?: string;
}) {
  const badge =
    source === 'mu'
      ? { label: 'MU', cls: 'bg-violet-500/15 text-violet-300 border-violet-500/30' }
      : source === 'country'
        ? { label: country && country.length <= 5 ? country : 'CTRY', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' }
        : null;
  return (
    <div className="flex items-center gap-1.5 min-w-0">
      {avatar ? (
        <img src={avatar} alt={name} loading="lazy" decoding="async" className="w-4 h-4 rounded-full bg-slate-800 shrink-0" />
      ) : (
        <div className="w-4 h-4 rounded-full bg-slate-800 shrink-0 flex items-center justify-center text-[7px] font-bold text-slate-500">
          {(name || userId).slice(0, 1).toUpperCase()}
        </div>
      )}
      <span className="truncate text-slate-300">{name || userId.slice(0, 8)}</span>
      {badge && (
        <span className={`shrink-0 rounded border px-1 py-px text-[7px] font-bold uppercase tracking-wide ${badge.cls}`}>
          {badge.label}
        </span>
      )}
    </div>
  );
}

export default function TurnoverTab({ itemCode, itemName }: TurnoverTabProps) {
  const [data, setData] = useState<TurnoverData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = async (silent = false) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const result = await getItemTurnover<TurnoverData>(itemCode, { hours: 24, pages: 30 });
      if (!result.success) {
        logger.warn('API_REQUEST', 'load item turnover failed', result.details);
        setError(result.error || 'Gagal memuat turnover');
        return;
      }
      setData(result.data);
    } catch (err) {
      logger.error('SYS_ERROR', 'failed loading item turnover', err);
      setError('Gagal memuat turnover');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [itemCode]);

  if (loading && !data) {
    return (
      <div className="py-16 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
        <RefreshCw className="w-5 h-5 animate-spin text-sky-500" />
        Menghitung turnover 24 jam…
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="m-3 sm:m-4 bg-rose-950/20 border border-rose-500/30 rounded-xl p-6 text-center space-y-2">
        <div className="text-sm font-bold text-rose-300">{error}</div>
        <button onClick={() => load()} className="text-[11px] text-sky-400 hover:text-sky-300 font-bold cursor-pointer">
          Coba lagi
        </button>
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="p-3 sm:p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Turnover 24 Jam</div>
          <div className="text-[9px] text-slate-600">
            {itemName} · {data.pages} halaman · {data.scanned.toLocaleString('id-ID')} transaksi
          </div>
        </div>
        <button
          onClick={() => load(true)}
          disabled={loading}
          className="flex items-center gap-1 text-[10px] font-bold text-sky-400 hover:text-sky-300 disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {data.partial && (
        <div className="bg-amber-950/20 border border-amber-500/30 rounded-lg px-3 py-2 text-[10px] text-amber-300">
          {data.partialReason === 'api-failed'
            ? 'Sebagian halaman gagal diambil dari API. Angka turnover mungkin kurang dari seharusnya.'
            : 'Data terpotong di batas halaman. Angka turnover mungkin belum lengkap.'}
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        <div className="bg-slate-900/40 border border-slate-800/50 rounded-lg p-2">
          <div className="text-[8px] uppercase tracking-wider text-slate-500 font-bold">Money</div>
          <div className="text-xs font-mono font-black text-white flex items-center gap-1">
            {formatMoney(data.totals.money)} <CurrencyIcon className="w-2.5 h-2.5 inline-block" />
          </div>
        </div>
        <div className="bg-slate-900/40 border border-slate-800/50 rounded-lg p-2">
          <div className="text-[8px] uppercase tracking-wider text-slate-500 font-bold">Qty</div>
          <div className="text-xs font-mono font-black text-white">{formatQty(data.totals.quantity)}</div>
        </div>
        <div className="bg-slate-900/40 border border-slate-800/50 rounded-lg p-2">
          <div className="text-[8px] uppercase tracking-wider text-slate-500 font-bold">Transaksi</div>
          <div className="text-xs font-mono font-black text-white">{data.totals.txCount.toLocaleString('id-ID')}</div>
        </div>
        <div className="bg-slate-900/40 border border-slate-800/50 rounded-lg p-2">
          <div className="text-[8px] uppercase tracking-wider text-slate-500 font-bold">Buyer / Seller</div>
          <div className="text-xs font-mono font-black text-white">{data.totals.uniqueBuyers} / {data.totals.uniqueSellers}</div>
        </div>
        <div className="bg-slate-900/40 border border-slate-800/50 rounded-lg p-2">
          <div className="text-[8px] uppercase tracking-wider text-slate-500 font-bold">Avg Price</div>
          <div className="text-xs font-mono font-black text-white">{formatPrice(data.totals.avgPrice)}</div>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
        <div className="border border-emerald-500/20 rounded-xl overflow-hidden bg-[#07080C]">
          <div className="px-2.5 py-1.5 border-b border-slate-800/25 bg-emerald-950/20 text-[10px] font-bold uppercase tracking-wider text-emerald-400">
            Top 10 Buyer · Qty
          </div>
          <table className="w-full table-fixed border-collapse">
            <thead>
              <tr className="border-b border-slate-800/25 text-[8px] uppercase tracking-wider text-slate-500">
                <th className="px-2 py-1 text-left w-6">#</th>
                <th className="px-1 py-1 text-left">Pembeli</th>
                <th className="px-2 py-1 text-right">Qty</th>
                <th className="px-2 py-1 text-right">Money</th>
                <th className="px-2 py-1 text-right hidden sm:table-cell">Tx</th>
              </tr>
            </thead>
            <tbody>
              {data.topBuyers.length === 0 ? (
                <tr><td colSpan={5} className="text-center py-6 text-[10px] text-slate-600">Belum ada transaksi</td></tr>
              ) : data.topBuyers.map((user, index) => (
                <tr key={user.userId} className="border-b border-slate-800/25 text-[9.5px] font-mono">
                  <td className="px-2 py-1 text-slate-600">{index + 1}</td>
                  <td className="px-1 py-1"><UserCell name={user.username} avatar={user.avatarUrl} userId={user.userId} source={user.source} country={user.country} /></td>
                  <td className="px-2 py-1 text-right text-white font-bold">{formatQty(user.quantity)}</td>
                  <td className="px-2 py-1 text-right text-amber-400 font-bold">{formatMoney(user.money)}</td>
                  <td className="px-2 py-1 text-right text-slate-500 hidden sm:table-cell">{user.txCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="border border-rose-500/20 rounded-xl overflow-hidden bg-[#07080C]">
          <div className="px-2.5 py-1.5 border-b border-slate-800/25 bg-rose-950/20 text-[10px] font-bold uppercase tracking-wider text-rose-400">
            Top 10 Seller · Revenue
          </div>
          <table className="w-full table-fixed border-collapse">
            <thead>
              <tr className="border-b border-slate-800/25 text-[8px] uppercase tracking-wider text-slate-500">
                <th className="px-2 py-1 text-left w-6">#</th>
                <th className="px-1 py-1 text-left">Penjual</th>
                <th className="px-2 py-1 text-right">Money</th>
                <th className="px-2 py-1 text-right">Qty</th>
                <th className="px-2 py-1 text-right hidden sm:table-cell">Tx</th>
              </tr>
            </thead>
            <tbody>
              {data.topSellers.length === 0 ? (
                <tr><td colSpan={5} className="text-center py-6 text-[10px] text-slate-600">Belum ada transaksi</td></tr>
              ) : data.topSellers.map((user, index) => (
                <tr key={user.userId} className="border-b border-slate-800/25 text-[9.5px] font-mono">
                  <td className="px-2 py-1 text-slate-600">{index + 1}</td>
                  <td className="px-1 py-1"><UserCell name={user.username} avatar={user.avatarUrl} userId={user.userId} source={user.source} country={user.country} /></td>
                  <td className="px-2 py-1 text-right text-amber-400 font-bold">{formatMoney(user.money)}</td>
                  <td className="px-2 py-1 text-right text-slate-300">{formatQty(user.quantity)}</td>
                  <td className="px-2 py-1 text-right text-slate-500 hidden sm:table-cell">{user.txCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="border border-slate-800/50 rounded-xl overflow-hidden bg-[#07080C]">
        <div className="px-2.5 py-1.5 border-b border-slate-800/25 bg-slate-900/30 text-[10px] font-bold uppercase tracking-wider text-slate-400">
          Transaksi Terbaru
        </div>
        <div className="grid grid-cols-12 gap-1 px-2 py-1 bg-slate-900/40 border-b border-slate-800/25 text-[7.5px] uppercase tracking-wider font-bold text-slate-500">
          <div className="col-span-2">Waktu</div>
          <div className="col-span-3 text-left">Pembeli</div>
          <div className="col-span-3 text-left">Penjual</div>
          <div className="col-span-2 text-right">Qty</div>
          <div className="col-span-2 text-right">Harga/u</div>
        </div>
        <div className="max-h-[180px] overflow-y-auto divide-y divide-slate-800/30 scrollbar-thin">
          {data.recent.length === 0 ? (
            <div className="text-center py-4 text-[10px] text-slate-600">Tidak ada transaksi 24 jam terakhir.</div>
          ) : data.recent.map((trade) => {
            const date = new Date(trade.createdAt);
            const timeStr = Number.isNaN(date.getTime())
              ? '—'
              : date.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
            return (
              <div key={trade._id || `${trade.buyerId}-${trade.createdAt}`} className="grid grid-cols-12 gap-1 items-center px-2 py-1 text-[9px] font-mono">
                <div className="col-span-2 text-slate-500 text-[8px]">{timeStr}</div>
                <div className="col-span-3 min-w-0"><UserCell name={trade.buyerName} avatar={trade.buyerAvatar} userId={trade.buyerId} source={trade.buyerSource} country={trade.buyerCountry} /></div>
                <div className="col-span-3 min-w-0"><UserCell name={trade.sellerName} avatar={trade.sellerAvatar} userId={trade.sellerId} source={trade.sellerSource} country={trade.sellerCountry} /></div>
                <div className="col-span-2 text-right text-slate-300 font-bold">{formatQty(trade.quantity)}</div>
                <div className="col-span-2 text-right text-emerald-400 font-bold">{formatPrice(trade.price)}</div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
