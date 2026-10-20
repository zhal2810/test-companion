import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { RefreshCw, X, ArrowUpDown, GitCompareArrows } from 'lucide-react';
import ItemIcon from './ItemIcon';

interface AllyMate { id: string; name: string | null; code: string | null }
interface AllianceInfo { id: string; name: string; avatarUrl: string | null }
interface EnemyInfo { id: string; name: string | null; code: string | null }
interface PactInfo { id: string; name: string | null; code: string | null }

interface CountryEntry {
  id: string;
  name: string;
  code: string | null;
  taxIncome: number | null;
  taxMarket: number | null;
  taxSelf: number | null;
  item: string | null;
  bonus: number | null;
  dev: number | null;
  pop: number | null;
  active: number | null;
  wealth: number | null;
  wealthRank: number | null;
  wealthPerCapita: number | null;
  alliance: AllianceInfo | null;
  mates: AllyMate[];
  enemy: EnemyInfo | null;
  pactCount: number;
  pacts: PactInfo[];
  capturedAt: string | null;
  prev: { wealth: number | null; dev: number | null; pop: number | null; active: number | null } | null;
  change: { wealth: number | null; dev: number | null; pop: number | null; active: number | null } | null;
}

interface RegionRow {
  region_id: string;
  code: string | null;
  name: string | null;
  development: number | null;
  base_development: number | null;
  deposit_type: string | null;
  deposit_bonus_percent: number | null;
  current_population: number | null;
  lvl_base: number | null;
  lvl_bunker: number | null;
  lvl_pacification_center: number | null;
  has_active_battle: boolean | null;
}

function fmtNum(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—';
  return Number(v).toLocaleString('id-ID', { maximumFractionDigits: digits });
}

// Format kompak ala game: 32135 -> 32,1k
function fmtCompact(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—';
  const n = Number(v);
  const abs = Math.abs(n);
  if (abs >= 1000) {
    return (n / 1000).toLocaleString('id-ID', { maximumFractionDigits: 1 }) + 'k';
  }
  return n.toLocaleString('id-ID', { maximumFractionDigits: 2 });
}

function fmtInt(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—';
  return Math.round(Number(v)).toLocaleString('id-ID');
}

function DeltaBadge({ pct }: { pct: number | null | undefined }) {
  if (pct === null || pct === undefined || !Number.isFinite(Number(pct))) return null;
  const n = Number(pct);
  if (Math.abs(n) < 0.005) return <span className="text-[8px] font-mono text-slate-600"> ±0</span>;
  const up = n > 0;
  return (
    <span className={`text-[8px] font-mono font-bold ${up ? 'text-emerald-400' : 'text-rose-400'}`}>
      {' '}{up ? '▲' : '▼'}{Math.abs(n) >= 10 ? Math.abs(n).toFixed(0) : Math.abs(n).toFixed(1)}%
    </span>
  );
}

function Flag({ code, name }: { code: string | null | undefined; name?: string }) {
  // Game memakai 'uk' untuk United Kingdom, tapi flagcdn + emoji butuh ISO 'gb'.
  const clean = String(code || '').trim().toLowerCase();
  const iso = clean === 'uk' ? 'gb' : clean;
  const [err, setErr] = useState(false);
  if (!iso || iso.length !== 2 || err) {
    const emoji = iso.length === 2
      ? String.fromCodePoint(0x1f1e6 + iso.toUpperCase().charCodeAt(0) - 65, 0x1f1e6 + iso.toUpperCase().charCodeAt(1) - 65)
      : '🏳️';
    return <span className="text-[11px] leading-none" title={name || ''}>{emoji}</span>;
  }
  return (
    <img
      src={`https://flagcdn.com/w40/${iso}.png`}
      alt={name || iso}
      title={name || ''}
      loading="lazy"
      decoding="async"
      onError={() => setErr(true)}
      className="w-4.5 h-3.5 object-cover rounded shadow-sm border border-slate-800/40 inline-block align-middle shrink-0"
    />
  );
}

type SortKey = 'wealth' | 'dev' | 'pop' | 'active' | 'name';

