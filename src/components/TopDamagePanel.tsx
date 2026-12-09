import React, { useEffect, useState } from 'react';
import { RefreshCw, Trophy } from 'lucide-react';
import { flagImgUrl, isoForCountry } from '../utils/countryFlag';

function fmtNumber(n: any): string {
  const v = Number(n) || 0;
  if (!Number.isFinite(v)) return '—';
  return v.toLocaleString('id-ID', { maximumFractionDigits: 0 });
}

// Leaderboard "Top damage · Today" — agregat harian dari battle_damage
// (endpoint /api/tracker/top-damage?group=player).
export default function TopDamagePanel({ limit = 10 }: { limit?: number }) {
  const [rows, setRows] = useState<any[]>([]);
  const [date, setDate] = useState<string>('');
  const [loading, setLoading] = useState(false);

  const load = () => {
    setLoading(true);
    fetch(`/api/tracker/top-damage?group=player&limit=${limit}`)
      .then((res) => (res.ok ? res.json() : null) as Promise<any>)
      .then((json: any) => {
        if (json?.success && Array.isArray(json.data?.rows)) {
          setRows(json.data.rows);
          setDate(String(json.data.date || ''));
        } else {
          setRows([]);
        }
      })
      .catch(() => setRows([]))
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, [limit]);

  return (
    <div className="bg-[#0C0D13] border border-slate-800/50 rounded-xl p-3">
      <div className="flex items-center gap-1.5 text-[10px] text-slate-500 uppercase tracking-wider font-bold mb-2">
        <Trophy className="w-3.5 h-3.5 text-amber-400" />
        <span>Top damage · Today</span>
        {date && <span className="text-slate-600 normal-case tracking-normal font-mono">{date}</span>}
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="ml-auto text-slate-500 hover:text-slate-300 disabled:opacity-40"
          title="Muat ulang"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {rows.length === 0 ? (
        <p className="text-[10px] text-slate-600">
          {loading ? 'Memuat top damage…' : 'Belum ada data top damage hari ini.'}
        </p>
      ) : (
        <div className="space-y-1">
          {rows.map((r: any, i: number) => {
            const rowIso = r.countryCode ? isoForCountry(r.countryCode, r.countryName) || String(r.countryCode).toLowerCase() : '';
            return (
              <div key={r.userId} className="flex items-center gap-2 rounded-lg border border-slate-800/50 bg-[#0A0B10] px-2.5 py-1.5 text-[11px]">
                <span className="shrink-0 w-5 text-slate-500 font-mono">#{i + 1}</span>
                {r.avatarUrl ? (
                  <img src={r.avatarUrl} alt="" loading="lazy" className="w-5 h-5 rounded-full object-cover shrink-0" />
                ) : (
                  <span className="w-5 h-5 rounded-full bg-slate-700 text-[8px] text-slate-300 flex items-center justify-center font-bold shrink-0">
                    {String(r.username || '?').charAt(0).toUpperCase()}
                  </span>
                )}
                <span className="truncate min-w-0 text-slate-200 font-semibold" title={r.username}>{r.username}</span>
                <span className="ml-auto flex items-center gap-1 shrink-0">
                  {rowIso && flagImgUrl(rowIso) && (
                    <img src={flagImgUrl(rowIso)} alt={r.countryName || ''} loading="lazy" className="w-4 h-3 object-cover rounded-[2px]" />
                  )}
                  <span className="text-slate-400">{r.countryCode ? String(r.countryCode).toUpperCase() : r.countryName || '—'}</span>
                </span>
                <span className="shrink-0 text-slate-400 truncate max-w-[130px]" title={r.muName || ''}>{r.muName || '—'}</span>
                <span className="shrink-0 text-rose-300 font-bold font-mono">{fmtNumber(r.totalDamage)}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
