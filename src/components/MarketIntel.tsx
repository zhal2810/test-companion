import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { RefreshCw, AlertCircle, TrendingUp } from 'lucide-react';
import { logger } from '../core/logger';
import { getMarketOverview } from '../api/trackerApi';
import MarketTable from './bursa/MarketTable';
import { buildRows } from './bursa/buildRows';
import type { BursaRow } from './bursa/types';
import { prefetchItemDetail } from './PriceChartModal';

const OVERVIEW_TTL_MS = 3 * 60 * 1000;
const OVERVIEW_LS_KEY = 'warera_market_overview';

let overviewMemCache: { ts: number; items: any[] } | null = null;
let overviewInflight: Promise<any[] | null> | null = null;

function readOverviewLS(): any[] | null {
  try {
    const raw = JSON.parse(localStorage.getItem(OVERVIEW_LS_KEY) || 'null');
    if (raw && Array.isArray(raw.items) && Date.now() - raw.ts < OVERVIEW_TTL_MS) return raw.items;
  } catch {
    // cache miss
  }
  return null;
}

function storeOverview(items: any[]): void {
  overviewMemCache = { ts: Date.now(), items };
  try {
    localStorage.setItem(OVERVIEW_LS_KEY, JSON.stringify({ ts: Date.now(), items }));
  } catch {
    // ignore storage failure
  }
}

async function fetchOverview(): Promise<any[] | null> {
  if (overviewInflight) return overviewInflight;
  overviewInflight = (async () => {
    try {
      const result = await getMarketOverview<{ items?: any[] }>();
      if (!result.success) {
        logger.warn('API_REQUEST', 'load market overview failed', result.details);
        return null;
      }
      return Array.isArray(result.data.items) ? result.data.items : null;
    } catch (error) {
      logger.error('SYS_ERROR', 'failed loading market overview', error);
      return null;
    }
  })();
  try {
    return await overviewInflight;
  } finally {
    overviewInflight = null;
  }
}

interface MarketIntelProps {
  token: string | null;
  paused?: boolean;
}

export default function MarketIntel({ paused: _paused = false }: MarketIntelProps) {
  const navigate = useNavigate();
  const [rows, setRows] = useState<BursaRow[]>([]);
  const [loading, setLoading] = useState(true);

  const loadMarketData = async (force = false) => {
    const paint = (items: any[]) => setRows(buildRows(items));
    const fresh = overviewMemCache && Date.now() - overviewMemCache.ts < OVERVIEW_TTL_MS
      ? overviewMemCache.items
      : null;
    const cached = fresh ?? readOverviewLS();

    if (cached && cached.length > 0 && !force) {
      paint(cached);
      setLoading(false);
      fetchOverview().then((items) => {
        if (items && items.length > 0) {
          storeOverview(items);
          paint(items);
        }
      }).catch(() => {});
      return;
    }

    setLoading(true);
    try {
      const items = await fetchOverview();
      if (items && items.length > 0) {
        storeOverview(items);
        paint(items);
      } else if (cached && cached.length > 0) {
        paint(cached);
      } else {
        setRows([]);
      }
    } catch (error) {
      logger.error('API_REQUEST', 'failed loading market intelligence data', error);
      setRows([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadMarketData();
  }, []);

  return (
    <div className="max-w-7xl mx-auto w-full bg-[#10121A]/80 backdrop-blur-md border border-slate-800/50 rounded-xl p-3 md:p-6 text-slate-100 shadow-xl space-y-3">
      <div className="flex items-center justify-between gap-3 border-b border-slate-800/25 pb-3">
        <div className="flex items-center gap-2">
          <TrendingUp className="w-4 h-4 text-sky-400" />
          <h3 className="text-sm font-bold tracking-tight text-white uppercase">Item-Market</h3>
        </div>
        <button
          onClick={() => loadMarketData(true)}
          disabled={loading}
          className="flex items-center gap-1 bg-[#161924] hover:bg-slate-800 border border-slate-800/50 text-sky-400 text-xs px-2.5 py-1 rounded-lg transition cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          {loading ? 'MEMUAT...' : 'SINKRON'}
        </button>
      </div>

      {loading && rows.length === 0 ? (
        <div className="text-center py-8 text-xs text-slate-500 flex flex-col items-center gap-2">
          <RefreshCw className="w-5 h-5 animate-spin text-sky-500" />
          <span>Mengunduh data ticker pasar global...</span>
        </div>
      ) : rows.length > 0 ? (
        <>
          <div className="text-[10px] text-slate-500 flex items-center gap-2 flex-wrap">
            <span>{rows.length} item · klik item untuk halaman detail</span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block w-2 h-2 rounded-full bg-emerald-400" /> likuid
              <span className="inline-block w-2 h-2 rounded-full bg-amber-400 ml-1.5" /> sedang
              <span className="inline-block w-2 h-2 rounded-full bg-rose-500 ml-1.5" /> sepi
            </span>
          </div>
          <MarketTable
            rows={rows}
            onSelect={(row) => navigate(`/bursa/bursa/${row.item}`)}
            onPrefetch={prefetchItemDetail}
          />
        </>
      ) : (
        <div className="bg-[#12141C] border border-slate-800/50 rounded-xl p-8 text-center text-slate-500 text-xs flex flex-col items-center gap-2">
          <AlertCircle className="w-8 h-8 text-slate-600 mb-1" />
          <span>Gagal memuat ticker pasar. Layanan official WarEra API sedang tidak responsif atau proxy terganggu.</span>
        </div>
      )}
    </div>
  );
}
