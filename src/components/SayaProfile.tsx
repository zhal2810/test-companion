import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, RefreshCw, Search, Shield, Skull, Star, Swords, User as UserIcon, X } from 'lucide-react';
import { getUserById } from '../services/warera/userService';
import { getMuById } from '../services/warera/muService';
import { getCountryMap, flagImgUrl, isoForCountry } from '../utils/countryFlag';
import { searchUserProfiles } from '../api/trackerApi';
import type { UserProfileRow, UserSearchResult } from '../utils/userProfiles';
import { getMilitaryRankByLevel, getNextMilitaryRank } from '../data/combatConfig';

interface SayaProfileProps {
  config: any;
}

interface WealthBreakdown {
  companies?: number;
  items?: number;
  money?: number;
  equipments?: number;
  weapons?: number;
  total?: number;
}

interface PlayerDamageBattle {
  battleId: string;
  side: 'attacker' | 'defender';
  damage: number;
  rank: number;
  totalParticipants: number;
  isActive: boolean;
  endedAt: string;
  ownCountryId: string;
  ownCountryName: string;
  ownCountryCode: string;
  opponentCountryId: string;
  opponentCountryName: string;
  opponentCountryCode: string;
}

interface PlayerDamageToday {
  userId: string;
  date: string;
  scannedAt?: string;
  candidateCount?: number;
  totalDamage: number;
  battles: PlayerDamageBattle[];
  against: Array<{
    countryId: string;
    name: string;
    code: string;
    damage: number;
    battles: number;
  }>;
}

interface DisplayProfile extends UserProfileRow {
  source: 'live';
  liveWealth?: number;
  liveWealthBreakdown?: WealthBreakdown;
  ministerTitle?: string;
  
}

