import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw, Trophy } from 'lucide-react';
import { flagImgUrl, isoForCountry } from '../utils/countryFlag';

function fmtNumber(n: any): string {
  const v = Number(n) || 0;
  if (!Number.isFinite(v)) return '—';
  return v.toLocaleString('id-ID', { maximumFractionDigits: 0 });
}

type GroupKey = 'player' | 'mu' | 'country';
const GROUPS: { key: GroupKey; label: string }[] = [
  { key: 'player', label: 'User' },
  { key: 'mu', label: 'MU' },
  { key: 'country', label: 'Country' },
];

// Leaderboard "Top damage · Today" dengan filter 3 kategori terpisah:
// User / MU / Country — masing-masing diperingkat berdasarkan total
// damage hari ini dari endpoint /api/tracker/top-damage?group=...
export default function TopDamagePanel({ limit = 10, embedded = false }: { limit?: number; embedded?: boolean }) {
  const [group, setGroup] = useState<GroupKey>('player');
  const [rows, setRows] = useState<any[]>([]);
  const [date, setDate] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const rowsRef = useRef<any[]>([]);

  const load = (g: GroupKey) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    fetch(`/api/tracker/top-damage?group=${g}&limit=${limit}`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null) as Promise<any>)
      .then((json: any) => {
        if (controller.signal.aborted) return;
        if (json?.success && Array.isArray(json.data?.rows)) {
          setRows(json.data.rows);
          setDate(String(json.data.date || ''));
        } else {
          // Response non-OK: kosongkan supaya label grup tidak menyesatkan.
          setRows([]);
        }
      })
      .catch((err) => {
        if (err?.name === 'AbortError' || controller.signal.aborted) return;
        // Network error: kosongkan, bukan sisa data grup lain.
        setRows([]);
      })
      .finally(() => {
        if (abortRef.current === controller && !controller.signal.aborted) {
          setLoading(false);
        }
      });
  };

  rowsRef.current = rows;

  useEffect(() => {
    // Jangan kosongkan rows saat grup berubah: rows lama tampil sambil
    // request baru berjalan (flicker hilang). Rows dikosongkan hanya saat
    // pertama mount (tanpa data) atau saat fetch gagal.
    if (rowsRef.current.length === 0) setRows([]);
    load(group);
    return () => {
      abortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group, limit]);

  const shell = embedded
    ? 'mt-3 border-t border-slate-800/60 pt-2.5'
    : 'bg-[#0C0D13] border border-slate-800/50 rounded-xl p-3';

  const renderRow = (r: any, i: number) => {
    if (group === 'country') {
      const iso = r.countryCode ? isoForCountry(r.countryCode, r.countryName) || String(r.countryCode).toLowerCase() : '';
      return (
        <div key={`${group}-${r.countryId || i}`} className="flex items-center gap-2 rounded-lg border border-slate-800/50 bg-[#0A0B10] px-2.5 py-1.5 text-[11px]">
          <span className="shrink-0 w-5 text-slate-500 font-mono">#{i + 1}</span>
          {iso && flagImgUrl(iso) && (
            <img src={flagImgUrl(iso)} alt={r.countryName || ''} loading="lazy" className="w-5 h-4 object-cover rounded-[2px] shrink-0" />
          )}
          <span className="truncate min-w-0 text-slate-200 font-semibold" title={r.countryName || r.countryCode}>
            {r.countryName || r.countryCode || '—'}
          </span>
          <span className="text-slate-500 shrink-0">{r.battles} battle · {fmtNumber(r.players)} player</span>
          <span className="ml-auto shrink-0 text-rose-300 font-bold font-mono">{fmtNumber(r.totalDamage)}</span>
        </div>
      );
    }
    if (group === 'mu') {
      const showTag = Boolean(r.muTag && r.muTag !== r.muName);
      return (
        <div key={`${group}-${r.muId || i}`} className="flex items-center gap-2 rounded-lg border border-slate-800/50 bg-[#0A0B10] px-2.5 py-1.5 text-[11px]">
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
      <div key={`${group}-${r.userId || i}`} className="flex items-center gap-2 rounded-lg border border-slate-800/50 bg-[#0A0B10] px-2.5 py-1.5 text-[11px]">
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
  };

  return (
    <div className={shell}>
      <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500 uppercase tracking-wider font-bold mb-2">
        <Trophy className="w-3.5 h-3.5 text-amber-400" />
        <span>Top damage · Today</span>
        {date && <span className="text-slate-600 normal-case tracking-normal font-mono">{date}</span>}
        <span className="ml-auto flex items-center gap-1">
          {GROUPS.map((g) => (
            <button
              key={g.key}
              type="button"
              onClick={() => setGroup(g.key)}
              className={`px-2 py-0.5 rounded-md border text-[10px] font-bold normal-case tracking-normal ${
                group === g.key
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : 'border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              {g.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => load(group)}
            disabled={loading}
            className="text-slate-500 hover:text-slate-300 disabled:opacity-40 ml-1"
            title="Muat ulang"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </span>
      </div>

      {rows.length === 0 ? (
        <p className="text-[10px] text-slate-600">
          {loading ? 'Memuat top damage…' : 'Belum ada data top damage hari ini.'}
        </p>
      ) : (
        <div className="space-y-1">{rows.map(renderRow)}</div>
      )}
    </div>
  );
}
