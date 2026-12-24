import React, { Fragment, useEffect, useId, useState } from 'react';
import { AlertCircle, CheckCircle2, Coins, RefreshCw, Search, Shield, Skull, Star, Swords, User as UserIcon, X } from 'lucide-react';
import TopDamagePanel from './TopDamagePanel';
import { getUserById } from '../services/warera/userService';
import { getMuById } from '../services/warera/muService';
import { getPartyById } from '../services/warera/partyService';
import { getCountryMap, flagImgUrl, isoForCountry } from '../utils/countryFlag';
import { searchUserProfiles } from '../api/trackerApi';
import { getRankingHistoryBatch, type RankingHistoryDay } from '../api/rankingHistory';
import { useMemo } from 'react';
import type { UserProfileRow, UserSearchResult } from '../utils/userProfiles';
import { getMilitaryRankByLevel, getNextMilitaryRank } from '../data/combatConfig';
import { getBattleLoot, type LootItem } from '../api/lootClient';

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
  /** Isi loot setelah loader battle menyelesaikan fetch (kosong bila gagal/tertunda). */
  loot?: LootItem[];
}

interface PlayerDamageToday {
  userId: string;
  date: string;
  scannedAt?: string;
  fromDb?: boolean;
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

interface PlayerDamageHistoryRow {
  date?: string;
  totalDamage?: number;
  battles?: number;
  lastCapturedAt?: string | null;
}

interface PlayerDamageHistoryRow {
  date?: string;
  totalDamage?: number;
  battles?: number;
  lastCapturedAt?: string | null;
}

interface DamageHistoryRow {
  date: string;
  totalDamage: number;
  battles: number;
  lastCapturedAt: string | null;
}

interface SkillBar {
  currentBarValue: number;
  value: number;
  total: number;
  hourlyBarRegen: number;
}

interface RankingEntry {
  key: string;
  label: string;
  value: number;
  rank: number;
  tier: string;
}

// Semua rankingType yang dipakai UI. Nama sudah dikoreksi sesuai API resmi:
// userGemPurcashed -> userGemsPurchased, userSkinOwned -> userSkinsOwned,
// userClaimMissionsClaimed -> userMissionsClaimed.
const RANKING_LABELS: Record<string, string> = {
  weeklyUserDamages: 'Weekly Damage',
  userDamages: 'Damage',
  userWealth: 'Wealth',
  userLevel: 'Level',
  userSubscribers: 'Subscribers',
  userReferrals: 'Referrals',
  userTerrain: 'Ground',
  userPremiumMonths: 'Premium Months',
  userPremiumGifts: 'Premium Gifts',
  userCasesOpened: 'Cases Opened',
  userGemsPurchased: 'Gems Purchased',
  userBounty: 'Bounty',
  userMercenaryEarnings: 'Mercenary Earnings',
  userSkinsOwned: 'Skins Owned',
  userMilestoneTiers: 'Milestone Tiers',
  userMissionsClaimed: 'Missions Claimed',
};

// rankingType yang history -nya ditolak API (403). Tetap tampil dari rankings.
const RANKING_HISTORY_DENIED = new Set(['userGemsPurchased']);

interface DisplayProfile extends UserProfileRow {
  source: 'live';
  liveWealth?: number;
  liveWealthBreakdown?: WealthBreakdown;
  ministerTitle?: string;
  rankWeeklyDamageTier?: string;
  rankWealthTier?: string;
  rankLevelTier?: string;
  party?: string;
  skillBars?: {
    health?: SkillBar;
    hunger?: SkillBar;
    energy?: SkillBar;
  };
  rankingRows?: RankingEntry[];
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

function mapSkillBar(raw: any): SkillBar | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  return {
    currentBarValue: toNumber(raw.currentBarValue),
    value: toNumber(raw.value),
    total: toNumber(raw.total),
    hourlyBarRegen: toNumber(raw.hourlyBarRegen),
  };
}

function mapLiveProfile(userId: string, data: any, fallback?: any): DisplayProfile {
  const d = data || {};
  const stats = d.stats || {};
  const leveling = d.leveling || {};
  const rankings = d.rankings || {};
  const dates = d.dates || {};
  const infos = d.infos || {};
  const skills = d.skills || {};

  const rankingRows: RankingEntry[] = Object.entries(RANKING_LABELS).flatMap(([key, label]) => {
    const raw = rankings[key];
    if (!raw || typeof raw !== 'object') return [];
    const value = toNumber(raw.value);
    const rank = toNumber(raw.rank);
    const tier = String(raw.tier || '');
    if (!value && !rank && !tier) return [];
    return [{ key, label, value, rank, tier }];
  });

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
    rankWeeklyDamageTier: String(rankings.weeklyUserDamages?.tier || d.rankWeeklyDamageTier || ''),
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
    rankWealthTier: String(rankings.userWealth?.tier || d.rankWealthTier || ''),
    rankLevelGlobal: toNumber(rankings.userLevel?.rank ?? d.rankLevelGlobal),
    rankLevelTier: String(rankings.userLevel?.tier || d.rankLevelTier || ''),
    skillBars: {
      health: mapSkillBar(skills.health),
      hunger: mapSkillBar(skills.hunger),
      energy: mapSkillBar(skills.energy),
    },
    rankingRows,
    congressMemberOf: String(d.congressMemberOf || ''),
    ministerTitle: String(d.ministerTitle || infos.ministerTitle || ''),
    mu: String(d.mu || fallback?.mu || ''),
    party: String(d.party || fallback?.party || ''),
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

// Warna tier mengikuti game: bronze, silver, gold, platinum=hijau,
// diamond=biru, master=ungu. Fallback abu untuk tier tak dikenal.
const TIER_COLORS: Record<string, { text: string; bg: string; border: string }> = {
  bronze: { text: '#d9a066', bg: 'rgba(205,127,50,0.12)', border: 'rgba(205,127,50,0.35)' },
  silver: { text: '#d7dde5', bg: 'rgba(192,192,192,0.12)', border: 'rgba(192,192,192,0.35)' },
  gold: { text: '#fbbf24', bg: 'rgba(255,215,0,0.12)', border: 'rgba(255,215,0,0.35)' },
  platinum: { text: '#34d399', bg: 'rgba(52,211,153,0.12)', border: 'rgba(52,211,153,0.35)' },
  diamond: { text: '#38bdf8', bg: 'rgba(56,189,248,0.12)', border: 'rgba(56,189,248,0.35)' },
  master: { text: '#c084fc', bg: 'rgba(192,132,252,0.12)', border: 'rgba(192,132,252,0.35)' },
};

function getTierColor(tier?: string) {
  return TIER_COLORS[String(tier || '').trim().toLowerCase()] || {
    text: '#94a3b8',
    bg: 'rgba(148,163,184,0.10)',
    border: 'rgba(148,163,184,0.30)',
  };
}

function RankTierChip({ tier }: { tier?: string }) {
  if (!tier) return null;
  const color = getTierColor(tier);
  return (
    <span
      className="rounded border px-1.5 py-0.5 text-[8px] font-black uppercase tracking-wider"
      style={{ color: color.text, backgroundColor: color.bg, borderColor: color.border }}
      title={`Tier ${tier}`}
    >
      {tier}
    </span>
  );
}

function SkillBars({ bars }: { bars?: DisplayProfile['skillBars'] }) {
  const rows = [
    { label: 'Health', bar: bars?.health, fill: 'bg-green-400' },
    { label: 'Hunger', bar: bars?.hunger, fill: 'bg-red-400' },
    { label: 'Energy', bar: bars?.energy, fill: 'bg-blue-400' },
  ];
  if (!rows.some((row) => row.bar && row.bar.total > 0)) return null;

  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-5">
      {rows.map((row) => {
        const bar = row.bar;
        if (!bar || bar.total <= 0) return null;
        const pct = Math.min(100, Math.max(0, (bar.currentBarValue / bar.total) * 100));
        return (
          <div key={row.label} className="bg-[#12141C] border border-slate-800/50 rounded-xl p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[9px] font-bold uppercase tracking-wider text-slate-500">
                {row.label}
              </span>
              <span className="text-[10px] font-mono font-bold text-slate-300">
                {fmtNumber(bar.currentBarValue)}
                <span className="text-slate-600">/{fmtNumber(bar.total)}</span>
              </span>
            </div>
            <div className="mt-1.5 h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
              <div className={`h-full rounded-full ${row.fill}`} style={{ width: `${pct}%` }} />
            </div>
            <div className="mt-1 flex items-center justify-between gap-2 text-[9px] font-mono text-slate-500">
              <span>value {fmtNumber(bar.value)}</span>
              <span>+{fmtNumber(bar.hourlyBarRegen)}/jam</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// Sparkline 7 hari di belakang kartu statistik. Default memakai `value`;
// `rank` disiapkan untuk versi berikutnya.
function RankingHistorySparkline({
  history,
  metric = 'value',
  color = '#34d399',
  valueLabel = 'wealth',
}: {
  history: RankingHistoryDay[];
  metric?: 'value' | 'rank';
  color?: string;
  valueLabel?: string;
}) {
  const rawId = useId();
  const gradientId = `ranking-spark-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const values = history.map((row) => (metric === 'rank' ? -row.rank : row.value));
  if (values.length < 2) return null;

  const width = 300;
  const height = 90;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const points = values.map((value, index) => ({
    x: (index / (values.length - 1)) * width,
    y: height - 8 - ((value - min) / span) * (height - 16),
  }));
  const line = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const area = `M0,${height} L${points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' L')} L${width},${height} Z`;

  return (
    <svg
      className="pointer-events-none absolute inset-0 h-full w-full"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.22" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={area} fill={`url(#${gradientId})`} />
      <polyline
        points={line}
        fill="none"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
        opacity={0.75}
      />
      {points.map((p, index) => {
        const row = history[index];
        const label = `${row.day} · ${valueLabel} ${fmtNumber(row.value)} · rank #${fmtNumber(row.rank)}`;
        return (
          <circle
            key={row.day}
            cx={p.x}
            cy={p.y}
            r={3}
            fill={color}
            stroke="#0C0D13"
            strokeWidth={1}
            style={{ pointerEvents: 'all' }}
          >
            <title>{label}</title>
          </circle>
        );
      })}
    </svg>
  );
}

function MiniSparkline({ history, color }: { history: RankingHistoryDay[]; color: string }) {
  if (history.length < 2) {
    return (
      <span className="shrink-0 text-[10px] font-mono text-slate-600" title="History tidak tersedia">
        —
      </span>
    );
  }
  const width = 96;
  const height = 30;
  const values = history.map((row) => row.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const points = values.map((value, index) => ({
    x: 2 + (index / (values.length - 1)) * (width - 4),
    y: height - 3 - ((value - min) / span) * (height - 6),
  }));
  const line = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const last = points[points.length - 1];

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-[30px] w-14 shrink-0 sm:w-24" aria-hidden="true">
      <polyline
        points={line}
        fill="none"
        stroke={color}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={0.85}
      />
      <circle cx={last.x} cy={last.y} r={2} fill={color} />
      <title>
        {history.map((row) => `${row.day}: ${fmtNumber(row.value)} (#${fmtNumber(row.rank)})`).join('\n')}
      </title>
    </svg>
  );
}

// Delta nilai live vs snapshot terakhir (H-1). Dipakai arrow di kartu Rankings.
// Positif = nilai naik, negatif = nilai turun, 0 = statis.
function latestDelta(history: RankingHistoryDay[], current: number): number | null {
  if (!history.length) return null;
  return current - history[history.length - 1].value;
}

function RankingsSection({
  rows,
  history,
}: {
  rows?: RankingEntry[];
  history: Record<string, RankingHistoryDay[]>;
}) {
  if (!rows?.length) return null;
  return (
    <div className="col-span-full mt-5">
      <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-2">
        Rankings
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 sm:gap-3">
        {rows.map((row) => (
          <div key={row.key} className="bg-[#12141C] border border-slate-800/50 rounded-xl p-2.5 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[9px] font-bold uppercase tracking-wider text-slate-500 truncate">
                {row.label}
              </span>
              <RankTierChip tier={row.tier} />
            </div>
            <div className="mt-1 flex items-end justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-black font-mono text-white truncate">
                  {fmtNumber(row.value)}
                </div>
                <div className="mt-0.5 flex items-center gap-1 text-[8px] sm:text-[9px] font-mono">
                  {(() => {
                    const delta = latestDelta(history[row.key] || [], row.value);
                    if (delta == null || delta === 0) {
                      return <span className="text-slate-600">—</span>;
                    }
                    return (
                      <span className={delta > 0 ? 'text-emerald-400' : 'text-rose-400'}>
                        {delta > 0 ? '⬆' : '⬇'} {fmtNumber(Math.abs(delta))}
                      </span>
                    );
                  })()}
                  <span className="text-slate-700">·</span>
                  <span className="text-slate-500">{row.rank ? fmtNumber(row.rank) : '—'}</span>
                </div>
              </div>
              <MiniSparkline history={history[row.key] || []} color={getTierColor(row.tier).text} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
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
  const [partyName, setPartyName] = useState<string | null>(null);
  const [partyAvatarUrl, setPartyAvatarUrl] = useState<string | null>(null);
  const [damageToday, setDamageToday] = useState<PlayerDamageToday | null>(null);
  const [damageTodayLoading, setDamageTodayLoading] = useState(false);
  const [damageHistory, setDamageHistory] = useState<DamageHistoryRow[]>([]);
  const [rankingHistory, setRankingHistory] = useState<Record<string, RankingHistoryDay[]>>({});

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
          rankWeeklyDamageTier: '',
          rankWealthValue: 0,
          rankWealthGlobal: 0,
          rankWealthTier: '',
          rankLevelGlobal: 0,
          rankLevelTier: '',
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

  useEffect(() => {
    const partyId = profile?.party;
    if (!partyId) {
      setPartyName(null);
      setPartyAvatarUrl(null);
      return;
    }
    let cancelled = false;
    setPartyName(null);
    setPartyAvatarUrl(null);
    getPartyById(partyId).then((res) => {
      if (!cancelled && res.success && res.data) {
        setPartyName(res.data.name || null);
        setPartyAvatarUrl(res.data.avatarUrl || res.data.avatar || null);
      }
    });
    return () => { cancelled = true; };
  }, [profile?.party]);

  // Riwayat harian dari DB (battle_damage) — dipakai panel "sasaran hari ini".
  useEffect(() => {
    const p = profile;
    if (!p?.userId) { setDamageHistory([]); return; }
    let cancelled = false;
    setDamageHistory([]);
    fetch(`/api/tracker/player-damage-history?userId=${encodeURIComponent(p.userId)}&days=7`)
      .then((res) => (res.ok ? res.json() : null) as Promise<any>)
      .then((json: any) => {
        if (!cancelled) {
          const rows: DamageHistoryRow[] = Array.isArray(json?.data?.rows)
            ? json.data.rows.map((r: any) => ({
                date: String(r?.date || ''),
                totalDamage: Number(r?.total_damage ?? r?.totalDamage) || 0,
                battles: Number(r?.battles) || 0,
                lastCapturedAt: r?.last_captured_at ? String(r.last_captured_at) : null,
              }))
            : [];
          setDamageHistory(rows);
        }
      })
      .catch(() => { if (!cancelled) setDamageHistory([]); });
    return () => { cancelled = true; };
  }, [profile?.userId]);

  // Damage Hari Ini — dari DB (battle_damage) atau scan api2.
  useEffect(() => {
    const p = profile;
    if (!p?.userId) {
      setDamageToday(null);
      return;
    }
    let cancelled = false;
    setDamageToday(null);
    setDamageTodayLoading(true);
    fetch(`/api/tracker/player-damage?userId=${encodeURIComponent(p.userId)}${p.userId === ownUserId ? '&refresh=1' : ''}`)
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
  }, [profile?.userId, ownUserId]);

  // History 7 hari semua rankingType (satu batch request). Tidak menulis DB.
  useEffect(() => {
    const userId = profile?.userId;
    const types = (profile?.rankingRows?.length
      ? profile.rankingRows.map((row) => row.key)
      : ['userDamages', 'weeklyUserDamages', 'userWealth'])
      .filter((key) => !RANKING_HISTORY_DENIED.has(key));
    if (!userId) { setRankingHistory({}); return; }
    let cancelled = false;
    setRankingHistory({});
    getRankingHistoryBatch({ entityId: userId, rankingTypes: types, range: '7d' })
      .then((map) => { if (!cancelled) setRankingHistory(map); })
      .catch(() => { if (!cancelled) setRankingHistory({}); });
    return () => { cancelled = true; };
  }, [profile?.userId, profile?.rankingRows]);

  const pickProfile = (row: UserSearchResult) => {
    setSelectedId(row.userId);
    setQuery('');
    setSearchOpen(false);
  };

  const ownProfile = selectedId !== null && selectedId !== ownUserId;
  const iso = country ? (isoForCountry(country.code, country.name) || country.code.toLowerCase()) : '';

  // DB (battle_damage) -> total hari ini, termasuk sisi defender.
  const scanDamageTotal = damageToday?.totalDamage || 0;
  const useDbTotal = Boolean(damageToday?.fromDb);
  // `battles` kosong saat data dari DB: total sudah lengkap dari SUM(),
  // jadi stat live tidak perlu menimpanya (selalu boleh lebih kecil).
  const statDamageTotal = !useDbTotal ? (latestDelta(rankingHistory.userDamages || [], profile?.damagesCount ?? profile?.rankDamageValue ?? 0) ?? 0) : 0;
  const dbTodayTotal = damageHistory.length > 0
    ? Number(damageHistory.find((row) => row.date?.slice(0, 10) === (damageToday?.date || new Date().toISOString().slice(0, 10)))?.totalDamage) || 0
    : 0;
  const dbHistoryTotal = damageHistory.length > 0
    ? Number(damageHistory[damageHistory.length - 1]?.totalDamage) || 0
    : 0;
  const todayDamageTotal = useDbTotal
    ? (scanDamageTotal > 0 ? scanDamageTotal : dbTodayTotal > 0 ? dbTodayTotal : dbHistoryTotal)
    : Math.max(statDamageTotal, scanDamageTotal);

  const battleRows = useMemo(
    () => (Array.isArray(damageToday?.battles) ? (damageToday!.battles as PlayerDamageBattle[]) : []),
    [damageToday],
  );

  // Loot per battle (api2 battleLootSummary, batch 8/call). Hanya untuk battle
  // yang sudah muncul di damage hari ini; hasil di-cache 5 menit.
  const [lootByBattle, setLootByBattle] = useState<Record<string, LootItem[]>>({});

  useEffect(() => {
    const battleIds = battleRows.map((row) => row.battleId).filter((id) => !!id);
    const userId = profile?.userId;
    setLootByBattle({});
    if (!userId || battleIds.length === 0) return;
    let cancelled = false;
    getBattleLoot(battleIds, userId)
      .then((map) => {
        if (cancelled) return;
        const next: Record<string, LootItem[]> = {};
        for (const id of battleIds) {
          const items = map[id]?.items || [];
          if (items.length > 0) next[id] = items;
        }
        setLootByBattle(next);
      })
      .catch(() => {
        if (!cancelled) setLootByBattle({});
      });
    return () => { cancelled = true; };
  }, [battleRows.map((row) => row.battleId).join('|'), profile?.userId]);

  const militaryRankLevel = profile?.militaryRank ?? 0;
  const militaryRankInfo = getMilitaryRankByLevel(militaryRankLevel);
  const militaryRankStars = militaryRankInfo.name.match(/^(\d+★)/)?.[1] || '★';
  const militaryRankName = militaryRankInfo.name.replace(/^\d+★\s*/, '');
  const nextMilitaryRank = getNextMilitaryRank(militaryRankLevel);
  const militaryRankProgress = nextMilitaryRank
    ? Math.min(
        100,
        Math.max(
          0,
          (((profile?.damagesCount ?? 0) - militaryRankInfo.lifetimeDamage) /
            Math.max(1, nextMilitaryRank.lifetimeDamage - militaryRankInfo.lifetimeDamage)) *
            100,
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
            <span className={`inline-flex items-center gap-1.5 text-[10px] font-semibold px-2 py-0.5 rounded-full border ${ownProfile
                ? 'text-sky-300 border-sky-500/30 bg-sky-950/30'
                : 'text-emerald-300 border-emerald-500/30 bg-emerald-950/30'
                }`}>
                {ownProfile
                  ? <UserIcon className="w-3.5 h-3.5" />
                  : <CheckCircle2 className="w-3.5 h-3.5" />}
                {ownProfile ? 'Profil lain' : 'Akun terhubung'}
              </span>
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
        <div className="h-20 sm:h-24 bg-gradient-to-r from-emerald-950/90 via-slate-900 to-slate-150" />
        <div className="px-2.5 pb-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:flex lg:items-end lg:gap-1.5 gap-1.5 -mt-10 sm:-mt-12 items-end">
            {/* AVATAR */}
            <div className="col-span-2 sm:col-span-1 shrink-0 pb-1 sm:pb-0">
              {profile?.avatarUrl ? (
                <img
                  src={profile.avatarUrl}
                  alt={profile.username}
                  loading="lazy"
                  decoding="async"
                  className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl border-3 border-[#010233] object-cover bg-slate-900"
                />
              ) : (
                <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl border-3 border-[#010233] bg-emerald-500/15 flex items-center justify-center text-emerald-400 font-black text-xl sm:text-2xl">
                  {(profile?.username || '?').charAt(0).toUpperCase()}
                </div>
              )}
            </div>
            {/* IDENTITAS */}
            <div className="col-span-2 sm:col-span-2 min-w-0 flex flex-col justify-end pb-1">
              <div className="flex items-center gap-x-2 gap-y-1 flex-wrap">
                <h1 className="text-lg sm:text-xl font-extrabold text-white truncate">
                  {profile?.username || 'Memuat profil…'}
                </h1>
                {loading && <RefreshCw className="w-4 h-4 text-emerald-400 animate-spin" />}
              </div>
              <div className="mt-1 flex items-start gap-1.5 text-xs text-slate-400 flex-wrap">
                {country && (
                  <span className="inline-flex items-center gap-1.5 py-0.5">
                    {flagImgUrl(iso) && <img src={flagImgUrl(iso)} alt="" loading="lazy" className="w-4 h-3 object-cover rounded-[2px]" />}
                    {country.name}
                  </span>
                )}
                {profile?.mu && (
                  <span className="inline-flex items-center gap-1 py-0.5" title={profile.mu}>
                    {muAvatarUrl && (
                      <img
                        src={muAvatarUrl}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="w-4 h-4 rounded-full object-cover border border-slate-700"
                      />
                    )}
                    <span className="font-bold uppercase tracking-wider text-slate-500 text-[10px]">MU</span>
                    <span className={muName ? 'text-slate-300 font-semibold truncate max-w-[120px] sm:max-w-[160px]' : 'font-mono text-[10px]'}>
                      {muName || profile.mu}
                    </span>
                  </span>
                )}
                {profile?.party && (
                  <span className="inline-flex items-center gap-1 py-0.5" title={profile.party}>
                    {partyAvatarUrl && (
                      <img
                        src={partyAvatarUrl}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="w-4 h-4 rounded-full object-cover border border-slate-700"
                      />
                    )}
                    <span className="font-bold uppercase tracking-wider text-slate-500 text-[10px]">Party</span>
                    <span className={partyName ? 'text-slate-300 font-semibold truncate max-w-[120px] sm:max-w-[160px]' : 'font-mono text-[10px]'}>
                      {partyName || profile.party}
                    </span>
                  </span>
                )}
                <div className="flex items-center gap-1.5 py-0.5">
                  <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${profile?.isActive
                    ? 'text-emerald-300 border-emerald-500/30 bg-emerald-950/30'
                    : 'text-slate-400 border-slate-700 bg-slate-900/40'
                    }`}>
                    <span className={`w-1.5 h-1.5 rounded-full ${profile?.isActive ? 'bg-emerald-400' : 'bg-slate-500'
                      }`} />
                    {profile?.isActive ? 'Aktif' : 'Tidak aktif'}
                  </span>
                  {profile?.isPremium && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border text-amber-300 border-amber-500/30 bg-amber-950/30">
                      <Star className="w-3 h-3" />
                      Premium {(profile?.premiumMonthsCount ?? 0) > 0
                        ? `${profile.premiumMonthsCount} bln`
                        : 'Aktif'}
                    </span>
                  )}
                  {profile?.ministerTitle && profile.ministerTitle !== '-' && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border text-sky-300 border-sky-500/30 bg-sky-950/30">
                      {profile.ministerTitle}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>

            
            
          {/* INFO */}
          <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-2">
            Info
          </div>
          <div className="mt-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-1.5 sm:gap-3">
            {/* BERGABUNG */}
            <div className="bg-[#12141C] border border-slate-800/50 rounded-xl p-2.5 min-w-0 h-[64px] flex flex-col justify-center">
              <div className="text-[9px] text-slate-500 text-center uppercase tracking-wider font-bold">
                Bergabung
              </div>
              <div className="text-[11px] font-bold text-center font-mono text-slate-300 mt-0.5 truncate">
                {fmtDate(profile?.createdAt || '')}
              </div>
            </div>

            {/* LEVEL */}
            <div className="bg-[#12141C] border border-slate-800/50 rounded-xl p-2.5 min-w-0 h-[64px] flex flex-col justify-center">
              <div className="text-[9px] text-slate-500 uppercase tracking-wider text-center font-bold">
                Level
              </div>
              <div className="text-base font-black text-center font-mono text-white mt-0.5 leading-none">
                {fmtNumber(profile?.level || 0)}
              </div>
            </div>

            {/* PRESTIGE */}
            <div className="bg-[#12141C] border border-slate-800/50 rounded-xl p-2.5 min-w-0 h-[64px] flex flex-col justify-center items-center text-center">
              <div className="flex items-center justify-center gap-1 text-[9px] text-slate-500 uppercase tracking-wider font-bold">
                <Skull className="w-3 h-3 shrink-0" /> Prestige
              </div>
              <div className="text-base font-black font-mono text-slate-300 mt-0.5 leading-none">
                {fmtNumber(profile?.prestigeLevel || 0)}
              </div>
            </div>

            {/* TERAKHIR AKTIF */}
            <div className="bg-[#12141C] border border-slate-800/50 rounded-xl p-2.5 min-w-0 h-[64px] flex flex-col justify-center items-center text-center">
              <div className="text-[9px] text-slate-500 uppercase tracking-wider text-center font-bold">
                Terakhir aktif
              </div>
              <div className="text-[11px] font-bold font-mono text-slate-300 mt-0.5 text-center truncate">
                {fmtDate(profile?.lastConnectionAt || '')}
              </div>
            </div>
            <div className="bg-[#12141C] border border-slate-800/50 rounded-xl p-2.5 min-w-0 h-[64px] flex flex-col justify-center items-center text-center">
              <div className="text-[9px] text-slate-500 uppercase tracking-wider font-bold">Terakhir Kerja</div>
              <div className="text-[11px] font-bold font-mono text-slate-300 mt-0.5 truncate w-full">
                {fmtDate(profile?.lastWorkAt || '')}
              </div>
            </div>
          </div>

          <SkillBars bars={profile?.skillBars} />

          <div className="grid grid-cols-1 gap-3 mt-2">
            

            <div className="bg-transparent p-3">
              <div className="flex items-center gap-1 text-[10px] text-slate-500 uppercase tracking-wider font-bold">
                <Shield className="w-3 h-3" /> Rank Militer
              </div>
              <div className="mt-2 flex items-center justify-left">
                <div
                  className="relative shrink-0"
                  style={{ width: 120, height: 120 }}
                  title={`Progres rank ${Math.round(militaryRankProgress)}%`}
                >
                  <svg width="120" height="120" viewBox="0 0 120 120" className="absolute inset-0" aria-hidden="true">
                    <circle cx="60" cy="60" r="48" fill="none" stroke="#1e293b" strokeWidth="5" />
                    <circle
                      cx="60"
                      cy="60"
                      r="48"
                      fill="none"
                      stroke="#0ea5e9"
                      strokeWidth="5"
                      strokeLinecap="round"
                      pathLength={100}
                      strokeDasharray={`${militaryRankProgress} 100`}
                      transform="rotate(-90 60 60)"
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center px-2 text-center">
                    <span className="text-base font-black font-mono text-sky-400 leading-none">
                      {militaryRankStars}
                    </span>
                    <span className="mt-0.5 max-w-[92px] text-[9px] font-bold font-mono text-sky-300 leading-tight break-words">
                      {militaryRankName}
                    </span>
                    <span className="mt-0.5 text-[9px] font-mono text-slate-400">
                      {militaryRankInfo.bonus}%
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>


                {/* WEALTH BREAKDOWN */}
                {profile?.liveWealthBreakdown && (
                  <div className="col-span-full bg-[#12141C] border border-slate-800/50 rounded-xl p-3">
                    <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-2">
                      <Coins  className="w-3.5 h-3.5 text-amber-300" /> Wealth
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                      {([
                        ['Companies', profile.liveWealthBreakdown.companies],
                        ['Items', profile.liveWealthBreakdown.items],
                        ['Money', profile.liveWealthBreakdown.money],
                        ['Equipments', profile.liveWealthBreakdown.equipments],
                        ['Weapons', profile.liveWealthBreakdown.weapons],
                      ] as const).map(([label, value]) => value != null && (
                        <div key={label} className="rounded-lg border border-slate-800 bg-slate-900/40 px-2.5 py-2 min-w-0">
                          <div className="text-[9px] font-bold uppercase tracking-wider text-slate-500">
                            {label}
                          </div>
                          <div className="text-xs font-black font-mono text-slate-200 mt-0.5 truncate">
                            {fmtNumber(value)}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <RankingsSection rows={profile?.rankingRows} history={rankingHistory} />

                
                <div className="col-span-full text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-2">
                
              </div>
                <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-2">
        sasaran hari ini
      </div>
                <div className="col-span-full bg-[#12141C] border border-slate-800/50 rounded-xl p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[10px] text-slate-500 uppercase tracking-wider font-bold">
                      <Swords className="w-3 h-3 text-rose-400" /> Damage Hari Ini
                    </div>
                    <div className="flex items-center gap-2 text-[10px] font-mono">
                      {damageToday?.date && <span className="text-slate-500">{damageToday.date}</span>}
                      {damageHistory.length > 0 && (
                        <span className="text-slate-600" title="Riwayat 7 hari dari DB (battle_damage), baris hari ini disorot">7 hari</span>
                      )}
                      {damageToday && <span className="text-slate-500">{battleRows.length} battle</span>}
                      {damageToday?.fromDb && (
                        <span className="text-[8px] text-emerald-500/70" title="Data dari DB (battle_damage)">DB</span>
                      )}
                      {damageToday?.scannedAt && (
                        <span className="text-slate-600" title={`${damageToday.candidateCount ?? 0} kandidat battle`}>
                          {new Date(damageToday.scannedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      )}
                      <span
                        className="text-rose-300 font-black"
                        title={
                          statDamageTotal > 0
                            ? `Status damages live − snapshot H-1: +${fmtNumber(statDamageTotal)} · rincian battle ${fmtNumber(scanDamageTotal)}`
                            : useDbTotal
                              ? 'Total dari DB (battle_damage, semua sisi)'
                              : 'Hasil scan battle ranking'
                        }
                      >
                        {fmtNumber(todayDamageTotal)}
                      </span>
                    </div>
                  </div>

                  {damageTodayLoading ? (
                    <div className="mt-2 h-10 rounded-lg bg-slate-800/40 animate-pulse" />
                  ) : damageHistory.length > 0 ? (
                    <div className="mt-2 space-y-1">
                      {damageHistory.slice(0, 7).map((row: any) => (
                        <div key={row?.date} className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[10px] font-mono ${String(row?.date || '').slice(0, 10) === (damageToday?.date || new Date().toISOString().slice(0, 10))
                          ? 'border-rose-500/30 bg-rose-950/20'
                          : 'border-slate-800/50 bg-[#0A0B10]'}`}>
                          <span className="shrink-0 text-slate-400 w-16">{row?.date ? new Date(row.date).toLocaleDateString('id-ID', { day: '2-digit', month: 'short' }) : '—'}</span>
                          <span className="shrink-0 text-slate-500">{Number(row?.battles) || 0} battle</span>
                          <span className="ml-auto shrink-0 text-rose-300 font-bold">{fmtNumber(Number(row?.totalDamage) || 0)}</span>
                        </div>
                      ))}
                    </div>
                  ) : damageToday?.battles && damageToday.battles.length > 0 ? (
                    <div className="mt-2 grid grid-cols-1 lg:grid-cols-2 gap-2">
                      {battleRows.map((row) => {
                        const ownIso = isoForCountry(row.ownCountryCode, row.ownCountryName) || row.ownCountryCode.toLowerCase();
                        const oppIso = isoForCountry(row.opponentCountryCode, row.opponentCountryName) || row.opponentCountryCode.toLowerCase();
                        return (
                          <Fragment key={row.battleId}>
                            <div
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
                              {row.isActive && <span className="shrink-0 text-[8px] text-emerald-400">Active</span>}
                            </div>
                            {/* Item loot per battle, hanya kalau api2 benar-benar memberi data
                                          (asumsi side belum verifikasi, jadi kolom side
                                          tidak ditampilkan). */}
                            {lootByBattle[row.battleId] && lootByBattle[row.battleId].length > 0 && (
                              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 pl-4 text-[9px] font-mono text-amber-300/90">
                                {lootByBattle[row.battleId].map((item, idx) => (
                                  <span key={`${item.itemCode}:${idx}`} className="truncate" title={item.itemName || item.itemCode}>
                                    {item.qty > 0 ? `${fmtNumber(item.qty)}× ` : ''}{item.itemName || item.itemCode}
                                  </span>
                                ))}
                              </div>
                            )}
                          </Fragment>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="mt-2 text-[10px] text-slate-600">
                      {todayDamageTotal > 0
                        ? `Total ${fmtNumber(todayDamageTotal)}; rincian battle belum tersedia.`
                        : `Belum ada damage tercatat hari ini${damageToday ? ` (${damageToday.candidateCount ?? 0} kandidat battle)` : ''}.`}
                    </p>
                  )}
      
                </div>

              </div>
            </div>
          </div>
      );
      
};