export default function CountriesPanel() {
  const [entries, setEntries] = useState<CountryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [prevDay, setPrevDay] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('wealth');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [drawerId, setDrawerId] = useState<string | null>(null);
  const [compareQueues, setCompareQueues] = useState<Record<string, { buyLocked: number; buyCount: number; sellExpected: number; sellCount: number }>>({});
  const [regions, setRegions] = useState<RegionRow[]>([]);
  const [regionsLoading, setRegionsLoading] = useState(false);
  const [queue, setQueue] = useState<{ buyLocked: number; buyCount: number; sellExpected: number; sellCount: number } | null>(null);
  const [queueLoading, setQueueLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/tracker/countries');
      const json = await res.json();
      if (json?.success && Array.isArray(json?.data?.countries)) {
        setEntries(json.data.countries as CountryEntry[]);
        setPrevDay(json.data.prevDay || null);
      } else {
        setEntries([]);
      }
    } catch {
      setEntries([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  useEffect(() => {
    if (!drawerId) { setRegions([]); return; }
    setRegionsLoading(true);
    fetch(`/api/tracker/country-regions?countryId=${encodeURIComponent(drawerId)}`)
      .then((r) => r.json())
      .then((j) => setRegions(Array.isArray(j?.data?.regions) ? j.data.regions : []))
      .catch(() => setRegions([]))
      .finally(() => setRegionsLoading(false));
  }, [drawerId]);

  // Antrian order negara (uang terkunci di bid/offer) — agregat saja, tanpa nama.
  useEffect(() => {
    if (!drawerId) { setQueue(null); return; }
    setQueueLoading(true);
    fetch(`/api/tracker/open-orders?countryId=${encodeURIComponent(drawerId)}`)
      .then((r) => r.json())
      .then((j) => {
        const d = j?.data;
        if (j?.success && d) {
          setQueue({
            buyLocked: Number(d.buyLocked) || 0,
            buyCount: Number(d.buyCount) || 0,
            sellExpected: Number(d.sellExpected) || 0,
            sellCount: Number(d.sellCount) || 0,
          });
        } else {
          setQueue(null);
        }
      })
      .catch(() => setQueue(null))
      .finally(() => setQueueLoading(false));
  }, [drawerId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? entries.filter((e) => e.name.toLowerCase().includes(q) || (e.code || '').toLowerCase() === q)
      : [...entries];
    const val = (e: CountryEntry): number => {
      switch (sortKey) {
        case 'wealth': return Number(e.wealth) || 0;
        case 'dev': return Number(e.dev) || 0;
        case 'pop': return Number(e.pop) || 0;
        case 'active': return Number(e.active) || 0;
        case 'name': return 0;
      }
    };
    list.sort((a, b) => {
      if (sortKey === 'name') {
        const c = a.name.localeCompare(b.name);
        return sortDir === 'asc' ? c : -c;
      }
      const d = val(b) - val(a);
      return sortDir === 'desc' ? d : -d;
    });
    return list;
  }, [entries, query, sortKey, sortDir]);

  const toggleCompare = (id: string) => {
    setCompareIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 2) return [prev[1], id];
      return [...prev, id];
    });
  };

  const compareList = useMemo(
    () => compareIds.map((id) => entries.find((e) => e.id === id)).filter(Boolean) as CountryEntry[],
    [compareIds, entries]
  );

  // Antrian terkunci untuk 2 negara yang dibanding (agregat, tanpa nama).
  useEffect(() => {
    if (compareList.length !== 2) { setCompareQueues({}); return; }
    let cancelled = false;
    Promise.all(compareList.map(async (c) => {
      try {
        const r = await fetch(`/api/tracker/open-orders?countryId=${encodeURIComponent(c.id)}`);
        const j = await r.json();
        const d = j?.data;
        if (!j?.success || !d) return [c.id, null] as const;
        return [c.id, {
          buyLocked: Number(d.buyLocked) || 0,
          buyCount: Number(d.buyCount) || 0,
          sellExpected: Number(d.sellExpected) || 0,
          sellCount: Number(d.sellCount) || 0,
        }] as const;
      } catch {
        return [c.id, null] as const;
      }
    })).then((pairs) => {
      if (cancelled) return;
      const map: Record<string, { buyLocked: number; buyCount: number; sellExpected: number; sellCount: number }> = {};
      for (const [id, q] of pairs) if (q) map[id] = q;
      setCompareQueues(map);
    });
    return () => { cancelled = true; };
  }, [compareList]);

  const drawer = drawerId ? entries.find((e) => e.id === drawerId) || null : null;

  const snapshotAge = useMemo(() => {
    const ts = entries.map((e) => e.capturedAt).filter(Boolean).sort().reverse()[0];
    if (!ts) return null;
    const mins = Math.round((Date.now() - new Date(ts).getTime()) / 60000);
    if (mins < 60) return `${mins} mnt lalu`;
    const h = Math.round(mins / 60);
    if (h < 48) return `${h} jam lalu`;
    return `${Math.round(h / 24)} hari lalu`;
  }, [entries]);

  const headerCell = (label: string, key: SortKey | null = null, className = '') => (
    <th
      className={`px-2 py-2 font-bold text-slate-500 whitespace-nowrap ${key ? 'cursor-pointer hover:text-slate-300' : ''} ${className}`}
      onClick={key ? () => { if (sortKey === key) setSortDir((d) => (d === 'desc' ? 'asc' : 'desc')); else { setSortKey(key); setSortDir(key === 'name' ? 'asc' : 'desc'); } } : undefined}
    >
      <span className="inline-flex items-center gap-0.5">
        {label}
        {key && sortKey === key && <ArrowUpDown className="w-2.5 h-2.5" />}
      </span>
    </th>
  );

  const cellNum = (v: number | null | undefined, digits = 2, mono = true) => (
    <td className={`px-2 py-1.5 text-right ${mono ? 'font-mono' : ''} text-[11px] text-slate-300 whitespace-nowrap`}>{fmtNum(v, digits)}</td>
  );

  return (
    <div className="bg-[#10121A]/80 backdrop-blur-md border border-slate-800/80 rounded-xl p-3 md:p-4 text-slate-100 shadow-xl space-y-3">
      {/* HEADER */}
      <div className="flex items-center justify-between gap-3 flex-wrap border-b border-slate-800/80 pb-3">
        <div>
          <h3 className="text-sm font-bold tracking-tight text-white uppercase">Negara</h3>
          <p className="text-[10px] text-slate-500">
            {entries.length} negara {snapshotAge ? `· snapshot ${snapshotAge}` : ''}{prevDay ? ` · delta vs ${prevDay}` : ' · delta — (belum ada snapshot kemarin)'}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari negara / code…"
            className="bg-[#08090C] border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 outline-none focus:border-sky-500 w-44"
          />
          <button onClick={load} disabled={loading} className="text-[11px] text-sky-400 hover:text-sky-300 font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50">
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} /> Muat ulang
          </button>
        </div>
      </div>

      {/* BANDING */}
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

      {/* TABEL */}
      <div className="overflow-x-auto border border-slate-800/70 rounded-xl">
        <table className="w-full text-[11px] min-w-[880px]">
          <thead className="bg-[#07080E] text-[9px] uppercase tracking-wider border-b border-slate-800/70">
            <tr>
              <th className="px-2 py-2 text-left font-bold text-slate-500">Compare</th>
              {headerCell('Country', 'name', 'text-left')}
              {headerCell('Inc%')}
              {headerCell('Mkt%')}
              <th className="px-2 py-2 font-bold text-slate-500">Item</th>
              <th className="px-2 py-2 font-bold text-slate-500">Bonus%</th>
              {headerCell('Dev', 'dev')}
              {headerCell('Pop', 'pop')}
              {headerCell('Active', 'active')}
              {headerCell('Wealth', 'wealth')}
              <th className="px-2 py-2 text-left font-bold text-slate-500">Alliance</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/40">
            {loading && entries.length === 0 ? (
              <tr><td colSpan={12} className="py-8 text-center text-xs text-slate-600 animate-pulse">Memuat data negara…</td></tr>
            ) : filtered.length === 0 ? (
              <tr><td colSpan={12} className="py-8 text-center text-xs text-slate-600">Tidak ketemu.</td></tr>
            ) : filtered.map((e) => (
              <tr key={e.id} className="hover:bg-slate-900/40 transition cursor-pointer [content-visibility:auto] [contain-intrinsic-size:auto_32px]" onClick={() => setDrawerId(e.id)}>
                <td className="px-2 py-1.5" onClick={(ev) => ev.stopPropagation()}>
                  <input
                    type="checkbox"
                    checked={compareIds.includes(e.id)}
                    onChange={() => toggleCompare(e.id)}
                    title="Bandingkan"
                    className="w-3.5 h-3.5 accent-sky-500 cursor-pointer"
                  />
                </td>
                <td className="px-2 py-1.5 font-bold text-white whitespace-nowrap">
                  <span className="inline-flex items-center gap-1.5"><Flag code={e.code} name={e.name} />{e.name}</span>
                </td>
                <td className="px-2 py-1.5 text-right font-mono text-slate-300">{e.taxIncome != null ? `${e.taxIncome}%` : '—'}</td>
                <td className="px-2 py-1.5 text-right font-mono text-slate-300">{e.taxMarket != null ? `${e.taxMarket}%` : '—'}</td>
                <td className="px-2 py-1.5">
                  {e.item ? (
                    <span className="inline-flex items-center gap-1 text-slate-300">
                      <ItemIcon itemCode={e.item} size="sm" className="w-4 h-4 object-contain" />{e.item}
                    </span>
                  ) : <span className="text-slate-600">—</span>}
                </td>
                <td className="px-2 py-1.5 text-right font-mono text-slate-300">{e.bonus != null ? `${e.bonus}%` : '—'}</td>
                <td className="px-2 py-1.5 text-right font-mono text-slate-300 whitespace-nowrap">
                  {fmtNum(e.dev)}<DeltaBadge pct={e.change?.dev} />
                </td>
                <td className="px-2 py-1.5 text-right font-mono text-slate-300 whitespace-nowrap">
                  {fmtInt(e.pop)}<DeltaBadge pct={e.change?.pop} />
                </td>
                <td className="px-2 py-1.5 text-right font-mono text-slate-300 whitespace-nowrap">
                  {fmtInt(e.active)}<DeltaBadge pct={e.change?.active} />
                </td>
                <td className="px-2 py-1.5 text-right font-mono font-black text-amber-300 whitespace-nowrap">
                  {fmtCompact(e.wealth)}<DeltaBadge pct={e.change?.wealth} />
                </td>
                <td className="px-2 py-1.5 whitespace-nowrap">
                  {e.alliance ? (
                    <span className="inline-flex items-center gap-1.5 text-slate-300 max-w-[160px]">
                      {e.alliance.avatarUrl ? (
                        <img src={e.alliance.avatarUrl} alt="" loading="lazy" className="w-4 h-4 rounded-full object-cover border border-slate-700 shrink-0" />
                      ) : null}
                      <span className="truncate text-[10px]">{e.alliance.name}</span>
                    </span>
                  ) : <span className="text-slate-600">—</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* DRAWER (portal: lepas dari ancestor transform/backdrop agar fixed = viewport) */}
      {drawer && createPortal(
        <div className="fixed inset-0 z-50">
          <div className="absolute inset-0 bg-black/60" onClick={() => setDrawerId(null)} />
          <div className="absolute inset-y-0 right-0 w-full max-w-md bg-[#0C0D13] border-l border-slate-800 overflow-y-auto p-4 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <Flag code={drawer.code} name={drawer.name} />
                <div>
                  <div className="text-sm font-bold text-white">{drawer.name}</div>
                  <div className="text-[10px] text-slate-500 font-mono">
                    {(drawer.code || '').toUpperCase()} · snapshot {drawer.capturedAt ? new Date(drawer.capturedAt).toLocaleDateString('id-ID', { day: '2-digit', month: 'short' }) : '—'}
                  </div>
                </div>
              </div>
              <button onClick={() => setDrawerId(null)} className="text-slate-500 hover:text-white cursor-pointer p-1"><X className="w-5 h-5" /></button>
            </div>

            {/* RINGKASAN */}
            <div className="grid grid-cols-3 gap-2 text-center">
              <StatBox label="Wealth" value={fmtCompact(drawer.wealth)} sub={drawer.change?.wealth != null ? `${drawer.change.wealth >= 0 ? '+' : ''}${drawer.change.wealth.toFixed(1)}%` : undefined} accent="text-amber-300" />
              <StatBox label="Dev" value={fmtNum(drawer.dev)} sub={drawer.change?.dev != null ? `${drawer.change.dev >= 0 ? '+' : ''}${drawer.change.dev.toFixed(1)}%` : undefined} />
              <StatBox label="Pop" value={fmtInt(drawer.pop)} sub={drawer.change?.pop != null ? `${drawer.change.pop >= 0 ? '+' : ''}${drawer.change.pop.toFixed(1)}%` : undefined} />
              <StatBox label="Active" value={fmtInt(drawer.active)} sub={drawer.change?.active != null ? `${drawer.change.active >= 0 ? '+' : ''}${drawer.change.active.toFixed(1)}%` : undefined} />
              <StatBox label="Pajak" value={`${drawer.taxIncome ?? '—'}/${drawer.taxMarket ?? '—'}/${drawer.taxSelf ?? '—'}`} />
            </div>

            {/* ALIANSI */}
            <section>
              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">Aliansi</div>
              {drawer.alliance ? (
                <div className="flex items-center gap-2 bg-slate-900/40 border border-slate-800 rounded-lg p-2">
                  {drawer.alliance.avatarUrl && <img src={drawer.alliance.avatarUrl} alt="" loading="lazy" className="w-8 h-8 rounded-full object-cover border border-slate-700 shrink-0" />}
                  <div className="text-xs font-bold text-white">{drawer.alliance.name}</div>
                </div>
              ) : <div className="text-[11px] text-slate-600">Tanpa aliansi.</div>}
              {drawer.mates.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {drawer.mates.map((m) => (
                    <span key={m.id} className="inline-flex items-center gap-1 text-[10px] bg-slate-900 border border-slate-800 rounded-full px-2 py-0.5 text-slate-300">
                      <Flag code={m.code} name={m.name || ''} />{m.name || m.id.slice(0, 8)}
                    </span>
                  ))}
                </div>
              )}
            </section>

            {/* ANTRIAN ORDER (uang terkunci, tanpa nama) */}
            <section>
              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                Antrian Order · Uang Terkunci
              </div>
              {queueLoading && !queue ? (
                <div className="text-[11px] text-slate-600 animate-pulse">Memuat antrian…</div>
              ) : !queue ? (
                <div className="text-[11px] text-slate-600">Antrian tidak tersedia.</div>
              ) : (
                <>
                  <div className="flex items-center gap-2 mb-1.5">
                    <div className="flex-1 h-2 rounded-full overflow-hidden flex bg-[#0A0C10] border border-slate-800">
                      <div
                        className="bg-emerald-500/80 transition-all duration-500"
                        style={{ width: `${queue.buyLocked + queue.sellExpected > 0 ? (queue.buyLocked / (queue.buyLocked + queue.sellExpected)) * 100 : 50}%` }}
                      />
                      <div
                        className="bg-rose-500/80 transition-all duration-500"
                        style={{ width: `${queue.buyLocked + queue.sellExpected > 0 ? (queue.sellExpected / (queue.buyLocked + queue.sellExpected)) * 100 : 50}%` }}
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-lg border border-emerald-500/15 bg-emerald-950/10 px-2 py-1.5">
                      <div className="text-[8px] uppercase tracking-wider text-emerald-500/70 font-bold">Buy ({queue.buyCount})</div>
                      <div className="text-xs font-mono font-black text-emerald-400">{fmtCompact(queue.buyLocked)}</div>
                    </div>
                    <div className="rounded-lg border border-rose-500/15 bg-rose-950/10 px-2 py-1.5">
                      <div className="text-[8px] uppercase tracking-wider text-rose-500/70 font-bold">Sell ({queue.sellCount})</div>
                      <div className="text-xs font-mono font-black text-rose-400">{fmtCompact(queue.sellExpected)}</div>
                    </div>
                    <div className="rounded-lg border border-slate-800 bg-slate-900/20 px-2 py-1.5">
                      <div className="text-[8px] uppercase tracking-wider text-slate-500 font-bold">Terkunci</div>
                      <div className="text-xs font-mono font-black text-slate-200">{fmtCompact(queue.buyLocked + queue.sellExpected)}</div>
                    </div>
                  </div>
                  <div className="text-[9px] text-slate-600 mt-1">Agregat saja — nama pemilik disembunyikan.</div>
                </>
              )}
            </section>

            {/* PACT + MUSUH */}
            <section className="grid grid-cols-1 gap-2">
              <div>
                <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">Defensive Pact ({drawer.pactCount})</div>
                {drawer.pacts.length === 0
                  ? <div className="text-[11px] text-slate-600">—</div>
                  : (
                    <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto">
                      {drawer.pacts.map((p) => (
                        <span key={p.id} className="inline-flex items-center gap-1 text-[10px] bg-slate-900 border border-slate-800 rounded-full px-2 py-0.5 text-slate-300">
                          <Flag code={p.code} name={p.name || ''} />{p.name || p.id.slice(0, 8)}
                        </span>
                      ))}
                    </div>
                  )}
              </div>
              <div className="text-[11px] text-slate-400">
                Musuh: {drawer.enemy ? <span className="inline-flex items-center gap-1 text-rose-400 font-bold"><Flag code={drawer.enemy.code} name={drawer.enemy.name || ''} />{drawer.enemy.name || drawer.enemy.id.slice(0, 8)}</span> : '—'}
                {drawer.item && <span className="ml-3">Spesialis: <span className="text-slate-200 font-bold">{drawer.item}</span></span>}
              </div>
            </section>

            {/* REGIONS */}
            <section>
              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                Regions {regions.length > 0 && <span className="text-slate-600">({regions.length})</span>}
              </div>
              {regionsLoading ? (
                <div className="text-[11px] text-slate-600 animate-pulse">Memuat regions…</div>
              ) : regions.length === 0 ? (
                <div className="text-[11px] text-slate-600">Tidak ada data region.</div>
              ) : (
                <div className="space-y-1 max-h-72 overflow-y-auto">
                  {regions.map((r) => (
                    <div key={r.region_id} className="flex items-center justify-between gap-2 bg-slate-900/40 border border-slate-800/60 rounded-lg px-2 py-1.5 text-[11px]">
                      <span className="text-slate-200 font-bold truncate">
                        {r.name || r.code || r.region_id.slice(0, 8)}
                        {r.has_active_battle ? <span className="ml-1.5 text-[8px] text-rose-400 font-black">⚔</span> : null}
                      </span>
                      <span className="font-mono text-slate-400 whitespace-nowrap text-[10px]">
                        dev {fmtNum(r.development, 1)}{r.deposit_type ? ` · ${r.deposit_type}${r.deposit_bonus_percent ? ` +${r.deposit_bonus_percent}%` : ''}` : ''}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

function StatBox({ label, value, sub, accent = 'text-slate-200' }: { label: string; value: string; sub?: string; accent?: string }) {
  return (
    <div className="bg-slate-900/40 border border-slate-800 rounded-lg px-2 py-1.5">
      <div className="text-[8px] uppercase tracking-wider text-slate-500 font-bold">{label}</div>
      <div className={`text-xs font-mono font-black ${accent}`}>{value}</div>
      {sub && <div className="text-[9px] font-mono text-slate-400">{sub}</div>}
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
  const cmp = (label: string, va: number | null, vb: number | null, fmt: (v: number | null) => string) => {
    const na = Number(va) || 0;
    const nb = Number(vb) || 0;
    rows.push({ label, fa: fmt(va), fb: fmt(vb), win: na === nb ? 0 : (na > nb ? 1 : 2) });
  };
  cmp('Wealth', a.wealth, b.wealth, fmtCompact);
  cmp('Dev', a.dev, b.dev, (v) => fmtNum(v));
  cmp('Pop', a.pop, b.pop, (v) => fmtInt(v));
  cmp('Active', a.active, b.active, (v) => fmtInt(v));
  if (qa || qb) {
    cmp('Buy Terkunci', qa?.buyLocked ?? null, qb?.buyLocked ?? null, fmtCompact);
    cmp('Sell Ekspektasi', qa?.sellExpected ?? null, qb?.sellExpected ?? null, fmtCompact);
    cmp(
      'Total Terkunci',
      qa ? qa.buyLocked + qa.sellExpected : null,
      qb ? qb.buyLocked + qb.sellExpected : null,
      fmtCompact
    );
  }

  const cell = (v: string, win: boolean) => (
    <span className={`font-mono font-bold ${win ? 'text-emerald-400' : 'text-slate-300'}`}>{v}{win ? ' ▲' : ''}</span>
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
        <div className="font-black text-white flex items-center gap-1.5"><Flag code={a.code} name={a.name} />{a.name}</div>
        <div />
        <div className="font-black text-white flex items-center gap-1.5"><Flag code={b.code} name={b.name} />{b.name}</div>
        {rows.map((r) => (
          <React.Fragment key={r.label}>
            <div className="text-right">{cell(r.fa, r.win === 1)}</div>
            <div className="text-center text-[9px] uppercase tracking-wider text-slate-500 font-bold">{r.label}</div>
            <div>{cell(r.fb, r.win === 2)}</div>
          </React.Fragment>
        ))}
        <div className="text-right text-[10px] text-slate-400">{a.alliance?.name || '—'}</div>
        <div className="text-center text-[9px] uppercase tracking-wider text-slate-500 font-bold">Alliance</div>
        <div className="text-[10px] text-slate-400">{b.alliance?.name || '—'}</div>
      </div>
    </div>
  );
}
