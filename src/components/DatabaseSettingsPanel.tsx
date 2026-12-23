// src/components/DatabaseSettingsPanel.tsx
import React, { useState, useEffect } from 'react';
import { useI18n } from '../i18n/I18nContext';
import { requestJson } from '../api/httpClient';
import { Database, Server, Key, CheckCircle2, XCircle, RefreshCw, Layers } from 'lucide-react';

interface DatabaseSettingsPanelProps {
  config?: any;
  onOpenConfig: () => void;
}

export default function DatabaseSettingsPanel({ onOpenConfig }: DatabaseSettingsPanelProps) {
  const { t } = useI18n();
  const [coreStatus, setCoreStatus] = useState<boolean>(false);
  const [bigdataStatus, setBigdataStatus] = useState<boolean>(false);

  useEffect(() => {
    let mounted = true;
    requestJson<{
      status?: string;
      database?: { core?: boolean; bigdata?: boolean };
    }>('/api/health', { context: 'check database status' }).then((res) => {
      if (!mounted || !res.success) return;
      setCoreStatus(Boolean(res.data?.database?.core));
      setBigdataStatus(Boolean(res.data?.database?.bigdata));
    });
    return () => {
      mounted = false;
    };
  }, []);

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* HEADER */}
      <div className="bg-slate-900/60 border border-slate-800/50 rounded-xl p-5">
        <h2 className="text-base font-bold text-white flex items-center gap-2">
          <Database className="w-5 h-5 text-emerald-400" />
          Status Multi-Database & Konfigurasi API
        </h2>
        <p className="text-xs text-slate-400 mt-1">
          Ringkasan status konektivitas Postgres lokal (PostgREST) dan Official WarEra tRPC API.
        </p>
      </div>

      {/* 3 DATABASE CARDS */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* DB CORE */}
        <div className="bg-slate-900/40 border border-slate-800/50 rounded-xl p-4 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] font-mono uppercase text-slate-400">Database #1</span>
              {coreStatus ? (
                <span className="flex items-center gap-1 text-[11px] text-emerald-400 font-mono">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Aktif
                </span>
              ) : (
                <span className="flex items-center gap-1 text-[11px] text-amber-400 font-mono">
                  <XCircle className="w-3.5 h-3.5" /> Belum Di-set
                </span>
              )}
            </div>
            <h3 className="text-sm font-bold text-white">Postgres Core</h3>
            <p className="text-xs text-slate-400 mt-1">
              Kas Negara, Country Profiles, Snapshot Harian, Gaji & Donasi.
            </p>
          </div>
          <div className="mt-4 pt-3 border-t border-slate-800/25 text-[10px] text-slate-500 font-mono">
            Table: countries, country_flow, donations, snapshots
          </div>
        </div>

        {/* DB BIGDATA */}
        <div className="bg-slate-900/40 border border-slate-800/50 rounded-xl p-4 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] font-mono uppercase text-slate-400">Database #2</span>
              {bigdataStatus ? (
                <span className="flex items-center gap-1 text-[11px] text-emerald-400 font-mono">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Aktif
                </span>
              ) : (
                <span className="flex items-center gap-1 text-[11px] text-amber-400 font-mono">
                  <XCircle className="w-3.5 h-3.5" /> Belum Di-set
                </span>
              )}
            </div>
            <h3 className="text-sm font-bold text-white">Postgres BigData</h3>
            <p className="text-xs text-slate-400 mt-1">
              115k Pabrik, 21k Roster Pekerja, Sensus User, & Riwayat Trading On-Demand (Auto-Delete 30 Hari).
            </p>
          </div>
          <div className="mt-4 pt-3 border-t border-slate-800/25 text-[10px] text-slate-500 font-mono">
            Table: factories, active_roster, user_profiles, trading_search_cache
          </div>
        </div>

        {/* CLOUDFLARE D1 */}
        <div className="bg-slate-900/40 border border-slate-800/50 rounded-xl p-4 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] font-mono uppercase text-slate-400">Database #3</span>
              <span className="flex items-center gap-1 text-[11px] text-cyan-400 font-mono">
                <CheckCircle2 className="w-3.5 h-3.5" /> Edge SQLite
              </span>
            </div>
            <h3 className="text-sm font-bold text-white">Cloudflare D1 (Edge)</h3>
            <p className="text-xs text-slate-400 mt-1">
              Game Config Official (BOM/Upgrade), Region Mapping, & Live Price Ticker.
            </p>
          </div>
          <div className="mt-4 pt-3 border-t border-slate-800/25 text-[10px] text-slate-500 font-mono">
            Binding: env.DB / regions, game_config, market_prices
          </div>
        </div>
      </div>

      {/* OFFICIAL API CONNECTION CARD */}
      <div className="bg-slate-900/40 border border-slate-800/50 rounded-xl p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-bold text-white">WarEra Official tRPC Client (@wareraprojects/api)</h3>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Status: Terhubung ke API resmi game WarEra. API key dikelola otomatis di server.
          </p>
        </div>
        <button
          onClick={onOpenConfig}
          className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold px-4 py-2 rounded-lg transition cursor-pointer flex items-center gap-1.5 shrink-0"
        >
          <Key className="w-3.5 h-3.5" />
          <span>Atur Akun WarEra</span>
        </button>
      </div>
    </div>
  );
}
