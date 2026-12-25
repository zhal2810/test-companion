import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, Search, Factory, AlertCircle, ChevronDown } from 'lucide-react';

interface CompanyEstimate {
  company_id: string;
  item_code?: string;
  production?: number | null;
  toolboxes?: number | null;
  wage_cost?: number | null;
  manager_cost?: number | null;
  cap?: number | null;
  engine_multiplier?: number | null;
  production_per_point?: number | null;
  observed_at?: string | null;
}

interface CompanyRow {
  factory_id: string;
  owner_id?: string;
  name?: string;
  item_code?: string;
  production?: number;
  worker_count?: number;
  updated_at?: string;
  estimate?: CompanyEstimate | null;
}

interface CompaniesResponse {
  success: boolean;
  count: number;
  total: number;
  updatedAt: string;
  data: CompanyRow[];
  error?: string;
}

const shortId = (value?: string) => (value ? value.slice(0, 8) : '—');

const fmtNum = (value?: number | null, digits = 2) => {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  return Number(value).toLocaleString('id-ID', { maximumFractionDigits: digits });
};

const fmtTime = (value?: string | null) => {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' });
};

export default function CompaniesPanel() {
  const [rows, setRows] = useState<CompanyRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'production' | 'name'>('production');
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  const load = useCallback(async (nextSort: string, searchQuery: string = '') => {
    setLoading(true);
    setError(null);
    try {
      const q = searchQuery.trim();
      const res = await fetch(`/api/companies?limit=200&sort=${encodeURIComponent(nextSort)}&q=${encodeURIComponent(q)}`);
      const json = (await res.json()) as CompaniesResponse;
      if (!res.ok || !json.success) throw new Error(json.error || `HTTP ${res.status}`);
      setRows(Array.isArray(json.data) ? json.data : []);
      setTotal(Number(json.total) || 0);
      setUpdatedAt(json.updatedAt || null);
    } catch (e: any) {
      setError(e?.message || 'Gagal memuat perusahaan');
      setRows([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      load(sort, query);
    }, 400);
    return () => clearTimeout(timer);
  }, [load, sort, query]);

  const filtered = useMemo(() => {
    // Karena sekarang filter dilakukan di server (q),
    // kita hanya perlu memastikan data di memori tetap terurut.
    const list = [...rows];
    list.sort((a, b) => {
      if (sort === 'name') return String(a.name || '').localeCompare(String(b.name || ''));
      return Number(b.production || 0) - Number(a.production || 0);
    });
    return list;
  }, [rows, sort]);

  const withEstimate = useMemo(() => filtered.filter((row) => row.estimate).length, [filtered]);
  const totalProduction = useMemo(
    () => filtered.reduce((sum, row) => sum + Number(row.production || 0), 0),
    [filtered],
  );

  return (
    <div className="max-w-[1400px] mx-auto p-3 md:p-5 space-y-3">
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-3">
        <div>
          <h1 className="text-base md:text-lg font-bold text-white flex items-center gap-2">
            <Factory className="w-4 h-4 text-emerald-400" />
            Semua Company
          </h1>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Daftar company dari tabel factories + estimate dari dim_company_estimate.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => load(sort, query)}
            disabled={loading}
            className="flex items-center gap-1.5 bg-slate-900 hover:bg-slate-800 border border-slate-800/60 text-slate-300 px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Perbarui
          </button>
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari nama / item / ID..."
              className="bg-slate-900 border border-slate-800/60 text-slate-200 text-[11px] pl-7 pr-2 py-1.5 rounded-lg w-[220px] outline-none focus:border-emerald-500/40"
            />
          </div>
          <div className="relative">
            <select
              value={sort}
              onChange={(e) => { const next = e.target.value as 'production' | 'name'; setSort(next); load(next); }}
              className="appearance-none bg-slate-900 border border-slate-800/60 text-slate-300 text-[11px] pl-2.5 pr-7 py-1.5 rounded-lg outline-none cursor-pointer"
            >
              <option value="production">Produksi</option>
              <option value="name">Nama</option>
            </select>
            <ChevronDown className="w-3 h-3 absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none" />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        {[
          { label: 'Company ter-data', value: total.toLocaleString('id-ID') },
          { label: 'Di halaman ini', value: filtered.length.toLocaleString('id-ID') },
          { label: 'Ada estimate', value: withEstimate.toLocaleString('id-ID') },
          { label: 'Produksi halaman ini', value: fmtNum(totalProduction, 1) },
        ].map((stat) => (
          <div key={stat.label} className="bg-slate-900/50 border border-slate-800/50 rounded-lg px-3 py-2">
            <div className="text-[9px] uppercase tracking-wider text-slate-500">{stat.label}</div>
            <div className="text-sm font-mono text-slate-200 mt-0.5">{stat.value}</div>
          </div>
        ))}
      </div>

      {error && (
        <div className="flex items-start gap-2 bg-rose-950/30 border border-rose-500/20 text-rose-300 rounded-lg px-3 py-2 text-[11px]">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          {error}
        </div>
      )}

      <div className="bg-slate-900/40 border border-slate-800/50 rounded-lg overflow-hidden">
        <div className="flex items-center justify-between px-3 py-2 border-b border-slate-800/50">
          <span className="text-[10px] font-mono text-slate-500">
            {loading ? 'Memuat...' : `${filtered.length} dari ${total.toLocaleString('id-ID')} company`}
            {updatedAt ? ` · update ${fmtTime(updatedAt)}` : ''}
          </span>
        </div>
        {loading ? (
          <div className="p-4 text-[11px] text-slate-500">Memuat data...</div>
        ) : filtered.length === 0 ? (
          <div className="p-4 text-[11px] text-slate-500">
            {query ? 'Tidak ada cocok untuk filter.' : 'Belum ada company ter-data. Jalankan downstream company.getById + employee estimate.'}
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[60vh] overflow-y-auto">
            <table className="min-w-full text-[11px]">
              <thead className="bg-slate-950/60 sticky top-0 z-10">
                <tr className="text-left text-[9px] uppercase tracking-wider text-slate-500">
                  <th className="px-3 py-2 font-semibold">Company</th>
                  <th className="px-3 py-2 font-semibold">Owner</th>
                  <th className="px-3 py-2 font-semibold">Item</th>
                  <th className="px-3 py-2 font-semibold text-right">Produksi</th>
                  <th className="px-3 py-2 font-semibold text-right">Est. Produksi</th>
                  <th className="px-3 py-2 font-semibold text-right">Toolbox</th>
                  <th className="px-3 py-2 font-semibold text-right">Cap</th>
                  <th className="px-3 py-2 font-semibold">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/40">
                {filtered.map((row) => {
                  const est = row.estimate;
                  return (
                    <tr key={row.factory_id} className="hover:bg-slate-800/30 transition">
                      <td className="px-3 py-2">
                        <div className="font-medium text-slate-200 truncate max-w-[220px]">{row.name || '—'}</div>
                        <div className="font-mono text-[9px] text-slate-600">{shortId(row.factory_id)}</div>
                      </td>
                      <td className="px-3 py-2 font-mono text-[10px] text-slate-400">{shortId(row.owner_id)}</td>
                      <td className="px-3 py-2 text-slate-300">{row.item_code || '—'}</td>
                      <td className="px-3 py-2 text-right font-mono text-slate-300">{fmtNum(row.production)}</td>
                      <td className="px-3 py-2 text-right font-mono text-emerald-300/90">{fmtNum(est?.production)}</td>
                      <td className="px-3 py-2 text-right font-mono text-slate-400">{fmtNum(est?.toolboxes, 4)}</td>
                      <td className="px-3 py-2 text-right font-mono text-slate-400">{est?.cap ?? '—'}</td>
                      <td className="px-3 py-2 text-[10px] text-slate-500">{fmtTime(row.updated_at || est?.observed_at)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}