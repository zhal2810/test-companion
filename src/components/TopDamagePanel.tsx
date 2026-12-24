import React, { useEffect, useState } from 'react';
import { RefreshCw, Trophy } from 'lucide-react';
import { flagImgUrl, isoForCountry } from '../utils/countryFlag';

function fmtNumber(n: any): string {
  const v = Number(n) || 0;
  if (!Number.isFinite(v)) return '—';
  return v.toLocaleString('id-ID', { maximumFractionDigits: 0 });
}

export default function TopDamagePanel({ embedded = false }: { embedded?: boolean }) {
  const [limits, setLimits] = useState<{ player: number; mu: number; country: number }>({ player: 3, mu: 3, country: 3 });
  const [rows, setRows] = useState<{ player: any[]; mu: any[]; country: any[] }>({ player: [], mu: [], country: [] });
  const [date, setDate] = useState<string>('');
  const [loading, setLoading] = useState(false);

  const maxLimit = Math.max(limits.player, limits.mu, limits.country);

  const load = (currentMaxLimit: number) => {
    setLoading(true);
    fetch(`/api/tracker/top-damage?limit=${currentMaxLimit}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json: any) => {
        if (json?.success && json.data?.rows) {
          setRows({
            player: json.data.rows.player || [],
            mu: json.data.rows.mu || [],
            country: json.data.rows.country || [],
          });
          setDate(String(json.data.date || ''));
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load(maxLimit);
  }, [maxLimit]);

  const handleLoadMore = (category: 'player' | 'mu' | 'country') => {
    setLimits((prev) => ({
      ...prev,
      [category]: Math.min(10, prev[category] + 7),
    }));
  };

  const shell = embedded
    ? 'mt-3 border-t border-slate-800/60 pt-2.5 space-y-4'
    : 'bg-[#0C0D13] border border-slate-800/50 rounded-xl p-3 space-y-4';

  const renderSection = (title: string, category: 'player' | 'mu' | 'country', items: any[]) => {
    const currentLimit = limits[category];
    const visibleItems = items.slice(0, currentLimit);

    return (
      <div className="space-y-1.5">
        <div className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">{title}</div>
        {visibleItems.length === 0 ? (
          <p className="text-[10px] text-slate-600">Belum ada data.</p>
        ) : (
          <div className="space-y-1">
            {visibleItems.map((r, i) => {
              if (category === 'country') {
                const iso = r.countryCode ? isoForCountry(r.countryCode, r.countryName) || String(r.countryCode).toLowerCase() : '';
                return (
                  <div key={`country-${r.countryId || i}`} className="flex items-center gap-2 rounded-lg border border-slate-800/50 bg-[#0A0B10] px-2.5 py-1.5 text-[11px]">
                    <span className="shrink-0 w-5 text-slate-500 font-mono">#{i + 1}</span>
                    {iso && flagImgUrl(iso) && (
                      <img src={flagImgUrl(iso)} alt={r.countryName || ''} loading="lazy" className="w-5 h-4 object-cover rounded-[2px] shrink-0" />
                    )}
                    <span className="truncate min-w-0 text-slate-200 font-semibold" title={r.countryName || r.countryCode}>
                      {r.countryName || r.countryCode || '—'}
                    </span>
                    <span className="text-slate-500 shrink-0">{r.battles} battle</span>
                    <span className="ml-auto shrink-0 text-rose-300 font-bold font-mono">{fmtNumber(r.totalDamage)}</span>
                  </div>
                );
              }
              if (category === 'mu') {
                const showTag = Boolean(r.muTag && r.muTag !== r.muName);
                return (
                  <div key={`mu-${r.muId || i}`} className="flex items-center gap-2 rounded-lg border border-slate-800/50 bg-[#0A0B10] px-2.5 py-1.5 text-[11px]">
                    <span className="shrink-0 w-5 text-slate-500 font-mono">#{i + 1}</span>
                    <span className="truncate min-w-0 text-slate-200 font-semibold" title={r.muName || r.muId}>
                      {showTag ? `[${r.muTag}] ` : ''}{r.muName || r.muId}
                    </span>
                    <span className="text-slate-500 shrink-0">{r.battles} battle</span>
                    <span className="ml-auto shrink-0 text-rose-300 font-bold font-mono">{fmtNumber(r.totalDamage)}</span>
                  </div>
                );
              }
              return (
                <div key={`player-${r.userId || i}`} className="flex items-center gap-2 rounded-lg border border-slate-800/50 bg-[#0A0B10] px-2.5 py-1.5 text-[11px]">
                  <span className="shrink-0 w-5 text-slate-500 font-mono">#{i + 1}</span>
                  {r.avatarUrl ? (
                    <img src={r.avatarUrl} alt="" loading="lazy" className="w-5 h-5 rounded-full object-cover shrink-0" />
                  ) : (
                    <span className="w-5 h-5 rounded-full bg-slate-700 text-[8px] text-slate-300 flex items-center justify-center font-bold shrink-0">
                      {String(r.username || '?').charAt(0).toUpperCase()}
                    </span>
                  )}
                  <span className="truncate min-w-0 text-slate-200 font-semibold" title={r.username}>{r.username}</span>
                  <span className="text-slate-500 shrink-0">{r.battles} battle</span>
                  <span className="ml-auto shrink-0 text-rose-300 font-bold font-mono">{fmtNumber(r.totalDamage)}</span>
                </div>
              );
            })}
          </div>
        )}
        {currentLimit < 10 && items.length > currentLimit && (
          <button
            type="button"
            onClick={() => handleLoadMore(category)}
            className="w-full py-1 text-[10px] text-emerald-400 hover:text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/20 rounded-md transition-colors"
          >
            Load More (+7)
          </button>
        )}
      </div>
    );
  };

  return (
    <div className={shell}>
      <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500 uppercase tracking-wider font-bold mb-2">
        <Trophy className="w-3.5 h-3.5 text-amber-400" />
        <span>Top damage · Today</span>
        {date && <span className="text-slate-600 normal-case tracking-normal font-mono">{date}</span>}
        <button
          type="button"
          onClick={() => load(maxLimit)}
          disabled={loading}
          className="text-slate-500 hover:text-slate-300 disabled:opacity-40 ml-auto"
          title="Muat ulang"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {renderSection('Top Players', 'player', rows.player)}
      {renderSection('Top Military Units (MU)', 'mu', rows.mu)}
      {renderSection('Top Countries', 'country', rows.country)}
    </div>
  );
}