function toNumber(value: any): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function firstDefinedValue(...values: any[]): any {
  for (const v of values) {
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return undefined;
}

function mapLiveProfile(userId: string, data: any, fallback?: any): DisplayProfile {
  const d = data || {};
  const stats = d.stats || {};
  const leveling = d.leveling || {};
  const rankings = d.rankings || {};
  const dates = d.dates || {};
  const infos = d.infos || {};

  const premiumMonthCount = toNumber(
    firstDefinedValue(
      infos.premiumMonthsCount,
      infos.premiumMonths,
      infos.premiumMonthCount,
      infos.premiumMonthsLeft,
      infos.premiumLeftMonths,
      d.premiumMonthsCount,
      d.premiumMonths,
      d.premiumMonthCount,
      d.premiumMonthsLeft,
      d.premiumLeftMonths,
      fallback?.premiumMonthsCount,
    ),
  );
  const isPremium = Boolean(
    firstDefinedValue(
      infos.isPremium,
      infos.hasPremium,
      infos.premiumActive,
      d.isPremium,
      d.hasPremium,
      d.premiumActive,
      fallback?.isPremium,
    ),
  );

  return {
    userId: String(d._id || d.id || userId || ''),
    username: String(d.username || d.name || fallback?.username || userId.slice(0, 8)),
    countryId: String(d.country || d.countryId || fallback?.countryId || ''),
    level: toNumber(leveling.level ?? d.level ?? stats.level),
    prestigeLevel: toNumber(leveling.prestigeLevel ?? d.prestigeLevel ?? stats.prestigeLevel),
    militaryRank: toNumber(d.militaryRank ?? stats.militaryRank),
    damagesCount: toNumber(stats.damagesCount ?? d.damagesCount),
    avatarUrl: String(d.avatarUrl || d.avatar || fallback?.avatarUrl || ''),
    isActive: Boolean(d.isActive ?? fallback?.isActive),
    isPremium,
    premiumMonthsCount: premiumMonthCount,
    lastConnectionAt: String(dates.lastConnectionAt || d.lastConnectionAt || ''),
    lastWorkAt: String(dates.lastWorkAt || d.lastWorkAt || ''),
    createdAt: String(d.createdAt || ''),
    rankDamageValue: toNumber(rankings.userDamages?.value ?? d.rankDamageValue),
    rankDamageGlobal: toNumber(rankings.userDamages?.rank ?? d.rankDamageGlobal),
    rankDamageTier: String(rankings.userDamages?.tier || d.rankDamageTier || ''),
    rankWeeklyDamage: toNumber(rankings.weeklyUserDamages?.value ?? d.rankWeeklyDamage),
    rankWeeklyGlobal: toNumber(rankings.weeklyUserDamages?.rank ?? d.rankWeeklyGlobal),
    rankWealthValue: toNumber(rankings.userWealth?.value ?? d.rankWealthValue),
    liveWealth: toNumber(stats.wealth?.total ?? rankings.userWealth?.value ?? d.rankWealthValue),
    liveWealthBreakdown: stats.wealth
      ? {
          companies: stats.wealth.companies == null ? undefined : toNumber(stats.wealth.companies),
          items: stats.wealth.items == null ? undefined : toNumber(stats.wealth.items),
          money: stats.wealth.money == null ? undefined : toNumber(stats.wealth.money),
          equipments: stats.wealth.equipments == null ? undefined : toNumber(stats.wealth.equipments),
          weapons: stats.wealth.weapons == null ? undefined : toNumber(stats.wealth.weapons),
          total: stats.wealth.total == null ? undefined : toNumber(stats.wealth.total),
        }
      : undefined,
    rankWealthGlobal: toNumber(rankings.userWealth?.rank ?? d.rankWealthGlobal),
    rankLevelGlobal: toNumber(rankings.userLevel?.rank ?? d.rankLevelGlobal),
    congressMemberOf: String(d.congressMemberOf || ''),
    ministerTitle: String(d.ministerTitle || infos.ministerTitle || ''),
    mu: String(d.mu || fallback?.mu || ''),
    source: 'live',
  };
}

function fmtDate(value: string): string {
  if (!value) return '—';
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return '—';
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function fmtNumber(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return value.toLocaleString('id-ID');
}

interface SnapshotDelta {
  damages: number | null;
  wealth: number | null;
  weeklyDamages: number | null;
  rankDamages: number | null;
  rankWealth: number | null;
  label: string;
}

function fmtSignedInt(diff: number): string {
  const rounded = Math.round(diff);
  if (rounded === 0) return '±0';
  return `${rounded > 0 ? '+' : '−'}${Math.abs(rounded).toLocaleString('id-ID')}`;
}

function fmtSignedMoney(diff: number): string {
  if (Math.abs(diff) < 0.005) return '±0';
  return `${diff > 0 ? '+' : '−'}${Math.abs(diff).toLocaleString('id-ID', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function trendClass(diff: number | null | undefined): string {
  if (diff == null || diff === 0) return 'text-slate-500';
  return diff > 0 ? 'text-emerald-400' : 'text-rose-400';
}

function rankClass(diff: number | null | undefined): string {
  if (diff == null || diff === 0) return 'text-emerald-400';
  return diff > 0 ? 'text-emerald-400' : 'text-rose-400';
}

export default function SayaProfile({ config }: SayaProfileProps) {
  const ownUserId = String(config?.userId || '');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const activeId = selectedId || ownUserId;

  const [profile, setProfile] = useState<DisplayProfile | null>(null);
  const [loading, setLoading] = useState(false);
  const [country, setCountry] = useState<{ name: string; code: string } | null>(null);
  const [muName, setMuName] = useState<string | null>(null);
  const [muAvatarUrl, setMuAvatarUrl] = useState<string | null>(null);
  const [snapDelta, setSnapDelta] = useState<SnapshotDelta | null>(null);
  const [damageToday, setDamageToday] = useState<PlayerDamageToday | null>(null);
  const [damageTodayLoading, setDamageTodayLoading] = useState(false);

  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchResults, setSearchResults] = useState<UserSearchResult[]>([]);

  useEffect(() => {
    const text = query.trim();
    if (text.length < 2) { setSearchResults([]); return; }
    let cancelled = false;
    const timer = setTimeout(() => {
      searchUserProfiles(text, 8).then((res) => {
        if (cancelled) return;
        setSearchResults(res.success ? res.data || [] : []);
      });
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query]);

  useEffect(() => {
    if (!activeId) { setProfile(null); return; }
    let cancelled = false;
    setLoading(true);
    setProfile(null);
    (async () => {
      const res = await getUserById(activeId);
      if (cancelled) return;
      if (res.success && res.data) {
        const fallback = activeId === ownUserId ? config?.user : null;
        setProfile(mapLiveProfile(activeId, res.data, fallback));
      } else if (activeId === ownUserId && config?.username) {
        setProfile({
          userId: activeId,
          username: String(config.username),
          countryId: '',
          level: 0,
          prestigeLevel: 0,
          militaryRank: 0,
          damagesCount: 0,
          avatarUrl: String(config.avatarUrl || ''),
          isActive: false,
          isPremium: false,
          premiumMonthsCount: 0,
          lastConnectionAt: '',
          lastWorkAt: '',
          createdAt: '',
          rankDamageValue: 0,
          rankDamageGlobal: 0,
          rankDamageTier: '',
          rankWeeklyDamage: 0,
          rankWeeklyGlobal: 0,
          rankWealthValue: 0,
          rankWealthGlobal: 0,
          rankLevelGlobal: 0,
          congressMemberOf: '',
          mu: '',
          source: 'live',
        });
      }
    })().finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [activeId, ownUserId, config?.username, config?.avatarUrl]);

  useEffect(() => {
    const countryId = profile?.countryId;
    if (!countryId) { setCountry(null); return; }
    let cancelled = false;
    getCountryMap().then((map) => {
      if (!cancelled) setCountry(map[countryId] || null);
    });
    return () => { cancelled = true; };
  }, [profile?.countryId]);

  useEffect(() => {
    const muId = profile?.mu;
    if (!muId) {
      setMuName(null);
      setMuAvatarUrl(null);
      return;
    }
    let cancelled = false;
    setMuName(null);
    setMuAvatarUrl(null);
    getMuById(muId).then((res) => {
      if (!cancelled && res.success && res.data) {
        setMuName(res.data.name || null);
        setMuAvatarUrl(res.data.avatarUrl || null);
      }
    });
    return () => { cancelled = true; };
  }, [profile?.mu]);

  // Snapshot harian: simpan nilai hari ini + ambil delta vs baseline sebelumnya.
  useEffect(() => {
    const p = profile;
    if (!p?.userId) { setSnapDelta(null); return; }
    let cancelled = false;
    const params = new URLSearchParams({
      userId: p.userId,
      damages: String(p.damagesCount || p.rankDamageValue || 0),
      wealth: String(p.liveWealth ?? p.rankWealthValue ?? 0),
      weeklyDamage: String(p.rankWeeklyDamage || 0),
      rankDamage: String(p.rankDamageGlobal || 0),
      rankWealth: String(p.rankWealthGlobal || 0),
    });
    fetch(`/api/tracker/profile-snapshot?${params.toString()}`)
      .then((res) => (res.ok ? res.json() : null) as Promise<any>)
      .then((json: any) => {
        if (cancelled) return;
        setSnapDelta(json?.data?.delta ?? null);
      })
      .catch(() => { if (!cancelled) setSnapDelta(null); });
    return () => { cancelled = true; };
  }, [profile]);

  // Damage hari ini — hasil scan battle.getBattles + battleRanking.getRanking.
  useEffect(() => {
    const p = profile;
    if (!p?.userId) {
      setDamageToday(null);
      return;
    }
    let cancelled = false;
    setDamageToday(null);
    setDamageTodayLoading(true);
    fetch(`/api/tracker/player-damage?userId=${encodeURIComponent(p.userId)}`)
      .then((res) => (res.ok ? res.json() : null) as Promise<any>)
      .then((json: any) => {
        if (!cancelled) setDamageToday(json?.success ? json.data : null);
      })
      .catch(() => {
        if (!cancelled) setDamageToday(null);
      })
      .finally(() => {
        if (!cancelled) setDamageTodayLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [profile?.userId]);

  const pickProfile = (row: UserSearchResult) => {
    setSelectedId(row.userId);
    setQuery('');
    setSearchOpen(false);
  };

  const ownProfile = selectedId !== null && selectedId !== ownUserId;
  const iso = country ? (isoForCountry(country.code, country.name) || country.code.toLowerCase()) : '';

  // Total "Damage Hari Ini" pakai delta snapshot stat (stats.damagesCount) kalau
  // tersedia — itu angka resmi. Hasil scan ranking dipakai untuk rincian battle.
  const statDamageDelta = snapDelta?.damages != null ? Math.max(0, Math.round(snapDelta.damages)) : null;
  const scanDamageTotal = damageToday?.totalDamage || 0;
  const todayDamageTotal = statDamageDelta ?? scanDamageTotal;

  const militaryRankLevel = profile?.militaryRank ?? 0;
  const militaryRankInfo = getMilitaryRankByLevel(militaryRankLevel);
  const nextMilitaryRank = getNextMilitaryRank(militaryRankLevel);
  const militaryRankProgress = nextMilitaryRank
    ? Math.min(
        100,
        Math.max(
          0,
          ((profile?.damagesCount ?? 0) / Math.max(1, nextMilitaryRank.lifetimeDamage)) * 100,
        ),
      )
    : 100;

  if (!activeId) {
    return (
      <div className="bg-[#0C0D13] border border-dashed border-slate-800/50 rounded-2xl p-8 text-center">
        <AlertCircle className="w-10 h-10 text-amber-400 mx-auto mb-3" />
        <h3 className="text-sm font-bold text-slate-200">Belum ada akun terhubung</h3>
        <p className="text-xs text-slate-500 mt-1">Hubungkan akun WarEra lewat tombol di kanan atas.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4 w-full min-w-0 max-w-7xl mx-auto">
      {/* PENCARIAN PROFIL  */}
      <div className="bg-[#0C0D13] border border-slate-800/50 rounded-xl p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
            Cari profil akun
          </div>
          {selectedId && (
            <button
              onClick={() => setSelectedId(null)}
              className="flex items-center gap-1 text-[10px] font-semibold text-emerald-400 hover:text-emerald-300 cursor-pointer"
            >
              <X className="w-3 h-3" /> Kembali ke akun saya
            </button>
          )}
        </div>
        <div className="relative mt-2">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
          <input
            value={query}
            onChange={(e) => { setQuery(e.target.value); setSearchOpen(true); }}
            onFocus={() => setSearchOpen(true)}
            placeholder="Ketik username atau userId (min. 2 huruf)"
            className="w-full bg-[#08090C] border border-slate-800/50 focus:border-emerald-500/50 rounded-lg py-2 pl-9 pr-3 text-xs text-slate-200 placeholder-slate-600 outline-none transition"
          />
          {searchOpen && searchResults.length > 0 && (
            <div className="absolute z-20 left-0 right-0 mt-1.5 bg-[#08090C] border border-slate-800/50 rounded-lg overflow-hidden max-h-64 overflow-y-auto shadow-xl">
              {searchResults.map((u) => (
                <button
                  key={u.userId}
                  onClick={() => pickProfile(u)}
                  className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-slate-800/60 text-left transition cursor-pointer"
                >
                  {u.avatarUrl ? (
                    <img src={u.avatarUrl} alt="" loading="lazy" decoding="async" className="w-6 h-6 rounded-full border border-slate-700 object-cover" />
                  ) : (
                    <div className="w-6 h-6 rounded-full bg-slate-800 flex items-center justify-center text-[10px] text-slate-400">
                      {u.username.charAt(0).toUpperCase()}
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-bold text-slate-200 truncate">{u.username}</div>
                    <div className="text-[10px] text-slate-500 truncate">ID: {u.userId.slice(0, 8)}… · Lv {u.level}</div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* KARTU PROFIL LENGKAP */}
      <div className="bg-[#0C0D13] border border-slate-800/50 rounded-2xl overflow-hidden">
        <div className="h-24 bg-gradient-to-r from-emerald-950/90 via-slate-900 to-slate-150" />
        <div className="px-2.5 pb-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-[80px_repeat(5,minmax(0,1fr))] gap-2 -mt-12 items-end">
            {/* AVATAR */}
            <div className="row-span-1">
              {profile?.avatarUrl ? (
                <img
                  src={profile.avatarUrl}
                  alt={profile.username}
                  loading="lazy"
                  decoding="async"
                  className="w-20 h-20 rounded-2xl border-3 border-[#010233] object-cover bg-slate-900 shrink-0"
                />
              ) : (
                <div className="w-20 h-20 rounded-2xl border-3 border-[#010233] bg-emerald-500/15 flex items-center justify-center text-emerald-400 font-black text-2xl">
                  {(profile?.username || '?').charAt(0).toUpperCase()}
                </div>
              )}
            </div>
            {/* BERGABUNG */}
            <div className="bg-[#12141C] border border-slate-800/50 rounded-xl p-3 min-w-0">
              <div className="text-[10px] text-slate-500 uppercase tracking-wider font-bold">
                Bergabung
              </div>
              <div className="text-xs font-bold font-mono text-slate-300 mt-1 break-words">
                {fmtDate(profile?.createdAt || '')}
              </div>
            </div>

            {/* LEVEL */}
            <div className="bg-[#12141C] border border-slate-800/50 rounded-xl p-3 min-w-0">
              <div className="flex items-center gap-1 text-[10px] text-slate-500 uppercase tracking-wider font-bold">
                <Star className="w-3 h-3" /> Level
              </div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="text-sm font-black font-mono text-white">
                  {fmtNumber(profile?.level || 0)}
                </span>
                <span
                  className="max-w-[calc(100%-1.5rem)] truncate text-[10px] font-bold font-mono text-slate-300 bg-slate-800/80 rounded px-1.5 py-0.5"
                  title="Rank Level Global"
                >
                  {profile?.rankLevelGlobal ? `#${fmtNumber(profile.rankLevelGlobal)}` : '—'}
                </span>
              </div>
            </div>

            {/* PRESTIGE */}
            <div className="bg-[#12141C] border border-slate-800/50 rounded-xl p-3 min-w-0">
              <div className="flex items-center gap-1 text-[10px] text-slate-500 uppercase tracking-wider font-bold">
                <Skull className="w-3 h-3" /> Prestige
              </div>
              <div className="text-sm font-black font-mono text-center text-white mt-1">
                {fmtNumber(profile?.prestigeLevel || 0)}
              </div>
            </div>

            {/* STATUS AKUN */}
            <div className="col-span-2 sm:col-span-1 min-w-0 flex flex-row flex-wrap items-center justify-start gap-1.5">

              <span className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-full border ${ownProfile
                ? 'text-sky-300 border-sky-500/30 bg-sky-950/30'
                : 'text-emerald-300 border-emerald-500/30 bg-emerald-950/30'
                }`}>
                {ownProfile
                  ? <UserIcon className="w-3.5 h-3.5" />
                  : <CheckCircle2 className="w-3.5 h-3.5" />}
                {ownProfile ? 'Profil lain' : 'Akun terhubung'}
              </span>

              <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-1 rounded-full border ${profile?.isActive
                ? 'text-emerald-300 border-emerald-500/30 bg-emerald-950/30'
                : 'text-slate-400 border-slate-700 bg-slate-900/40'
                }`}>
                <span className={`w-1.5 h-1.5 rounded-full ${profile?.isActive ? 'bg-emerald-400' : 'bg-slate-500'
                  }`} />
                {profile?.isActive ? 'Aktif' : 'Tidak aktif'}
              </span>
            </div>

            {/* TERAKHIR AKTIF */}
            <div className="col-span-2 sm:col-span-1 bg-[#12141C] border border-slate-800/50 rounded-xl p-3 min-w-0">
              <div className="text-[10px] text-slate-500 text-center uppercase tracking-wider font-bold">
                Terakhir aktif
              </div>
              <div className="text-xs font-bold font-mono text-slate-300 mt-1 text-center break-words">
                {fmtDate(profile?.lastConnectionAt || '')}
              </div>
            </div>

          </div>

          <div className="mt-3 flex items-center gap-2 flex-wrap">
            <h1 className="text-xl font-extrabold text-white truncate">{profile?.username || 'Memuat profil…'}</h1>
            {loading && <RefreshCw className="w-4 h-4 text-emerald-400 animate-spin" />}

          </div>
          <div className="mt-1 flex items-center gap-2 text-xs text-slate-400 flex-wrap">

            {country && (
              <span className="inline-flex items-center gap-1.5">
                <span className="text-slate-600">·</span>
                {flagImgUrl(iso) && <img src={flagImgUrl(iso)} alt="" loading="lazy" className="w-4 h-3 object-cover rounded-[2px]" />}
                {country.name}
              </span>
            )}
            {profile?.mu && (
              <span className="inline-flex items-center gap-1.5" title={profile.mu}>
                <span className="text-slate-600">·</span>
                {muAvatarUrl && (
                  <img
                    src={muAvatarUrl}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className="w-4 h-4 rounded-full object-cover border border-slate-700"
                  />
                )}
                <span className="font-bold uppercase tracking-wider text-slate-500">MU</span>
                <span className={muName ? 'text-slate-300 font-semibold truncate max-w-[160px]' : 'font-mono'}>
                  {muName || profile.mu}
                </span>
              </span>
            )}
            {profile?.isPremium && (
              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-1 rounded-full border text-amber-300 border-amber-500/30 bg-amber-950/30">
                <Star className="w-3 h-3" />
                Premium {(profile?.premiumMonthsCount ?? 0) > 0
                  ? `${profile.premiumMonthsCount} bln`
                  : 'Aktif'}
              </span>
            )}
            {!profile?.isPremium && (profile?.premiumMonthsCount ?? 0) > 0 && (
              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-1 rounded-full border text-slate-300 border-slate-600/40 bg-slate-900/50">
                <Star className="w-3 h-3" />
                Pernah premium {profile?.premiumMonthsCount ?? 0} bln
              </span>
            )}
            {profile?.ministerTitle && profile.ministerTitle !== '-' && (
              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-1 rounded-full border text-sky-300 border-sky-500/30 bg-sky-950/30">
                {profile.ministerTitle}
              </span>
            )}
            {profile?.liveWealthBreakdown && (
              <>
                {([
                  ['Companies', profile.liveWealthBreakdown.companies],
                  ['Items', profile.liveWealthBreakdown.items],
                  ['Money', profile.liveWealthBreakdown.money],
                  ['Equipments', profile.liveWealthBreakdown.equipments],
                  ['Weapons', profile.liveWealthBreakdown.weapons],
                 // ['Total', profile.liveWealthBreakdown.total],
                ] as const).map(([label, value]) => value != null && (
                  <span
                    key={label}
                    className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-1 rounded-full border text-slate-300 border-slate-700 bg-slate-900/50"
                  >
                    {label}: {fmtNumber(value)}
                  </span>
                ))}
              </>
            )}
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-5">

            <div className="bg-[#12141C] border border-slate-800/50 rounded-xl p-3">
              <div className="flex items-center gap-1 text-[10px] text-slate-500 uppercase tracking-wider font-bold">
                <Shield className="w-3 h-3" /> Rank Militer
              </div>
              <div
                className="text-sm font-black text-center font-mono text-sky-400 mt-1 truncate"
                title={militaryRankInfo.name}
              >
                {militaryRankInfo.name}
              </div>
              <div className="text-[10px] text-center font-mono text-slate-400">
                +{militaryRankInfo.bonus}% damage
              </div>
              {nextMilitaryRank ? (
                <>
                  <div className="mt-2 h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-sky-500 transition-all"
                      style={{ width: `${militaryRankProgress}%` }}
                    />
                  </div>
                  <div className="mt-1 flex justify-between gap-2 text-[10px] font-mono text-slate-400">
                    <span>{fmtNumber(profile?.damagesCount || 0)}</span>
                    <span>{fmtNumber(nextMilitaryRank.lifetimeDamage)}</span>
                  </div>
                </>
              ) : (
                <div className="mt-2 text-[10px] text-center font-mono text-slate-400">
                  Rank tertinggi
                </div>
              )}
            </div>
            <div className="relative bg-[#12141C] border border-slate-800/50 rounded-xl p-3 overflow-hidden">
              <div className="flex items-center gap-1 text-[10px] text-slate-500 uppercase tracking-wider font-bold">
                <Swords className="w-3 h-3 " /> Total Damage
              </div>
              <div className="text-sm font-black text-left font-mono text-rose-400 mt-1">{fmtNumber(profile?.damagesCount || 0)}</div>
              <div
                className="absolute bottom-3 right-3 max-w-[calc(100%-1.5rem)] truncate text-[10%] font-bold font-mono text-slate-300 bg-slate-800/80 rounded px-1.5 py-0.5"
                title={profile?.rankDamageTier || '—'}
              >
                {profile?.rankDamageTier || '—'}
              </div>
            </div>
            
          </div>


            {/* STATISTIK & PERINGKAT */}
            <div className="mt-5">
              <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-2">
                Statistik & Peringkat
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-3 gap-2 sm:gap-3">

                {/* DAMAGE */}
                <div className="relative bg-[#12141C] border border-slate-800/50 rounded-xl p-3 min-w-0 min-h-[90px]">
                  <div className="text-[10px] text-slate-500 uppercase tracking-wider font-bold">
                    Damage
                  </div>
                  <div className="text-xl font-black font-mono text-white mt-1 pr-12">
                    {fmtNumber(profile?.damagesCount || profile?.rankDamageValue || 0)}
                  </div>
                  <div className={`text-[10px] font-bold font-mono mt-0.5 ${trendClass(snapDelta?.damages)}`}>
                    {snapDelta?.damages != null
                      ? `${fmtSignedInt(snapDelta.damages)} ${snapDelta.label}`
                      : 'data baru dimuat hari ini'}
                  </div>
                  <div className={`absolute bottom-3 right-3 text-[10px] font-bold font-mono text-slate-300 bg-slate-800/80 rounded px-1.5 py-0.5 ${rankClass(snapDelta?.rankDamages)}`}>
                    {profile?.rankDamageGlobal ? `#${fmtNumber(profile.rankDamageGlobal)}` : '—'}
                    {snapDelta?.rankDamages != null && snapDelta.rankDamages !== 0 && (
                      <span className="ml-1">({fmtSignedInt(snapDelta.rankDamages)})</span>
                    )}
                  </div>
                </div>

                {/* WEEKLY DAMAGE */}
                <div className="relative bg-[#12141C] border border-slate-800/50 rounded-xl p-3 min-w-0 min-h-[90px]">
                  <div className="text-[10px] text-slate-500 uppercase tracking-wider font-bold">
                    Weekly Damage
                  </div>
                  <div className="text-xl font-black font-mono text-white mt-1 pr-12">
                    {fmtNumber(profile?.rankWeeklyDamage || 0)}
                  </div>
                  <div className={`text-[10px] font-bold font-mono mt-0.5 ${trendClass(snapDelta?.weeklyDamages)}`}>
                    {snapDelta?.weeklyDamages != null
                      ? `${fmtSignedInt(snapDelta.weeklyDamages)} ${snapDelta.label}`
                      : 'data baru dimuat hari ini'}
                  </div>
                  <div className="absolute bottom-3 right-3 text-[10px] font-bold font-mono text-slate-300 bg-slate-800/80 rounded px-1.5 py-0.5">
                    {profile?.rankWeeklyGlobal ? `#${fmtNumber(profile.rankWeeklyGlobal)}` : '—'}
                  </div>
                </div>

                {/* WEALTH */}
                <div className="relative bg-[#12141C] border border-slate-800/50 rounded-xl p-3 min-w-0 min-h-[90px]">
                  <div className="text-[10px] text-slate-500 uppercase tracking-wider font-bold">
                    Wealth
                  </div>
                  <div className="text-xl font-black font-mono text-white mt-1 pr-12">
                    {fmtNumber(profile?.liveWealth ?? profile?.rankWealthValue ?? 0)}
                  </div>
                  <div className={`text-[10px] font-bold font-mono mt-0.5 ${trendClass(snapDelta?.wealth)}`}>
                    {snapDelta?.wealth != null
                      ? `${fmtSignedMoney(snapDelta.wealth)} ${snapDelta.label}`
                      : 'data baru dimuat hari ini'}
                  </div>
                  <div className={`absolute bottom-3 right-3 text-[10px] font-bold font-mono text-slate-300 bg-slate-800/80 rounded px-1.5 py-0.5 ${rankClass(snapDelta?.rankWealth)}`}>
                    {profile?.rankWealthGlobal ? `#${fmtNumber(profile.rankWealthGlobal)}` : '—'}
                    {snapDelta?.rankWealth != null && snapDelta.rankWealth !== 0 && (
                      <span className="ml-1">({fmtSignedInt(snapDelta.rankWealth)})</span>
                    )}
                  </div>
                </div>

                {/* DAMAGE HARI INI */}
                <div className="col-span-full bg-[#12141C] border border-slate-800/50 rounded-xl p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[10px] text-slate-500 uppercase tracking-wider font-bold">
                      <Swords className="w-3 h-3 text-rose-400" /> Damage Hari Ini
                    </div>
                    <div className="flex items-center gap-2 text-[10px] font-mono">
                      {damageToday?.date && <span className="text-slate-500">{damageToday.date}</span>}
                      {damageToday && <span className="text-slate-500">{(damageToday.battles || []).length} battle</span>}
                      {damageToday?.scannedAt && (
                        <span className="text-slate-600" title={`${damageToday.candidateCount ?? 0} kandidat battle`}>
                          {new Date(damageToday.scannedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      )}
                      <span
                        className="text-rose-300 font-black"
                        title={
                          statDamageDelta != null
                            ? `Dari stat damages: +${fmtNumber(statDamageDelta)} sejak ${snapDelta?.label || 'snapshot terakhir'} · rincian battle ${fmtNumber(scanDamageTotal)}`
                            : 'Hasil scan battle ranking'
                        }
                      >
                        {fmtNumber(todayDamageTotal)}
                      </span>
                    </div>
                  </div>

                  {damageTodayLoading ? (
                    <div className="mt-2 h-10 rounded-lg bg-slate-800/40 animate-pulse" />
                  ) : !damageToday || !Array.isArray(damageToday.battles) || damageToday.battles.length === 0 ? (
                    <p className="mt-2 text-[10px] text-slate-600">
                      {todayDamageTotal > 0
                        ? `Rincian battle belum tersedia (scan ${fmtNumber(scanDamageTotal)} dari ${damageToday?.candidateCount ?? 0} kandidat).`
                        : `Belum ada damage tercatat hari ini${damageToday ? ` (${damageToday.candidateCount ?? 0} kandidat battle)` : ''}.`}
                    </p>
                  ) : (
                    <div className="mt-2 grid grid-cols-1 lg:grid-cols-2 gap-2">
                      {damageToday.battles.map((row) => {
                        const ownIso = isoForCountry(row.ownCountryCode, row.ownCountryName) || row.ownCountryCode.toLowerCase();
                        const oppIso = isoForCountry(row.opponentCountryCode, row.opponentCountryName) || row.opponentCountryCode.toLowerCase();
                        return (
                          <div
                            key={row.battleId}
                            className="flex items-center gap-1.5 rounded-lg border border-slate-800/50 bg-[#0A0B10] px-2.5 py-1.5 text-[10px] font-mono"
                            title={`${row.ownCountryName || row.ownCountryCode} → ${row.opponentCountryName || row.opponentCountryCode}`}
                          >
                            <span className={`shrink-0 font-bold ${row.side === 'attacker' ? 'text-sky-400' : 'text-rose-400'}`}>
                              {row.side === 'attacker' ? '⚔️' : '🛡️'}
                            </span>
                            {flagImgUrl(ownIso) && (
                              <img src={flagImgUrl(ownIso)} alt="" loading="lazy" className="w-4 h-3 object-cover rounded-[2px] shrink-0" />
                            )}
                            <span className="shrink-0 text-slate-600">→</span>
                            {flagImgUrl(oppIso) && (
                              <img src={flagImgUrl(oppIso)} alt="" loading="lazy" className="w-4 h-3 object-cover rounded-[2px] shrink-0" />
                            )}
                            <span className="truncate min-w-0 text-slate-200">
                              {row.opponentCountryName || row.opponentCountryCode || '—'}
                            </span>
                            <span className="shrink-0 text-slate-500">
                              {row.rank > 0 ? `#${fmtNumber(row.rank)}` : '—'}/{fmtNumber(row.totalParticipants)}
                            </span>
                            <span className="ml-auto shrink-0 text-slate-200 font-bold">{fmtNumber(row.damage)}</span>
                            {row.isActive && <span className="shrink-0 text-[8px] text-emerald-400">LIVE</span>}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* AKTIVITAS */}
                <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">

                  <div className="bg-[#12141C] border border-slate-800/50 rounded-xl p-3">
                    <div className="text-[10px] text-slate-500 uppercase tracking-wider font-bold">Terakhir Kerja</div>
                    <div className="text-xs font-bold font-mono text-slate-300 mt-1">{fmtDate(profile?.lastWorkAt || '')}</div>
                  </div>
                </div>

              </div>
            </div>
          </div>
        </div>
      </div>
      );
      
};