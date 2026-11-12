import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { getMarketOverview } from '../../api/trackerApi';
import { logger } from '../../core/logger';
import PriceChartModal from '../PriceChartModal';
import { buildRows } from './buildRows';
import type { BursaRow } from './types';

export default function MarketDetailPanel() {
  const { itemCode } = useParams<{ itemCode: string }>();
  const navigate = useNavigate();
  const [rows, setRows] = useState<BursaRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    (async () => {
      const overview = await getMarketOverview<{ items?: any[] }>();
      if (cancelled) return;

      if (!overview.success) {
        logger.warn('API_REQUEST', 'load market item detail failed', overview.details);
        setError(overview.error || 'Gagal memuat detail item');
        setRows([]);
        setLoading(false);
        return;
      }

      const items = Array.isArray(overview.data.items) ? overview.data.items : [];
      setRows(buildRows(items));
      setLoading(false);
    })().catch((loadError) => {
      if (cancelled) return;
      logger.error('SYS_ERROR', 'failed loading market item detail', loadError);
      setError('Gagal memuat detail item');
      setLoading(false);
    });

    return () => { cancelled = true; };
  }, [itemCode]);

  const row = useMemo(
    () => rows.find((entry) => entry.item.toLowerCase() === String(itemCode || '').toLowerCase()) || null,
    [rows, itemCode]
  );

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto py-16 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
        <RefreshCw className="w-6 h-6 animate-spin text-sky-500" />
        Memuat detail item…
      </div>
    );
  }

  if (error) {
    return (
      <div className="max-w-3xl mx-auto bg-rose-950/20 border border-rose-500/30 rounded-xl p-6 text-center space-y-3">
        <div className="text-sm font-bold text-rose-300">{error}</div>
        <Link to="/bursa/bursa" className="inline-flex items-center gap-1 text-xs text-sky-400 hover:text-sky-300">
          <ArrowLeft className="w-3.5 h-3.5" /> Kembali ke Bursa
        </Link>
      </div>
    );
  }

  if (!row) {
    return (
      <div className="max-w-3xl mx-auto bg-slate-900/40 border border-slate-800/50 rounded-xl p-6 text-center space-y-3">
        <div className="text-sm font-bold text-white">Item tidak ditemukan</div>
        <div className="text-[11px] text-slate-500 font-mono">{itemCode}</div>
        <Link to="/bursa/bursa" className="inline-flex items-center gap-1 text-xs text-sky-400 hover:text-sky-300">
          <ArrowLeft className="w-3.5 h-3.5" /> Kembali ke Bursa
        </Link>
      </div>
    );
  }

  return (
    <div className="w-full max-w-7xl mx-auto space-y-3">
      <button
        onClick={() => navigate('/bursa/bursa')}
        className="inline-flex items-center gap-1.5 text-[11px] text-slate-400 hover:text-white cursor-pointer"
      >
        <ArrowLeft className="w-3.5 h-3.5" /> Bursa
      </button>
      <PriceChartModal
        item={row}
        isInline
        defaultChartView="candle"
      />
    </div>
  );
}
