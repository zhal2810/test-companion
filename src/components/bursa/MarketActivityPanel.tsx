import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Users, ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import CurrencyIcon from '../CurrencyIcon';
import { getMarketActivity } from '../../api/trackerApi';
import { logger } from '../../core/logger';

interface ActivityUser {
  userId: string;
  username: string;
  avatarUrl: string;
  source?: 'mu' | 'country' | 'personal';
  country?: string;
  mu?: string;
  money: number;
  quantity: number;
  txCount: number;
  avgPrice: number;
}

interface ActivityData {
  range: '24h' | '7d';
  totals: {
    money: number;
    quantity: number;
    txCount: number;
    uniqueBuyers: number;
    uniqueSellers: number;
  };
  topBuyers: ActivityUser[];
  topSellers: ActivityUser[];
}

function fmt(value: number, digits = 0): string {
  return Number(value || 0).toLocaleString('id-ID', { maximumFractionDigits: digits });
}

function UserCell({ user }: { user: ActivityUser }) {
  const badge =
    user.source === 'mu'
      ? { label: 'MU', cls: 'bg-violet-500/15 text-violet-300 border-violet-500/30' }
      : user.source === 'country'
        ? { label: user.country || 'COUNTRY', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' }
        : null;
  return (
    <a
      href={`/user/${user.userId}`}
      target="_blank"
      rel="noopener noreferrer"
      title={user.username}
      className="flex items-center gap-1.5 min-w-0 hover:text-sky-300"
    >
      {user.avatarUrl ? (
        <img
          src={user.avatarUrl}
          alt={user.username}
          loading="lazy"
          className="w-4 h-4 rounded-full bg-slate-800 shrink-0 object-cover"
        />
      ) : (
        <span className="w-4 h-4 rounded-full bg-slate-800 shrink-0 flex items-center justify-center text-[7px] font-bold text-slate-500">
          {(user.username || user.userId).slice(0, 1).toUpperCase()}
        </span>
      )}
      <span className="truncate text-slate-300">{user.username || user.userId.slice(0, 8)}</span>
      {badge && (
        <span className={`shrink-0 rounded border px-1 py-px text-[7px] font-bold uppercase tracking-wide ${badge.cls}`}>
          {badge.label}
        </span>
      )}
    </a>
  );
}

export default function MarketActivityPanel() {
  const [range, setRange] = useState<'24h' | '7d'>('24h');
  const [data, setData] = useState<ActivityData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (nextRange: '24h' | '7d', silent = false) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const result = await getMarketActivity<ActivityData>(nextRange);
      if (!result.success) {
        logger.warn('API_REQUEST', 'load market activity failed', result.details);
        setError(result.error || 'Gagal memuat aktivitas pasar');
        return;
      }
      setData(result.data);
    } catch (err) {
      logger.error('SYS_ERROR', 'failed loading market activity', err);
      setError('Gagal memuat aktivitas pasar');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(range);
  }, [range, load]);

  const empty = data && data.topBuyers.length === 0 && data.topSellers.length === 0;

  return (
    <div className="bg-[#0C0D13] border border-slate-800/50 rounded-xl overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-800/25">
        <div className="flex items-center gap-2 min-w-0">
          <Users className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300">Aktivitas Pasar</span>
          {data && (
            <span className="text-[9px] text-slate-600 font-mono truncate">
              {fmt(data.totals.txCount)} tx · {fmt(data.totals.quantity)} item ·{' '}
              {data.totals.uniqueBuyers}/{data.totals.uniqueSellers} buyer/seller
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="flex items-center bg-[#161924] border border-slate-800/50 rounded-lg p-0.5">
            {(['24h', '7d'] as const).map((r) => (
              <button
                key={r}
                onClick={() => setRange(r)}
                className={`px-2 py-1 rounded-md text-[10px] font-bold transition cursor-pointer ${
                  range === r ? 'bg-sky-500/20 text-sky-400 border border-sky-500/30' : 'text-slate-500 hover:text-slate-300 border border-transparent'
                }`}
              >
                {r === '24h' ? '24 Jam' : '7 Hari'}
              </button>
            ))}
          </div>
          <button
            onClick={() => load(range, true)}
            disabled={loading}
            className="p-1.5 rounded-lg text-sky-400 hover:text-sky-300 hover:bg-slate-800/50 disabled:opacity-50 cursor-pointer"
            title="Refresh"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {loading && !data ? (
        <div className="py-8 text-center text-[10px] text-slate-500 flex items-center justify-center gap-2">
          <RefreshCw className="w-4 h-4 animate-spin text-sky-500" />
          Menghitung aktivitas pasar…
        </div>
      ) : error && !data ? (
        <div className="py-6 px-3 text-center text-[10px] text-rose-300">{error}</div>
      ) : empty ? (
        <div className="py-6 px-3 text-center text-[10px] text-slate-500">
          Belum ada data aktivitas. Buka detail item → tab Turnover agar agregat terisi.
        </div>
      ) : data ? (
        <div className="grid grid-cols-1 xl:grid-cols-2 divide-y xl:divide-y-0 xl:divide-x divide-slate-800/25">
          <div>
            <div className="flex items-center gap-1 px-2.5 py-1.5 border-b border-slate-800/25 bg-emerald-950/20 text-[10px] font-bold uppercase tracking-wider text-emerald-400">
              <ArrowDownLeft className="w-3 h-3" /> Top Buyer · Money
            </div>
            <table className="w-full table-fixed border-collapse">
              <thead>
                <tr className="border-b border-slate-800/25 text-[8px] uppercase tracking-wider text-slate-500">
                  <th className="px-2 py-1 text-left w-6">#</th>
                  <th className="px-1 py-1 text-left">Pembeli</th>
                  <th className="px-2 py-1 text-right">Money</th>
                  <th className="px-2 py-1 text-right">Qty</th>
                  <th className="px-2 py-1 text-right hidden sm:table-cell">Tx</th>
                </tr>
              </thead>
              <tbody>
                {data.topBuyers.length === 0 ? (
                  <tr><td colSpan={5} className="text-center py-4 text-[10px] text-slate-600">Belum ada pembelian</td></tr>
                ) : data.topBuyers.map((user, i) => (
                  <tr key={user.userId} className="border-b border-slate-800/25 text-[9.5px] font-mono">
                    <td className="px-2 py-1 text-slate-600">{i + 1}</td>
                    <td className="px-1 py-1"><UserCell user={user} /></td>
                    <td className="px-2 py-1 text-right text-emerald-400 font-bold">
                      {fmt(user.money, 2)}
                      <CurrencyIcon className="inline w-2 h-2 ml-0.5 -mt-0.5" />
                    </td>
                    <td className="px-2 py-1 text-right text-slate-300">{fmt(user.quantity)}</td>
                    <td className="px-2 py-1 text-right text-slate-500 hidden sm:table-cell">{user.txCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div>
            <div className="flex items-center gap-1 px-2.5 py-1.5 border-b border-slate-800/25 bg-rose-950/20 text-[10px] font-bold uppercase tracking-wider text-rose-400">
              <ArrowUpRight className="w-3 h-3" /> Top Seller · Revenue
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
                  <tr><td colSpan={5} className="text-center py-4 text-[10px] text-slate-600">Belum ada penjualan</td></tr>
                ) : data.topSellers.map((user, i) => (
                  <tr key={user.userId} className="border-b border-slate-800/25 text-[9.5px] font-mono">
                    <td className="px-2 py-1 text-slate-600">{i + 1}</td>
                    <td className="px-1 py-1"><UserCell user={user} /></td>
                    <td className="px-2 py-1 text-right text-emerald-400 font-bold">
                      {fmt(user.money, 2)}
                      <CurrencyIcon className="inline w-2 h-2 ml-0.5 -mt-0.5" />
                    </td>
                    <td className="px-2 py-1 text-right text-slate-300">{fmt(user.quantity)}</td>
                    <td className="px-2 py-1 text-right text-slate-500 hidden sm:table-cell">{user.txCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}
