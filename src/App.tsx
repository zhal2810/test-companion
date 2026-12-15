// src/App.tsx
import React, { useState, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useParams } from 'react-router-dom';
import { I18nProvider } from './i18n/I18nContext';
import NavigationHeader from './components/NavigationHeader';
import ApiConfigModal from './components/ApiConfigModal';
import { fetchWarera } from './api/apiClient';
import { DEFAULT_USER_ID, DEFAULT_USERNAME } from './config/appDefaults';

// Views
import HomeDashboard from './components/HomeDashboard';
import LiveBattles from './components/LiveBattles';
import TrackingPanel from './components/TrackingPanel';
import CountriesPanel from './components/CountriesPanel';
import CountryDetailPanel from './components/CountryDetailPanel';
import MarketIntel from './components/MarketIntel';
import MarketDetailPanel from './components/bursa/MarketDetailPanel';
import MarketActivityPage from './components/bursa/MarketActivityPage';
import OrderBook from './components/OrderBook';
import OnDemandTradingPanel from './components/OnDemandTradingPanel';
import CompanyAnalysis from './components/CompanyAnalysis';
import CompaniesPanel from './components/CompaniesPanel';
import TransactionLedgerContainer from './components/TransactionLedgerContainer';
import DatabaseSettingsPanel from './components/DatabaseSettingsPanel';
import SayaProfile from './components/SayaProfile';
import ToolsEmpty from './components/ToolsEmpty';
import FactoryToolsPanel from './components/tools/FactoryToolsPanel';
import LeagueToolsPanel from './components/tools/LeagueToolsPanel';
import PlayerLocations from './components/PlayerLocations';
import CombatUnitOptimizer from './components/CombatUnitOptimizer';

// Redirect URL lama /bursa/bursa[/:itemCode] → /bursa/item[/:itemCode]
function LegacyBursaRedirect() {
  const { itemCode } = useParams<{ itemCode?: string }>();
  return <Navigate to={itemCode ? `/bursa/item/${itemCode}` : '/bursa/item'} replace />;
}

export default function App() {
  const [isConfigOpen, setIsConfigOpen] = useState(false);
  const readSavedConfig = () => {
    if (typeof window === 'undefined') return null;
    let savedUser: any = null;
    try {
      savedUser = JSON.parse(localStorage.getItem('warera_config') || '{}')?.user || null;
    } catch { /* ignore */ }
    const userId = localStorage.getItem('warera_user_id') || DEFAULT_USER_ID;
    const username = localStorage.getItem('warera_username') || DEFAULT_USERNAME;
    const avatarUrl = savedUser?.avatarUrl || savedUser?.avatar || '';
    return userId ? { userId, username, avatarUrl, user: savedUser } : null;
  };

  const [config, setConfig] = useState<any>(readSavedConfig);

  const reloadConfig = () => {
    setConfig(readSavedConfig());
  };

  useEffect(() => {
    reloadConfig();
  }, [isConfigOpen]);

  // Avatar bisa saja belum tersimpan di warera_config (config lama).
  // Ambil dari profil publik sekali, lalu simpan agar tidak fetch berulang.
  useEffect(() => {
    if (!config?.userId || config?.avatarUrl) return;
    let cancelled = false;
    (async () => {
      const res = await fetchWarera('user.getUserById', { userId: config.userId });
      const avatarUrl = res.success ? (res.data?.avatarUrl || res.data?.avatar || '') : '';
      if (!avatarUrl || cancelled) return;
      setConfig((prev: any) => {
        const next = { ...prev, avatarUrl, user: { ...(prev?.user || {}), avatarUrl } };
        try {
          const saved = JSON.parse(localStorage.getItem('warera_config') || '{}');
          localStorage.setItem('warera_config', JSON.stringify({ ...saved, user: { ...(saved.user || {}), avatarUrl } }));
        } catch { /* ignore */ }
        return next;
      });
    })();
    return () => { cancelled = true; };
  }, [config?.userId, config?.avatarUrl]);

  const activeUserId = config?.userId || '';
  const activeToken = '';

  return (
    <I18nProvider>
      <BrowserRouter>
        <div className="min-h-screen bg-[#07080D] text-slate-200 font-sans selection:bg-emerald-500/20 selection:text-emerald-400 flex flex-col">
          {/* HEADER NAVIGASI DENGAN 5 TAB (HOME + 4) & SUBTAB */}
          <NavigationHeader 
            config={config} 
            onOpenConfig={() => setIsConfigOpen(true)} 
          />

          {/* KONTEN UTAMA */}
          <main className="flex-1 p-3 pb-24 md:p-6 md:pb-6 flex flex-col">
            <Routes>
              {/* Home */}
              <Route path="/" element={<HomeDashboard config={config} />} />

              {/* SAYA */}
              <Route path="/saya" element={<Navigate to="/saya/profil" replace />} />
              <Route path="/saya/profil" element={<SayaProfile config={config} />} />
              <Route path="/saya/transaksi" element={<TransactionLedgerContainer userId={activeUserId} token={activeToken} />} />
              <Route path="/saya/pabrik" element={<CompanyAnalysis userId={activeUserId} token={activeToken} />} />
              <Route path="/saya/sensus" element={<Navigate to="/saya/profil" replace />} />
              <Route path="/saya/pengaturan" element={<DatabaseSettingsPanel config={config} onOpenConfig={() => setIsConfigOpen(true)} />} />

              {/* NEGARA */}
              <Route path="/negara" element={<CountriesPanel />} />
              <Route path="/negara/:countryId" element={<CountryDetailPanel />} />

              {/* BURSA */}
              <Route path="/bursa" element={<Navigate to="/bursa/item" replace />} />
              <Route path="/bursa/bursa" element={<LegacyBursaRedirect />} />
              <Route path="/bursa/bursa/:itemCode" element={<LegacyBursaRedirect />} />
              <Route path="/bursa/item" element={<MarketIntel token={activeToken} />} />
              <Route path="/bursa/item/:itemCode" element={<MarketDetailPanel />} />
              <Route path="/bursa/activity" element={<MarketActivityPage />} />
              {/* HIDDEN: Riwayat Trading on-demand (butuh OWNER_API_TOKEN di server) */}
              {/* <Route path="/bursa/riwayat" element={<OnDemandTradingPanel />} /> */}

              {/* TOOLS */}
              <Route path="/tools" element={<Navigate to="/tools/pabrik" replace />} />
              <Route path="/tools/pabrik" element={<FactoryToolsPanel config={config} />} />
              <Route path="/tools/perusahaan" element={<CompaniesPanel />} />
              <Route path="/tools/region" element={<PlayerLocations token={activeToken} />} />
              <Route path="/tools/perang" element={<LiveBattles userId={activeUserId} />} />
              <Route path="/tools/optimizer" element={<CombatUnitOptimizer userId={activeUserId} token={activeToken} />} />
              <Route path="/tools/liga" element={<LeagueToolsPanel config={config} />} />
              {/* HIDDEN: Berita & Event + Roster Pekerja (belum dipakai) */}
              {/* <Route path="/tools/berita" element={<NewsEvents token={activeToken} />} /> */}
              <Route path="/tools/*" element={<ToolsEmpty />} />

              {/* Fallback Catch-All */}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </main>

          {/* MODAL PENGATURAN TOKEN & KONEKSI AKUN */}
          <ApiConfigModal 
            isOpen={isConfigOpen} 
            onClose={() => {
              setIsConfigOpen(false);
              reloadConfig();
            }} 
          />
        </div>
      </BrowserRouter>
    </I18nProvider>
  );
}