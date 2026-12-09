import React from 'react';
import { useI18n } from '../i18n/I18nContext';
import { useActiveBattlesCount } from '../hooks/useActiveBattlesCount';
import Logo from './Logo';
import TopDamagePanel from './TopDamagePanel';
import {
  Landmark,
  TrendingUp,
  Wrench,
  UserCircle,
  Wallet,
  TrendingUp as TrendingUpIcon,
  Coins,
  Swords,
  Package,
  Globe2,
  ChevronRight,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';

interface HomeDashboardProps {
  config: any;
}

export default function HomeDashboard({ config }: HomeDashboardProps) {
  const { t, lang } = useI18n();
  const activeWarsCount = useActiveBattlesCount();

  const cards = [
    {
      to: '/negara',
      icon: <Globe2 className="w-8 h-8 text-sky-400" />,
      title: t('sub_state_countries'),
      description: 'Daftar 181 negara. Klik untuk melihat rinciannya.',
      color: 'sky',
    },
    {
      to: '/bursa/item',
      icon: <TrendingUpIcon className="w-8 h-8 text-teal-400" />,
      title: t('nav_market'),
      description: 'Harga barang, candlestick, order book, dan riwayat trading.',
      color: 'teal',
    },
    {
      to: '/tools/pabrik',
      icon: <Wrench className="w-8 h-8 text-amber-400" />,
      title: t('nav_tools'),
      description: 'Simulasi pabrik, roster pekerja, dan optimizer skill.',
      color: 'amber',
    },
  ];

  return (
    /* 
      Meningkatkan min-h menjadi min-h-screen (atau minimal min-h-[calc(100vh-80px)] jika ada navbar luar) 
      agar kontainer utama mengambil tinggi penuh layar browser Anda.
    */
    <div className="max-w-7xl mx-auto flex flex-col flex-1 h-full w-full justify-between">
      
      {/* KONTEN UTAMA: Dibungkus bersama agar space-y-4 tetap konsisten hanya untuk isi dashboard */}
      <div className="space-y-6 w-full">
        {/* HERO: LOGO + TITLE */}
        <div className="flex flex-col items-center text-center pt-2">
          <Logo className="w-14 h-14 shadow-2xl shadow-emerald-950/40 rounded-2xl mb-1" />
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
            WarEra <span className="text-emerald-400">Companion</span>
          </h1>
          <p className="text-sm text-slate-400 mt-2 max-w-xl">
            Dashboard analitik & simulasi 
          </p>
          <div className="mt-3 inline-flex items-center gap-2 bg-[#0C0D13] border border-emerald-500/20 rounded-lg px-3 py-1.5">
            <Swords className="w-3.5 h-3.5 text-emerald-400" />
            <span className="text-xs font-bold font-mono text-white">{activeWarsCount ?? '—'}</span>
            <span className="text-[11px] text-slate-400">Pertempuran Aktif</span>
          </div>
        </div>

        {/* TOP DAMAGE HARI INI */}
        <TopDamagePanel limit={10} />

        {/* CARD TAB UTAMA */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* KARTU AKUN — sejajar dengan kartu menu lain */}
          <a
            href="/saya/profil"
            className="group bg-[#0C0D13] border border-slate-800/50 rounded-2xl p-5 hover:border-emerald-500/40 hover:shadow-lg hover:shadow-emerald-950/20 transition-all duration-200 cursor-pointer flex flex-col gap-3"
          >
            <div className="flex items-center justify-between">
              {config?.avatarUrl ? (
                <img
                  src={config.avatarUrl}
                  alt={config?.username || 'Avatar'}
                  loading="lazy"
                  decoding="async"
                  className="w-8 h-8 rounded-full border border-emerald-500/30 object-cover shrink-0"
                  onError={(e) => { e.currentTarget.style.display = 'none'; }}
                />
              ) : (
                <div className="w-8 h-8 rounded-full bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 font-bold text-sm shrink-0">
                  {(config?.username || '?').slice(0, 1).toUpperCase()}
                </div>
              )}
              <ChevronRight className="w-5 h-5 text-slate-600 group-hover:text-emerald-400 group-hover:translate-x-1 transition-all" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-white group-hover:text-emerald-400 transition-colors truncate">
                {config?.username || 'Tamu'}
              </h3>
              <p className="text-xs text-slate-400 font-mono mt-1 truncate">
                ID: {config?.userId ? `${config.userId.slice(0, 8)}…` : 'Belum terhubung'}
              </p>
            </div>
            <div className="mt-auto">
              {config?.userId ? (
                <span className="flex items-center gap-1.5 text-emerald-400 text-xs font-semibold">
                  <CheckCircle2 className="w-4 h-4" /> {t('connected')}
                </span>
              ) : (
                <span className="flex items-center gap-1.5 text-amber-400 text-xs font-semibold">
                  <AlertCircle className="w-4 h-4" /> {t('disconnected')}
                </span>
              )}
            </div>
          </a>

          {cards.map((card) => (
            <a
              key={card.to}
              href={card.to}
              className="group bg-[#0C0D13] border border-slate-800/50 rounded-2xl p-5 hover:border-emerald-500/40 hover:shadow-lg hover:shadow-emerald-950/20 transition-all duration-200 cursor-pointer flex flex-col gap-3"
            >
              <div className="flex items-center justify-between">
                {card.icon}
                <ChevronRight className="w-5 h-5 text-slate-600 group-hover:text-emerald-400 group-hover:translate-x-1 transition-all" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white group-hover:text-emerald-400 transition-colors">
                  {card.title}
                </h3>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                  {card.description}
                </p>
              </div>
            </a>
          ))}
        </div>
      </div>

      {/* FOOTER INFO - Bersih, presisi, dan terdorong ke paling bawah */}
      <div className="text-center text-[11px] text-slate-600 pb-2 mt-auto">
        WarEra Companion v.2.0.0 
      </div>
    </div>
  );
}
