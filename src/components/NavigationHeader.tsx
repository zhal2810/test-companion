// src/components/NavigationHeader.tsx
import React, { useState, useEffect } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useI18n } from '../i18n/I18nContext';
import { getLocalTimeZoneAbbr } from '../utils/timeHelper';
import Logo from './Logo';
import { 
  Home,
  UserCircle, 
  Landmark, 
  TrendingUp, 
  Wrench, 
  Clock, 
  Settings, 
  CheckCircle2, 
  AlertCircle,
  Globe2
} from 'lucide-react';

interface NavigationHeaderProps {
  config: any;
  onOpenConfig: () => void;
}

export default function NavigationHeader({ config, onOpenConfig }: NavigationHeaderProps) {
  const { t, lang, setLang } = useI18n();
  const location = useLocation();

  const [now, setNow] = useState(new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 10000);
    return () => clearInterval(timer);
  }, []);

  const utcHour = String(now.getUTCHours()).padStart(2, '0');
  const utcMinute = String(now.getUTCMinutes()).padStart(2, '0');
  const localHour = String(now.getHours()).padStart(2, '0');
  const localMinute = String(now.getMinutes()).padStart(2, '0');
  const tzAbbr = getLocalTimeZoneAbbr();

  // Primary Tabs Definition — 5 including Home
  const mainTabs = [
    {
      to: '/',
      label: t('nav_home'),
      icon: <Home className="w-4 h-4" />,
      subtabs: [],
    },
    {
      to: '/saya',
      label: t('nav_me'),
      icon: <UserCircle className="w-4 h-4" />,
      subtabs: [
        { to: '/saya/profil', label: t('sub_me_profile') },
        { to: '/saya/transaksi', label: t('sub_me_transactions') },
        { to: '/saya/pabrik', label: t('sub_me_factory') },
      ],
    },
    {
      to: '/negara',
      label: t('nav_state'),
      icon: <Landmark className="w-4 h-4" />,
      subtabs: [],
    },
    {
      to: '/bursa',
      label: t('nav_market'),
      icon: <TrendingUp className="w-4 h-4" />,
      subtabs: [
        { to: '/bursa/item', label: t('sub_market_bursa') },
        { to: '/bursa/activity', label: t('sub_market_activity') },
        // { to: '/bursa/riwayat', label: t('sub_market_history') },
        // { to: '/bursa/fifo', label: t('sub_market_fifo') },
      ],
    },
    {
      to: '/tools',
      label: t('nav_tools'),
      icon: <Wrench className="w-4 h-4" />,
      subtabs: [
        { to: '/tools/pabrik', label: t('sub_tools_factories') },
        // { to: '/tools/roster', label: t('sub_tools_roster') },
        { to: '/tools/region', label: t('sub_tools_regions') },
        { to: '/tools/perang', label: t('sub_tools_war') },
        { to: '/tools/optimizer', label: t('sub_tools_optimizer') },
        { to: '/tools/liga', label: t('sub_tools_league') },
        // { to: '/tools/berita', label: t('sub_tools_news') },
      ],
    },
  ];

  // Cari subtabs aktif berdasarkan URL.
  // Home harus exact-match, kalau pakai startsWith('/') semua path dianggap Home.
  const isPathUnder = (path: string, to: string) =>
    to === '/' ? path === '/' : path === to || path.startsWith(`${to}/`);
  const currentMainTab = mainTabs.find((m) => isPathUnder(location.pathname, m.to)) || mainTabs[1];

  return (
    <header className="shrink-0 sticky top-0 z-40 bg-[#090A0E]/95 backdrop-blur-md border-b border-slate-800/25">
      {/* BARIS UTAMA: LOGO + 5 MENU UTAMA + ACTIONS */}
      <div className="px-3 md:px-6 py-2.5 flex items-center justify-between gap-3">
        {/* LOGO — klik untuk Home */}
        <div className="flex items-center gap-2.5 shrink-0 cursor-pointer">
          <NavLink
            to="/"
            className="flex items-center gap-2.5 shrink-0"
            onClick={() => {}}
          >
            <Logo className="w-7 h-7 shrink-0 shadow-lg shadow-emerald-950/20 rounded-lg hover:opacity-80 transition-opacity" />
            <div className="min-w-0 hidden sm:block">
              <h1 className="text-xs sm:text-sm font-bold tracking-tight text-white uppercase flex items-center gap-1.5 truncate">
                <span>WarEra</span>
                <span className="text-emerald-400 font-mono text-[10px] px-1.5 py-0.5 rounded bg-emerald-950/50 border border-emerald-500/20">Companion</span>
              </h1>
            </div>
          </NavLink>
        </div>

        {/* 5 MENU UTAMA (COMPACT & MODERN) */}
        <nav className="flex items-center gap-1 bg-slate-900/80 p-1 rounded-xl border border-slate-800/50 overflow-x-auto scrollbar-none">
          {mainTabs.map((tab) => {
            const isActive = isPathUnder(location.pathname, tab.to);
            return (
              <NavLink
                key={tab.to}
                to={tab.to}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer whitespace-nowrap ${
                  isActive
                    ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </NavLink>
            );
          })}
        </nav>

        {/* ACTIONS: CLOCKS + I18N + CONNECTION */}
        <div className="flex items-center gap-2 shrink-0">
          {/* DUAL CLOCK: SERVER UTC + USER LOCAL TIMEZONE */}
          <div className="hidden lg:flex items-center gap-2 bg-slate-900/60 border border-slate-800/50 px-2.5 py-1 rounded-lg text-[11px] font-mono">
            <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <div className="flex items-center gap-1.5 text-slate-300">
              <span className="text-emerald-400 font-semibold">{localHour}:{localMinute} {tzAbbr}</span>
              <span className="text-slate-600">|</span>
              <span className="text-slate-400" title="Waktu Resmi Server Game WarEra">{utcHour}:{utcMinute} UTC</span>
            </div>
          </div>

          {/* I18N LANGUAGE SWITCHER (ID / EN) */}
          <button
            onClick={() => setLang(lang === 'id' ? 'en' : 'id')}
            className="flex items-center gap-1 bg-slate-900 hover:bg-slate-800 border border-slate-800/50 hover:border-slate-700 px-2 py-1.5 rounded-lg text-xs font-mono text-slate-300 transition cursor-pointer"
            title={lang === 'id' ? 'Ganti ke Bahasa Inggris' : 'Switch to Indonesian'}
          >
            <Globe2 className="w-3.5 h-3.5 text-emerald-400" />
            <span className="font-bold">{lang.toUpperCase()}</span>
          </button>

          {/* CONNECTION STATUS */}
          <button
            onClick={onOpenConfig}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition border cursor-pointer ${
              config?.userId
                ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-300 hover:bg-emerald-900/40'
                : 'bg-slate-900 border-slate-800/50 text-slate-400 hover:text-white hover:bg-slate-800'
            }`}
          >
            {config?.userId ? (
              <>
                {config.avatarUrl ? (
                  <img
                    src={config.avatarUrl}
                    alt={config.username || 'Avatar'}
                    loading="lazy"
                    decoding="async"
                    className="w-4 h-4 rounded-full border border-emerald-500/30 object-cover"
                    onError={(e) => { e.currentTarget.style.display = 'none'; }}
                  />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                )}
                <span className="hidden sm:inline font-mono text-[11px]">
                  {config.username || 'Terhubung'}
                </span>
              </>
            ) : (
              <>
                <AlertCircle className="w-3.5 h-3.5 text-amber-400" />
                <span className="hidden sm:inline">{t('connect_account')}</span>
              </>
            )}
            <Settings className="w-3.5 h-3.5 text-slate-500" />
          </button>
        </div>
      </div>

      {/* BARIS KEDUA: SUBTABS KONTEKSTUAL (HEMAT RUANG LAYAR) */}
      {currentMainTab.subtabs.length > 0 && (
        <div className="px-3 md:px-6 py-1.5 bg-slate-950/60 border-t border-slate-900 flex items-center gap-1.5 overflow-x-auto scrollbar-none">
          {currentMainTab.subtabs.map((sub) => {
            const isSubActive = location.pathname === sub.to || location.pathname.startsWith(`${sub.to}/`);
            return (
              <NavLink
                key={sub.to}
                to={sub.to}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition cursor-pointer whitespace-nowrap ${
                  isSubActive
                    ? 'bg-slate-800 text-white font-semibold border-b-2 border-emerald-400 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
                }`}
              >
                {sub.label}
              </NavLink>
            );
          })}
        </div>
      )}
    </header>
  );
}