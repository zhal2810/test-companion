import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { RefreshCw, ArrowUpDown, GitCompareArrows, X } from 'lucide-react';
import { getCountries, getOpenOrders } from '../api/trackerApi';
import { logger } from '../core/logger';
import CountryFlag from './countries/CountryFlag';
import { fmtCompact, fmtDay, fmtInt, fmtNum, slugify } from './countries/format';
import type { CountryEntry } from './countries/types';

function DeltaBadge({ pct }: { pct: number | null | undefined }) {
  if (pct === null || pct === undefined || !Number.isFinite(Number(pct))) return null;
  const value = Number(pct);
  if (Math.abs(value) < 0.005) return <span className="text-[8px] font-mono text-slate-600"> ±0</span>;
  const up = value > 0;
  return (
    <span className={`text-[8px] font-mono font-bold ${up ? 'text-emerald-400' : 'text-rose-400'}`}>
      {' '}{up ? '▲' : '▼'}{Math.abs(value) >= 10 ? Math.abs(value).toFixed(0) : Math.abs(value).toFixed(1)}%
    </span>
  );
}

type SortKey = 'wealth' | 'dev' | 'pop' | 'active' | 'name';

export default function CountriesPanel() {
  const navigate = useNavigate();
  const [entries, setEntries] = useState<CountryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [prevDay, setPrevDay] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('wealth');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [compareQueues, setCompareQueues] = useState<Record<string, { buyLocked: number; buyCount: number; sellExpected: number; sellCount: number }>>({});

  const load = async () => {
    setLoading(true);
    try {
      const result = await getCountries<{ countries?: CountryEntry[]; prevDay?: string | null }>();
      if (!result.success) {
        logger.warn('API_REQUEST', 'load countries failed', result.details);
        setEntries([]);
        return;
      }
      if (Array.isArray(result.data.countries)) {
        setEntries(result.data.countries);
        setPrevDay(result.data.prevDay || null);
      } else {
        setEntries([]);
      }
    } catch (error) {
      logger.error('SYS_ERROR', 'failed loading countries', error);
      setEntries([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? entries.filter((entry) => entry.name.toLowerCase().includes(q) || (entry.code || '').toLowerCase() === q)
      : [...entries];
    const valueOf = (entry: CountryEntry): number => {
      switch (sortKey) {
        case 'wealth': return Number(entry.wealth) || 0;
        case 'dev': return Number(entry.dev) || 0;
        case 'pop': return Number(entry.pop) || 0;
        case 'active': return Number(entry.active) || 0;
        case 'name': return 0;
      }
    };
    list.sort((a, b) => {
      if (sortKey === 'name') {
        const compared = a.name.localeCompare(b.name);
        return sortDir === 'asc' ? compared : -compared;
      }
      const compared = valueOf(b) - valueOf(a);
      return sortDir === 'desc' ? compared : -compared;
    });
    return list;
  }, [entries, query, sortKey, sortDir]);

  const toggleCompare = (id: string) => {
    setCompareIds((previous) => {
      if (previous.includes(id)) return previous.filter((value) => value !== id);
      if (previous.length >= 2) return [previous[1], id];
      return [...previous, id];
    });
  };

  const compareList = useMemo(
    () => compareIds.map((id) => entries.find((entry) => entry.id === id)).filter(Boolean) as CountryEntry[],
    [compareIds, entries]
  );

  useEffect(() => {
    if (compareList.length !== 2) {
      setCompareQueues({});
      return;
    }
    let cancelled = false;
    Promise.all(compareList.map(async (country) => {
      try {
        const result = await getOpenOrders<{
          buyLocked?: number;
          buyCount?: number;
          sellExpected?: number;
          sellCount?: number;
        }>(country.id);
        if (!result.success) {
          logger.warn('API_REQUEST', `load order queue failed: ${country.id}`, result.details);
          return [country.id, null] as const;
        }
        const data = result.data;
        return [country.id, {
          buyLocked: Number(data.buyLocked) || 0,
          buyCount: Number(data.buyCount) || 0,
          sellExpected: Number(data.sellExpected) || 0,
          sellCount: Number(data.sellCount) || 0,
        }] as const;
      } catch (error) {
        logger.error('SYS_ERROR', `failed loading order queue: ${country.id}`, error);
        return [country.id, null] as const;
      }
    })).then((pairs) => {
      if (cancelled) return;
      const map: Record<string, { buyLocked: number; buyCount: number; sellExpected: number; sellCount: number }> = {};
      for (const [id, queue] of pairs) if (queue) map[id] = queue;
      setCompareQueues(map);
    });
    return () => { cancelled = true; };
  }, [compareList]);

  const dataAge = useMemo(() => {
    const timestamp = entries.map((entry) => entry.capturedAt).filter(Boolean).sort().reverse()[0];
    if (!timestamp) return null;
    const minutes = Math.round((Date.now() - new Date(timestamp).getTime()) / 60_000);
    if (minutes < 60) return `${minutes} mnt lalu`;
    const hours = Math.round(minutes / 60);
    if (hours < 48) return `${hours} jam lalu`;
    return `${Math.round(hours / 24)} hari lalu`;
  }, [entries]);

  const headerCell = (label: string, key: SortKey | null = null, className = '') => (
    <th
      className={`px-2 py-2 font-bold text-slate-500 whitespace-nowrap ${key ? 'cursor-pointer hover:text-slate-300' : ''} ${className}`}
      onClick={key ? () => {
        if (sortKey === key) setSortDir((direction) => (direction === 'desc' ? 'asc' : 'desc'));
        else { setSortKey(key); setSortDir(key === 'name' ? 'asc' : 'desc'); }
      } : undefined}
    >
      <span className="inline-flex items-center gap-0.5">
        {label}
        {key && sortKey === key && <ArrowUpDown className="w-2.5 h-2.5" />}
      </span>
    </th>
  );

  return (
    <div className="w-full min-w-0 bg-[#10121A]/80 backdrop-blur-md border border-slate-800/50 rounded-xl p-3 md:p-4 text-slate-100 shadow-xl space-y-3 max-w-7xl mx-auto">
      <div className="flex items-center justify-between gap-3 flex-wrap border-b border-slate-800/25 pb-3">
        <div>
          <h3 className="text-sm font-bold tracking-tight text-white uppercase">Negara</h3>
          <p className="text-[10px] text-slate-500">
            {entries.length} negara {dataAge ? `· data ${dataAge}` : ''}
            {prevDay
              ? <span title="Snapshot harian disimpan 17:00 UTC"> · delta vs snapshot {fmtDay(prevDay)}</span>
              : ' · delta — (snapshot pembanding belum ada)'}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Cari negara / code…"
            className="bg-[#08090C] border border-slate-800/50 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 outline-none focus:border-sky-500 w-44"
          />
          <button onClick={load} disabled={loading} className="text-[11px] text-sky-400 hover:text-sky-300 font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50">
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} /> Muat ulang
          </button>
        </div>
      </div>

      {compareList.length === 2 && (
        <ComparePanel
          a={compareList[0]}
          b={compareList[1]}
          qa={compareQueues[compareList[0].id] || null}
          qb={compareQueues[compareList[1].id] || null}
          onClose={() => setCompareIds([])}
        />
      )}
      {compareIds.length > 0 && compareList.length < 2 && (
        <div className="text-[10px] text-sky-400/80 flex items-center gap-1.5">
          <GitCompareArrows className="w-3 h-3" /> Pilih 1 negara lagi untuk dibanding ({compareIds.length}/2)
          <button onClick={() => setCompareIds([])} className="underline cursor-pointer">batal</button>
        </div>
      )}

      <div className="overflow-x-auto border border-slate-800/50 rounded-xl">
        <table className="w-full text-[11px] min-w-[900px]">
          <thead className="bg-[#07080E] text-[9px] uppercase tracking-wider border-b border-slate-800/25">
            <tr>
              <th className="px-2 py-2 text-left font-bold text-slate-500">Compare</th>
              {headerCell('Country', 'name', 'text-left')}
              {headerCell('emp%')}
              {headerCell('Mkt%')}
              {headerCell('Mgr%')}
              <th className="px-2 py-2 font-bold text-slate-500 text-left">Resource</th>
              {headerCell('Dev', 'dev')}
              {headerCell('Pop', 'pop')}
              {headerCell('Active', 'active')}
              {headerCell('Wealth', 'wealth')}
              <th className="px-2 py-2 text-left font-bold text-slate-500">Alliance</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/40">
            {loading && entries.length === 0 ? (
              <tr><td colSpan={11} className="py-8 text-center text-xs text-slate-600 animate-pulse">Memuat data negara…</td></tr>
            ) : filtered.length === 0 ? (
              <tr><td colSpan={11} className="py-8 text-center text-xs text-slate-600">Tidak ketemu.</td></tr>
            ) : filtered.map((entry) => {
              const primaryResource = entry.resources?.[0] || null;
              return (
                <tr
                  key={entry.id}
                  className="hover:bg-slate-900/40 transition cursor-pointer [content-visibility:auto] [contain-intrinsic-size:auto_32px]"
                  onClick={() => navigate(`/negara/${entry.id}`)}
                >
                  <td className="px-2 py-1.5" onClick={(event) => event.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={compareIds.includes(entry.id)}
                      onChange={() => toggleCompare(entry.id)}
                      title="Bandingkan"
                      className="w-3.5 h-3.5 accent-sky-500 cursor-pointer"
                    />
                  </td>
                  <td className="px-2 py-1.5 font-bold text-white whitespace-nowrap">
                    <span className="inline-flex items-center gap-1.5">
                      <CountryFlag code={entry.code} name={entry.name} />
                      {entry.name}
                    </span>
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono text-slate-300">{entry.taxIncome != null ? `${entry.taxIncome}%` : '—'}</td>
                  <td className="px-2 py-1.5 text-right font-mono text-slate-300">{entry.taxMarket != null ? `${entry.taxMarket}%` : '—'}</td>
                  <td className="px-2 py-1.5 text-right font-mono text-slate-300">{entry.taxSelf != null ? `${entry.taxSelf}%` : '—'}</td>
                  <td className="px-2 py-1.5 whitespace-nowrap">
                    {primaryResource ? (
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          navigate(`/negara/${entry.id}#resource-${slugify(primaryResource.name)}`);
                        }}
                        className="text-slate-300 hover:text-emerald-300 underline decoration-slate-700 underline-offset-2 cursor-pointer"
                        title={`Lihat detail ${primaryResource.name}`}
                      >
                        {primaryResource.name}
                      </button>
                    ) : <span className="text-slate-600">—</span>}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono text-slate-300 whitespace-nowrap">
                    {fmtNum(entry.dev)}<DeltaBadge pct={entry.change?.dev} />
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono text-slate-300 whitespace-nowrap">
                    {fmtInt(entry.pop)}<DeltaBadge pct={entry.change?.pop} />
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono text-slate-300 whitespace-nowrap">
                    {fmtInt(entry.active)}<DeltaBadge pct={entry.change?.active} />
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono font-black text-amber-300 whitespace-nowrap">
                    {fmtCompact(entry.wealth)}<DeltaBadge pct={entry.change?.wealth} />
                  </td>
                  <td className="px-2 py-1.5 whitespace-nowrap">
                    {entry.alliance ? (
                      <span className="inline-flex items-center gap-1.5 text-slate-300 max-w-[180px]" title={entry.alliance.id}>
                        <span className="truncate text-[10px]">{entry.alliance.name}</span>
                      </span>
                    ) : <span className="text-slate-600">—</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ComparePanel({ a, b, qa, qb, onClose }: {
  a: CountryEntry;
  b: CountryEntry;
  qa: { buyLocked: number; buyCount: number; sellExpected: number; sellCount: number } | null;
  qb: { buyLocked: number; buyCount: number; sellExpected: number; sellCount: number } | null;
  onClose: () => void;
}) {
  const rows: { label: string; fa: string; fb: string; win: 0 | 1 | 2 }[] = [];
  const compare = (label: string, va: number | null, vb: number | null, format: (value: number | null) => string) => {
    const na = Number(va) || 0;
    const nb = Number(vb) || 0;
    rows.push({ label, fa: format(va), fb: format(vb), win: na === nb ? 0 : (na > nb ? 1 : 2) });
  };
  compare('Wealth', a.wealth, b.wealth, fmtCompact);
  compare('Dev', a.dev, b.dev, (value) => fmtNum(value));
  compare('Pop', a.pop, b.pop, (value) => fmtInt(value));
  compare('Active', a.active, b.active, (value) => fmtInt(value));
  if (qa || qb) {
    compare('Buy Terkunci', qa?.buyLocked ?? null, qb?.buyLocked ?? null, fmtCompact);
    compare('Sell Ekspektasi', qa?.sellExpected ?? null, qb?.sellExpected ?? null, fmtCompact);
    compare(
      'Total Terkunci',
      qa ? qa.buyLocked + qa.sellExpected : null,
      qb ? qb.buyLocked + qb.sellExpected : null,
      fmtCompact
    );
  }

  const cell = (value: string, win: boolean) => (
    <span className={`font-mono font-bold ${win ? 'text-emerald-400' : 'text-slate-300'}`}>{value}{win ? ' ▲' : ''}</span>
  );

  return (
    <div className="border border-sky-500/20 bg-sky-950/10 rounded-xl p-3">
      <div className="flex items-center justify-between mb-2">
        <div className="text-[10px] font-bold text-sky-400 uppercase tracking-wider flex items-center gap-1.5">
          <GitCompareArrows className="w-3.5 h-3.5" /> Banding
        </div>
        <button onClick={onClose} className="text-slate-500 hover:text-white cursor-pointer"><X className="w-4 h-4" /></button>
      </div>
      <div className="grid grid-cols-3 gap-2 text-[11px] items-center">
        <div className="font-black text-white flex items-center gap-1.5"><CountryFlag code={a.code} name={a.name} />{a.name}</div>
        <div />
        <div className="font-black text-white flex items-center gap-1.5"><CountryFlag code={b.code} name={b.name} />{b.name}</div>
        {rows.map((row) => (
          <React.Fragment key={row.label}>
            <div className="text-right">{cell(row.fa, row.win === 1)}</div>
            <div className="text-center text-[9px] uppercase tracking-wider text-slate-500 font-bold">{row.label}</div>
            <div>{cell(row.fb, row.win === 2)}</div>
          </React.Fragment>
        ))}
        <div className="text-right text-[10px] text-slate-400">{a.alliance?.name || '—'}</div>
        <div className="text-center text-[9px] uppercase tracking-wider text-slate-500 font-bold">Alliance</div>
        <div className="text-[10px] text-slate-400">{b.alliance?.name || '—'}</div>
      </div>
    </div>
  );
}
