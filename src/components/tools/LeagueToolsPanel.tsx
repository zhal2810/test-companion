import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  BarChart3,
  Check,
  Loader2,
  Minus,
  RefreshCw,
  RotateCcw,
  Search,
  Star,
  Trophy,
  Users,
} from 'lucide-react';
import { fetchWarera, fetchWareraBatch } from '../../api/apiClient';
import CurrencyIcon from '../CurrencyIcon';

// Panel Liga Mingguan.
// - league.getUserLeague({ userId })
// - muLeague.getMuLeague({ muId })
// - muLeague.getDivisionCounts({})
// Semua prosedur public — lewat proxy /api/players/[procedure].ts.

type Tab = 'player' | 'mu' | 'division';
type EntityKind = 'user' | 'mu';

interface PickerOption {
  id: string;
  label: string;
  sub?: string;
  avatarUrl?: string;
}

interface EntityPickerProps {
  kind: EntityKind;
  title: string;
  placeholder: string;
  selectedId: string;
  selectedLabel: string;
  selectedAvatarUrl?: string;
  onPick: (id: string, label: string, avatarUrl?: string) => void;
  onReset: () => void;
}

const USER_NAME_CACHE = new Map<string, string>();
const USER_AVATAR_CACHE = new Map<string, string>();
const MU_NAME_CACHE = new Map<string, string>();
const MU_AVATAR_CACHE = new Map<string, string>();

// 16 divisi MU, urutan rendah → tinggi ( Bronze III → Master ).
// API memakai index 0..15: `division` di getMuLeague == index di `mus` getDivisionCounts.
const DIVISION_NAMES = [
  'Bronze III',
  'Bronze II',
  'Bronze I',
  'Silver III',
  'Silver II',
  'Silver I',
  'Gold III',
  'Gold II',
  'Gold I',
  'Platinum III',
  'Platinum II',
  'Platinum I',
  'Diamond III',
  'Diamond II',
  'Diamond I',
  'Master',
] as const;

// Multiplier hadiah per divisi, diverifikasi dari `me.multiplier` tiap tier.
const DIVISION_MULTIPLIERS = [
  1, 1.17, 1.36, 1.58, 1.85, 2.15, 2.51, 2.93,
  3.41, 3.98, 4.64, 5.41, 6.31, 7.36, 8.58, 10,
] as const;

function fmtNum(value: unknown): string {
  const n = Number(value);
  return Number.isFinite(n) ? n.toLocaleString('en-US') : '0';
}

function fmtPct(value: unknown): string {
  const n = Number(value);
  return Number.isFinite(n) ? `${(n * 100).toFixed(1)}%` : '—';
}

function shortId(value: unknown): string {
  const s = String(value || '');
  return s ? s.slice(0, 8) : '—';
}

function divisionName(value: unknown): string {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n >= DIVISION_NAMES.length) {
    return Number.isFinite(n) && n >= 0 ? `Divisi ${n}` : '—';
  }
  return DIVISION_NAMES[n];
}

function divisionMultiplier(value: unknown): string | null {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n >= DIVISION_MULTIPLIERS.length) return null;
  return String(DIVISION_MULTIPLIERS[n]);
}

function divisionTone(value: unknown): string {
  const name = divisionName(value);
  if (name.startsWith('Master')) return 'text-amber-200 border-amber-400/40 bg-amber-500/10';
  if (name.startsWith('Diamond')) return 'text-cyan-300 border-cyan-400/30 bg-cyan-500/10';
  if (name.startsWith('Platinum')) return 'text-slate-200 border-slate-400/30 bg-slate-400/10';
  if (name.startsWith('Gold')) return 'text-yellow-300 border-yellow-500/30 bg-yellow-500/10';
  if (name.startsWith('Silver')) return 'text-slate-300 border-slate-500/30 bg-slate-500/10';
  if (name.startsWith('Bronze')) return 'text-orange-300 border-orange-500/30 bg-orange-500/10';
  return 'text-slate-400 border-slate-700/50 bg-slate-800/40';
}

function Avatar({ src, name, className = 'w-6 h-6' }: { src?: string; name?: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (src && !failed) {
    return (
      <img
        src={src}
        alt={name || 'avatar'}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        className={`${className} rounded-full shrink-0 bg-slate-800 object-cover border border-slate-700/60`}
      />
    );
  }
  return (
    <div className={`${className} rounded-full shrink-0 bg-slate-800 border border-slate-700/60 flex items-center justify-center text-[9px] font-bold text-slate-500`}>
      {(name || '?').charAt(0).toUpperCase()}
    </div>
  );
}

function WeekBadge({ data }: { data: any | null }) {
  if (!data?.yearWeek) return null;
  return (
    <span className="inline-flex items-center gap-1.5 bg-emerald-950/40 border border-emerald-500/25 text-emerald-300 rounded-md px-2 py-1 text-[10px] font-mono font-semibold">
      {data.yearWeek}
      {data.weekEndsAt ? <span className="text-emerald-500/70">· s/d {String(data.weekEndsAt).slice(0, 10)}</span> : null}
    </span>
  );
}

function StatCard({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className="bg-[#0C0D13] border border-slate-800/50 rounded-lg px-3 py-2 min-w-0">
      <div className="text-[9px] uppercase tracking-wider text-slate-500 font-bold truncate">{label}</div>
      <div className="text-sm text-slate-100 font-bold font-mono truncate mt-0.5">{value}</div>
      {hint ? <div className="text-[9px] text-slate-600 truncate mt-0.5">{hint}</div> : null}
    </div>
  );
}

function moveGroup(move: unknown): 'up' | 'down' | 'stay' {
  const m = String(move || 'stay');
  return m === 'up' ? 'up' : m === 'down' ? 'down' : 'stay';
}

function MoveArrow({ move }: { move: unknown }) {
  const group = moveGroup(move);
  const Icon = group === 'up' ? ArrowUp : group === 'down' ? ArrowDown : Minus;
  const color = group === 'up'
    ? 'text-emerald-400'
    : group === 'down'
      ? 'text-rose-400'
      : 'text-slate-500';
  return <Icon className={`w-3 h-3 shrink-0 ${color}`} strokeWidth={2.5} />;
}

function MoveBadge({ move }: { move: unknown }) {
  const m = String(move || 'stay');
  const cls =
    m === 'up'
      ? 'text-emerald-400 border-emerald-500/25 bg-emerald-500/10'
      : m === 'down'
        ? 'text-rose-400 border-rose-500/25 bg-rose-500/10'
        : 'text-slate-400 border-slate-700/50 bg-slate-800/40';
  const Icon = m === 'up' ? ArrowUp : m === 'down' ? ArrowDown : Minus;
  const label = m === 'up' ? 'Promosi' : m === 'down' ? 'Demosi' : 'Tetap';
  return (
    <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase border ${cls}`}>
      <Icon className="w-2.5 h-2.5" />
      {label}
    </span>
  );
}

function PotCell({ pot }: { pot: any }) {
  if (!pot) return <span className="text-slate-600">—</span>;
  const case1 = Number(pot.case1) || 0;
  const case2 = Number(pot.case2) || 0;
  return (
    <div className="flex flex-col leading-tight gap-0.5">
      <span className="inline-flex items-center gap-1 text-amber-300 font-semibold" title="Uang hadiah">
        <CurrencyIcon className="w-3 h-3 inline-block shrink-0" />
        {fmtNum(pot.money)}
      </span>
      {(case1 > 0 || case2 > 0 || pot.hasBadge) && (
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[9px] text-slate-400">
          {case1 > 0 && (
            <span className="inline-flex items-center gap-1" title="Case biasa">
              <img src="/assets/items/case1.png" alt="C1" className="w-3.5 h-3.5 object-contain" draggable={false} />
              <span className="font-mono text-slate-300">{fmtNum(case1)}</span>
            </span>
          )}
          {case2 > 0 && (
            <span className="inline-flex items-center gap-1" title="Case merah">
              <img src="/assets/items/case2.png" alt="C2" className="w-3.5 h-3.5 object-contain" draggable={false} />
              <span className="font-mono text-slate-300">{fmtNum(case2)}</span>
            </span>
          )}
          {pot.hasBadge && (
            <span className="inline-flex items-center" title="Badge pemenang liga">
              <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-300" />
            </span>
          )}
        </span>
      )}
    </div>
  );
}

function EntityPicker({
  kind,
  title,
  placeholder,
  selectedId,
  selectedLabel,
  selectedAvatarUrl,
  onPick,
  onReset,
}: EntityPickerProps) {
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<PickerOption[]>([]);
  const [loading, setLoading] = useState(false);
  const seqRef = useRef(0);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setOptions([]);
      setLoading(false);
      return;
    }
    const seq = ++seqRef.current;
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetchWarera('search.searchAnything', { searchText: q });
        if (seq !== seqRef.current) return;
        const rawIds = kind === 'user' ? res.data?.userIds : res.data?.muIds;
        const ids: string[] = Array.isArray(rawIds) ? rawIds.map(String).slice(0, 6) : [];
        if (ids.length === 0) {
          setOptions([]);
          return;
        }
        const procedure = kind === 'user' ? 'user.getUserById' : 'mu.getById';
        const batch = await fetchWareraBatch(
          ids.map((id) => ({
            procedure,
            input: kind === 'user' ? { userId: id } : { muId: id },
          })),
        );
        if (seq !== seqRef.current) return;
        const next: PickerOption[] = batch.results.map((data, i) => {
          const d = data || {};
          if (kind === 'user') {
            return {
              id: ids[i],
              label: String(d.username || d.name || shortId(ids[i])),
              sub: `Lv ${Number(d.leveling?.level ?? d.level ?? 0)}`,
              avatarUrl: String(d.avatarUrl || d.avatar || ''),
            };
          }
          return {
            id: ids[i],
            label: String(d.name || shortId(ids[i])),
            sub: Array.isArray(d.members) ? `${d.members.length} anggota` : '',
            avatarUrl: String(d.avatarUrl || d.animatedAvatarUrl || d.avatar || ''),
          };
        });
        setOptions(next.filter((o) => Boolean(o.id && o.label)));
      } catch {
        if (seq === seqRef.current) setOptions([]);
      } finally {
        if (seq === seqRef.current) setLoading(false);
      }
    }, 350);
    return () => {
      window.clearTimeout(timer);
      seqRef.current += 1;
    };
  }, [query, kind]);

  const pick = (option: PickerOption) => {
    seqRef.current += 1;
    onPick(option.id, option.label, option.avatarUrl);
    setQuery('');
    setOptions([]);
  };

  return (
    <div className="bg-[#12141C] border border-slate-800/50 rounded-xl p-3.5 space-y-2 relative z-10">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          {kind === 'user' ? (
            <Users className="w-4 h-4 text-slate-500" />
          ) : (
            <BarChart3 className="w-4 h-4 text-slate-500" />
          )}
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{title}</span>
          {selectedId && (
            <div className="flex items-center gap-1.5 min-w-0">
              <Avatar src={selectedAvatarUrl} name={selectedLabel} className="w-4 h-4" />
              <span className="text-[10px] font-semibold text-emerald-300 truncate max-w-[180px]">
                {selectedLabel || shortId(selectedId)}
              </span>
            </div>
          )}
        </div>
        {selectedId && (
          <button
            onClick={onReset}
            className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-400 hover:text-emerald-400 transition cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            Reset ke akun login
          </button>
        )}
      </div>
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-600" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={placeholder}
          className="w-full bg-[#08090C] text-slate-200 border border-slate-800/50 hover:border-slate-700 focus:border-emerald-500/50 rounded-lg py-2 pl-9 pr-9 text-xs font-semibold outline-none placeholder:text-slate-600"
        />
        {loading && <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-500 animate-spin" />}
      </div>
      {options.length > 0 && (
        <div className="bg-[#08090C] border border-slate-800/50 rounded-lg overflow-hidden max-h-[200px] overflow-y-auto">
          {options.map((option) => (
            <button
              key={option.id}
              onClick={() => pick(option)}
              className="w-full flex items-center justify-between gap-2 text-left px-3 py-2 hover:bg-slate-800/50 border-b border-slate-800/30 last:border-b-0 transition cursor-pointer"
            >
              <span className="flex items-center gap-2 min-w-0">
                <Avatar src={option.avatarUrl} name={option.label} className="w-5 h-5" />
                <span className="text-xs font-semibold text-slate-200 truncate">{option.label}</span>
              </span>
              {option.sub ? <span className="text-[9px] text-slate-500 shrink-0">{option.sub}</span> : null}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function ErrorBox({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div className="flex items-center gap-2 border border-rose-500/30 bg-rose-500/10 text-rose-300 rounded-xl px-3.5 py-2.5 text-xs">
      <AlertCircle className="w-4 h-4 shrink-0" />
      {message}
    </div>
  );
}

function LoadingRow() {
  return (
    <div className="flex items-center justify-center gap-2 py-8 text-slate-500 text-xs">
      <Loader2 className="w-4 h-4 animate-spin" />
      Memuat data liga...
    </div>
  );
}

export default function LeagueToolsPanel({ config }: { config: any }) {
  const defaultUserId = String(config?.userId || '');
  const defaultUsername = String(config?.username || '');
  const defaultAvatarUrl = String(config?.avatarUrl || config?.user?.avatarUrl || '');

  const [tab, setTab] = useState<Tab>('player');

  const [userId, setUserId] = useState(defaultUserId);
  const [userLabel, setUserLabel] = useState(defaultUsername);
  const [userAvatarUrl, setUserAvatarUrl] = useState(defaultAvatarUrl);
  const [muId, setMuId] = useState('');
  const [muLabel, setMuLabel] = useState('');
  const [muAvatarUrl, setMuAvatarUrl] = useState('');

  const [playerData, setPlayerData] = useState<any | null>(null);
  const [muData, setMuData] = useState<any | null>(null);
  const [divisionData, setDivisionData] = useState<any | null>(null);
  const [playerLoading, setPlayerLoading] = useState(false);
  const [muLoading, setMuLoading] = useState(false);
  const [divisionLoading, setDivisionLoading] = useState(false);
  const [playerError, setPlayerError] = useState<string | null>(null);
  const [muError, setMuError] = useState<string | null>(null);
  const [divisionError, setDivisionError] = useState<string | null>(null);

  const [userNames, setUserNames] = useState<Record<string, string>>(() =>
    Object.fromEntries(USER_NAME_CACHE),
  );
  const [userAvatars, setUserAvatars] = useState<Record<string, string>>(() =>
    Object.fromEntries(USER_AVATAR_CACHE),
  );
  const [muNames, setMuNames] = useState<Record<string, string>>(() => Object.fromEntries(MU_NAME_CACHE));
  const [muAvatars, setMuAvatars] = useState<Record<string, string>>(() => Object.fromEntries(MU_AVATAR_CACHE));

  const pendingRef = useRef<{ user: Map<string, Promise<void>>; mu: Map<string, Promise<void>> }>({
    user: new Map(),
    mu: new Map(),
  });
  const defaultMuSeqRef = useRef(0);
  const playerSeqRef = useRef(0);
  const muSeqRef = useRef(0);
  const divisionSeqRef = useRef(0);

  const loadUserNames = useCallback(async (ids: string[]) => {
    const missing = Array.from(new Set(ids.filter(Boolean))).filter((id) => !USER_NAME_CACHE.has(id));
    if (missing.length === 0) return;
    for (let i = 0; i < missing.length; i += 50) {
      const chunk = missing.slice(i, i + 50);
      const fresh = chunk.filter((id) => !pendingRef.current.user.has(id));
      const waiting = chunk
        .map((id) => pendingRef.current.user.get(id))
        .filter((p): p is Promise<void> => !!p);
      await Promise.all(waiting);
      if (fresh.length === 0) continue;
      const pending = (async () => {
        const batch = await fetchWareraBatch(
          fresh.map((id) => ({ procedure: 'user.getUserById', input: { userId: id } })),
        );
        const names: Record<string, string> = {};
        const avatars: Record<string, string> = {};
        batch.results.forEach((data, k) => {
          const id = fresh[k];
          const name = String(data?.username || data?.name || '');
          const avatar = String(data?.avatarUrl || data?.avatar || '');
          if (name) {
            USER_NAME_CACHE.set(id, name);
            names[id] = name;
          }
          if (avatar) {
            USER_AVATAR_CACHE.set(id, avatar);
            avatars[id] = avatar;
          }
        });
        if (Object.keys(names).length) setUserNames((prev) => ({ ...prev, ...names }));
        if (Object.keys(avatars).length) setUserAvatars((prev) => ({ ...prev, ...avatars }));
      })().finally(() => {
        fresh.forEach((id) => pendingRef.current.user.delete(id));
      });
      fresh.forEach((id) => pendingRef.current.user.set(id, pending));
      await pending;
    }
  }, []);

  const loadMuNames = useCallback(async (ids: string[]) => {
    const missing = Array.from(new Set(ids.filter(Boolean))).filter((id) => !MU_NAME_CACHE.has(id));
    if (missing.length === 0) return;
    for (let i = 0; i < missing.length; i += 50) {
      const chunk = missing.slice(i, i + 50);
      const fresh = chunk.filter((id) => !pendingRef.current.mu.has(id));
      const waiting = chunk
        .map((id) => pendingRef.current.mu.get(id))
        .filter((p): p is Promise<void> => !!p);
      await Promise.all(waiting);
      if (fresh.length === 0) continue;
      const pending = (async () => {
        const batch = await fetchWareraBatch(
          fresh.map((id) => ({ procedure: 'mu.getById', input: { muId: id } })),
        );
        const names: Record<string, string> = {};
        const avatars: Record<string, string> = {};
        batch.results.forEach((data, k) => {
          const id = fresh[k];
          const name = String(data?.name || '');
          const avatar = String(data?.avatarUrl || data?.animatedAvatarUrl || data?.avatar || '');
          if (name) {
            MU_NAME_CACHE.set(id, name);
            names[id] = name;
          }
          if (avatar) {
            MU_AVATAR_CACHE.set(id, avatar);
            avatars[id] = avatar;
          }
        });
        if (Object.keys(names).length) setMuNames((prev) => ({ ...prev, ...names }));
        if (Object.keys(avatars).length) setMuAvatars((prev) => ({ ...prev, ...avatars }));
      })().finally(() => {
        fresh.forEach((id) => pendingRef.current.mu.delete(id));
      });
      fresh.forEach((id) => pendingRef.current.mu.set(id, pending));
      await pending;
    }
  }, []);

  const resolveDefaultMu = useCallback(async (id: string) => {
    const seq = ++defaultMuSeqRef.current;
    if (!id) {
      setMuId('');
      setMuLabel('');
      setMuAvatarUrl('');
      return;
    }
    const res = await fetchWarera('user.getUserById', { userId: id });
    if (seq !== defaultMuSeqRef.current) return;
    const profileName = String(res.data?.username || res.data?.name || '');
    const profileAvatar = String(res.data?.avatarUrl || res.data?.avatar || '');
    if (profileName) {
      USER_NAME_CACHE.set(id, profileName);
      setUserNames((prev) => (prev[id] === profileName ? prev : { ...prev, [id]: profileName }));
    }
    if (profileAvatar) {
      USER_AVATAR_CACHE.set(id, profileAvatar);
      setUserAvatars((prev) => (prev[id] === profileAvatar ? prev : { ...prev, [id]: profileAvatar }));
    }
    setUserAvatarUrl(profileAvatar || defaultAvatarUrl);
    const nextMuId = String(res.data?.mu || '');
    setMuId(nextMuId);
    setMuLabel('');
    setMuAvatarUrl('');
    if (nextMuId) {
      const detail = await fetchWarera('mu.getById', { muId: nextMuId });
      if (seq !== defaultMuSeqRef.current) return;
      const name = String(detail.data?.name || '');
      const avatar = String(detail.data?.avatarUrl || detail.data?.animatedAvatarUrl || detail.data?.avatar || '');
      if (name) {
        MU_NAME_CACHE.set(nextMuId, name);
        setMuNames((prev) => (prev[nextMuId] === name ? prev : { ...prev, [nextMuId]: name }));
        setMuLabel(name);
      }
      if (avatar) {
        MU_AVATAR_CACHE.set(nextMuId, avatar);
        setMuAvatars((prev) => (prev[nextMuId] === avatar ? prev : { ...prev, [nextMuId]: avatar }));
        setMuAvatarUrl(avatar);
      }
    }
  }, [defaultAvatarUrl]);

  const loadPlayer = useCallback(async (id: string) => {
    const seq = ++playerSeqRef.current;
    setPlayerError(null);
    if (!id) {
      setPlayerData(null);
      setPlayerLoading(false);
      return;
    }
    setPlayerLoading(true);
    const res = await fetchWarera('league.getUserLeague', { userId: id });
    if (seq !== playerSeqRef.current) return;
    setPlayerLoading(false);
    if (res.success && res.data) {
      setPlayerData(res.data);
    } else {
      setPlayerData(null);
      setPlayerError(res.error || 'Gagal memuat liga player.');
    }
  }, []);

  const loadMu = useCallback(async (id: string) => {
    const seq = ++muSeqRef.current;
    setMuError(null);
    if (!id) {
      setMuData(null);
      setMuLoading(false);
      return;
    }
    setMuLoading(true);
    const res = await fetchWarera('muLeague.getMuLeague', { muId: id });
    if (seq !== muSeqRef.current) return;
    setMuLoading(false);
    if (res.success && res.data) {
      setMuData(res.data);
    } else {
      setMuData(null);
      setMuError(res.error || 'Gagal memuat liga MU.');
    }
  }, []);

  const loadDivision = useCallback(async () => {
    const seq = ++divisionSeqRef.current;
    setDivisionLoading(true);
    setDivisionError(null);
    const res = await fetchWarera('muLeague.getDivisionCounts', {});
    if (seq !== divisionSeqRef.current) return;
    setDivisionLoading(false);
    if (res.success && res.data) {
      setDivisionData(res.data);
    } else {
      setDivisionData(null);
      setDivisionError(res.error || 'Gagal memuat jumlah MU per divisi.');
    }
  }, []);

  useEffect(() => {
    setUserId(defaultUserId);
    setUserLabel(defaultUsername);
    setUserAvatarUrl(defaultAvatarUrl);
    void resolveDefaultMu(defaultUserId);
  }, [defaultUserId, defaultUsername, defaultAvatarUrl, resolveDefaultMu]);

  useEffect(() => {
    if (tab === 'player') void loadPlayer(userId);
  }, [tab, userId, loadPlayer]);

  useEffect(() => {
    if (tab === 'mu') void loadMu(muId);
  }, [tab, muId, loadMu]);

  useEffect(() => {
    if (tab === 'division') void loadDivision();
  }, [tab, loadDivision]);

  useEffect(() => {
    if (!playerData?.rows) return;
    void loadUserNames(playerData.rows.map((row: any) => String(row?.user || '')));
  }, [playerData, loadUserNames]);

  useEffect(() => {
    if (!muData) return;
    const rows = Array.isArray(muData.rows) ? muData.rows : [];
    const shares = Array.isArray(muData.shares) ? muData.shares : [];
    void loadMuNames(rows.map((row: any) => String(row?.mu || '')));
    void loadUserNames(shares.map((share: any) => String(share?.user || '')));
  }, [muData, loadMuNames, loadUserNames]);

  const userName = (id: unknown) => {
    const key = String(id || '');
    return userNames[key] || shortId(key);
  };
  const userAvatar = (id: unknown) => userAvatars[String(id || '')] || '';
  const muName = (id: unknown) => {
    const key = String(id || '');
    return muNames[key] || shortId(key);
  };
  const muAvatar = (id: unknown) => muAvatars[String(id || '')] || '';

  const resetPlayer = () => {
    setUserId(defaultUserId);
    setUserLabel(defaultUsername);
    setUserAvatarUrl(defaultAvatarUrl);
    void resolveDefaultMu(defaultUserId);
  };

  const resetMu = () => {
    void resolveDefaultMu(defaultUserId);
  };

  const myDivision = Number(muData?.me?.division);
  const divisionCounts: number[] = Array.isArray(divisionData?.mus)
    ? divisionData.mus.map((v: unknown) => Number(v) || 0)
    : [];
  const divisionMax = divisionCounts.length > 0 ? Math.max(...divisionCounts, 1) : 1;

  const tabs: Array<{ key: Tab; label: string; icon: React.ReactNode }> = [
    { key: 'player', label: 'Liga Pemain', icon: <Users className="w-3.5 h-3.5" /> },
    { key: 'mu', label: 'Liga MU', icon: <Trophy className="w-3.5 h-3.5" /> },
    { key: 'division', label: 'Divisi MU', icon: <BarChart3 className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="space-y-4">
      {/* HEADER */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <Trophy className="w-4 h-4 text-emerald-400" />
          <h3 className="text-sm font-bold text-white uppercase tracking-wider">Liga Mingguan</h3>
          
        </div>
        <WeekBadge data={tab === 'player' ? playerData : tab === 'mu' ? muData : divisionData} />
      </div>

      {/* TAB */}
      <div className="flex items-center gap-1 bg-slate-900/70 border border-slate-800/50 rounded-lg p-1 w-fit max-w-full overflow-x-auto scrollbar-none">
        {tabs.map((item) => (
          <button
            key={item.key}
            onClick={() => setTab(item.key)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11px] font-semibold whitespace-nowrap transition cursor-pointer ${
              tab === item.key
                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50 border border-transparent'
            }`}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
      </div>

      {/* LIGA PEMAIN */}
      {tab === 'player' && (
        <div className="space-y-3">
          <EntityPicker
            kind="user"
            title="Player"
            placeholder="Cari username player..."
            selectedId={userId}
            selectedLabel={userLabel}
            selectedAvatarUrl={userAvatarUrl}
            onPick={(id, label, avatar) => {
              setUserId(id);
              setUserLabel(label);
              setUserAvatarUrl(avatar || '');
              if (avatar) {
                USER_AVATAR_CACHE.set(id, avatar);
                setUserAvatars((prev) => (prev[id] === avatar ? prev : { ...prev, [id]: avatar }));
              }
              if (label) {
                USER_NAME_CACHE.set(id, label);
                setUserNames((prev) => (prev[id] === label ? prev : { ...prev, [id]: label }));
              }
            }}
            onReset={resetPlayer}
          />
          <ErrorBox message={playerError} />
          {!userId && !playerLoading && (
            <div className="bg-[#12141C] border border-slate-800/50 rounded-xl px-4 py-6 text-center text-xs text-slate-500">
              Belum ada akun login. Pilih akun lewat menu Settings atau cari player di atas.
            </div>
          )}
          {playerLoading && <LoadingRow />}

          {!playerLoading && playerData && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                <StatCard label="Peringkat" value={`#${fmtNum(playerData.me?.rank)}`} />
                <StatCard label="Poin Kamu" value={fmtNum(playerData.me?.points)} />
                <StatCard
                  label="Liga"
                  value={String(playerData.league?.kind || '—').toUpperCase()}
                  hint={`Group ${fmtNum(playerData.league?.groupIndex)}`}
                />
                <StatCard label="Anggota" value={fmtNum(playerData.league?.membersCount)} />
                <StatCard label="Rata-rating" value={fmtNum(playerData.league?.ratingAvg)} hint={`Lv ${fmtNum(playerData.league?.levelAvg)}`} />
                <StatCard label="Multiplier" value={fmtNum(playerData.league?.multiplier)} hint="x" />
              </div>

              <div className="bg-[#12141C] border border-slate-800/50 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs min-w-[560px]">
                    <thead>
                      <tr className="border-b border-slate-800/25 text-[9.5px] text-slate-500 uppercase tracking-wider">
                        <th className="px-3.5 py-2.5 font-bold">#</th>
                        <th className="px-3.5 py-2.5 font-bold">Player</th>
                        <th className="px-3.5 py-2.5 font-bold text-right">Damage</th>
                        <th className="px-3.5 py-2.5 font-bold">Status</th>
                        <th className="px-3.5 py-2.5 font-bold text-right">Hadiah</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(playerData.rows || []).map((row: any) => {
                        const reward = (playerData.placeRewards || [])[Number(row.rank) - 1];
                        const isMe = String(row.user) === String(userId);
                        return (
                          <tr
                            key={String(row.user)}
                            className={`border-b border-slate-800/25 transition-colors ${
                              isMe ? 'bg-emerald-500/10' : 'hover:bg-slate-800/20'
                            }`}
                          >
                            <td className="px-3.5 py-2.5 font-mono text-slate-400">{fmtNum(row.rank)}</td>
                            <td className="px-3.5 py-2.5">
                              <div className="flex items-center gap-2 min-w-0">
                                <Avatar src={userAvatar(row.user)} name={userName(row.user)} className="w-5 h-5" />
                                <span className={`font-semibold truncate ${isMe ? 'text-emerald-300' : 'text-slate-200'}`}>
                                  {userName(row.user)}
                                </span>
                                {isMe ? <span className="text-[9px] text-emerald-500 font-bold shrink-0">KAMU</span> : null}
                              </div>
                            </td>
                            <td className="px-3.5 py-2.5 text-right font-mono text-slate-300">{fmtNum(row.points)}</td>
                            <td className="px-3.5 py-2.5">
                              {row.isEligible ? (
                                <span className="inline-flex items-center gap-1 text-[9px] font-bold text-emerald-400">
                                  <Check className="w-3 h-3" /> eligible
                                </span>
                              ) : (
                                <span className="text-[9px] text-slate-600">—</span>
                              )}
                            </td>
                            <td className="px-3.5 py-2.5 text-right">
                              <PotCell pot={reward} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* LIGA MU */}
      {tab === 'mu' && (
        <div className="space-y-3">
          <EntityPicker
            kind="mu"
            title="Military Unit"
            placeholder="Cari nama MU..."
            selectedId={muId}
            selectedLabel={muLabel || (muId ? muName(muId) : '')}
            selectedAvatarUrl={muAvatarUrl || (muId ? muAvatar(muId) : '')}
            onPick={(id, label, avatar) => {
              setMuId(id);
              setMuLabel(label);
              setMuAvatarUrl(avatar || '');
              if (avatar) {
                MU_AVATAR_CACHE.set(id, avatar);
                setMuAvatars((prev) => (prev[id] === avatar ? prev : { ...prev, [id]: avatar }));
              }
              if (label) {
                MU_NAME_CACHE.set(id, label);
                setMuNames((prev) => (prev[id] === label ? prev : { ...prev, [id]: label }));
              }
            }}
            onReset={resetMu}
          />
          <ErrorBox message={muError} />
          {!muId && !muLoading && (
            <div className="bg-[#12141C] border border-slate-800/50 rounded-xl px-4 py-6 text-center text-xs text-slate-500">
              Akun login belum punya MU. Cari MU di atas untuk melihat liganya.
            </div>
          )}
          {muLoading && <LoadingRow />}

          {!muLoading && muData && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                <StatCard label="Peringkat" value={`#${fmtNum(muData.me?.rank)}`} />
                <StatCard label="Poin" value={fmtNum(muData.me?.points)} />
                <StatCard
                  label="Divisi"
                  value={
                    <span className={`inline-flex rounded px-1.5 py-0.5 text-[10px] font-bold border ${divisionTone(muData.me?.division)}`}>
                      {divisionName(muData.me?.division)}
                    </span>
                  }
                  hint={`Multiplier x${fmtNum(muData.me?.multiplier)}`}
                />
                <StatCard label="Status" value={<MoveBadge move={muData.me?.move} />} />
                <StatCard
                  label="Grup"
                  value={`${fmtNum(muData.league?.groupIndex)}/${fmtNum(muData.league?.groupsCount)}`}
                  hint={`${fmtNum(muData.league?.membersCount)} MU`}
                />
                <StatCard
                  label="Promosi / Degradasi"
                  value={`${fmtNum(muData.league?.promoteCount)} / ${fmtNum(muData.league?.demoteCount)}`}
                />
              </div>

              <div className="bg-[#12141C] border border-slate-800/50 rounded-xl overflow-hidden">
                <div className="px-3.5 py-2.5 border-b border-slate-800/25 flex items-center gap-2">
                  <Trophy className="w-3.5 h-3.5 text-amber-400" />
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-300">Klasemen MU</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs min-w-[640px]">
                    <thead>
                      <tr className="border-b border-slate-800/25 text-[9.5px] text-slate-500 uppercase tracking-wider">
                        <th className="px-3.5 py-2.5 font-bold">#</th>
                        <th className="px-3.5 py-2.5 font-bold">MU</th>
                        <th className="px-3.5 py-2.5 font-bold text-right">Damage</th>
                        <th className="px-3.5 py-2.5 font-bold text-right">Seats</th>
                        <th className="px-3.5 py-2.5 font-bold">Pot</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(muData.rows || []).map((row: any, index: number) => {
                        const isMe = String(row.mu) === String(muId);
                        const pot = row.pot || (muData.placePots || [])[Number(row.rank) - 1];
                        const rows = muData.rows || [];
                        const group = moveGroup(row.move);
                        const prevGroup = index > 0 ? moveGroup(rows[index - 1].move) : null;
                        const divider = prevGroup && prevGroup !== group
                          ? group === 'up'
                            ? 'border-t-2 border-t-emerald-500/40'
                            : group === 'down'
                              ? 'border-t-2 border-t-rose-500/40'
                              : 'border-t-2 border-t-slate-500/50'
                          : '';
                        return (
                          <tr
                            key={String(row.mu)}
                            className={`${divider} border-b border-slate-800/25 transition-colors ${
                              isMe ? 'bg-emerald-500/10' : 'hover:bg-slate-800/20'
                            }`}
                          >
                            <td className="px-3.5 py-2.5 font-mono text-slate-400">
                              <span className="inline-flex items-center gap-1" title={group === 'up' ? 'Promosi' : group === 'down' ? 'Demosi' : 'Tetap'}>
                                {fmtNum(row.rank)}
                                <MoveArrow move={row.move} />
                              </span>
                            </td>
                            <td className="px-3.5 py-2.5">
                              <div className="flex items-center gap-2 min-w-0">
                                <Avatar src={muAvatar(row.mu)} name={muName(row.mu)} className="w-5 h-5" />
                                <span className={`font-semibold truncate ${isMe ? 'text-emerald-300' : 'text-slate-200'}`}>
                                  {muName(row.mu)}
                                </span>
                                {!row.isEligible ? <span className="text-[9px] text-rose-400 shrink-0">non-eligible</span> : null}
                              </div>
                            </td>
                            <td className="px-3.5 py-2.5 text-right font-mono text-slate-300">{fmtNum(row.points)}</td>
                            <td className="px-3.5 py-2.5 text-right font-mono text-slate-400">{fmtNum(row.seats)}</td>
                            <td className="px-3.5 py-2.5"><PotCell pot={pot} /></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {(muData.shares || []).length > 0 && (
                <div className="bg-[#12141C] border border-slate-800/50 rounded-xl overflow-hidden">
                  <div className="px-3.5 py-2.5 border-b border-slate-800/25 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Users className="w-3.5 h-3.5 text-slate-500" />
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-300">Share Members</span>
                    </div>
                    <span className="text-[9px] text-slate-600">{muData.shares.length} entri</span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs min-w-[480px]">
                      <thead>
                        <tr className="border-b border-slate-800/25 text-[9.5px] text-slate-500 uppercase tracking-wider">
                          <th className="px-3.5 py-2.5 font-bold">#</th>
                          <th className="px-3.5 py-2.5 font-bold">User</th>
                          <th className="px-3.5 py-2.5 font-bold text-right">Damage</th>
                          <th className="px-3.5 py-2.5 font-bold text-right">Share</th>
                          <th className="px-3.5 py-2.5 font-bold text-right">Reward</th>
                        </tr>
                      </thead>
                      <tbody>
                        {muData.shares.map((share: any, i: number) => (
                          <tr key={String(share.user)} className="border-b border-slate-800/25 hover:bg-slate-800/20 transition-colors">
                            <td className="px-3.5 py-2 font-mono text-slate-600">{i + 1}</td>
                            <td className="px-3.5 py-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <Avatar src={userAvatar(share.user)} name={userName(share.user)} className="w-5 h-5" />
                                <span className="text-slate-200 font-medium truncate">{userName(share.user)}</span>
                                <span className={`text-[9px] shrink-0 ${share.isMember ? 'text-emerald-500' : 'text-slate-600'}`}>
                                  {share.isMember ? 'member' : 'non-member'}
                                </span>
                              </div>
                            </td>
                            <td className="px-3.5 py-2 text-right font-mono text-slate-400">{fmtNum(share.points)}</td>
                            <td className="px-3.5 py-2 text-right font-mono text-slate-500">{fmtPct(share.share)}</td>
                            <td className="px-3.5 py-2 text-right font-mono text-amber-300">
                              {share.reward?.money ? fmtNum(share.reward.money) : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* DIVISI MU */}
      {tab === 'division' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-slate-500" />
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Jumlah MU per Divisi</span>
              <span className="text-[9px] text-slate-600 hidden sm:inline">Master → Bronze III</span>
            </div>
            <button
              onClick={() => void loadDivision()}
              disabled={divisionLoading}
              className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-400 hover:text-emerald-400 transition cursor-pointer disabled:text-slate-600"
            >
              <RefreshCw className={`w-3 h-3 ${divisionLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
          <ErrorBox message={divisionError} />
          {divisionLoading && <LoadingRow />}

          {!divisionLoading && divisionData && (
            <div className="bg-[#12141C] border border-slate-800/50 rounded-xl p-3.5 space-y-2">
              <div className="flex items-center justify-between text-[10px] text-slate-500">
                <span>Total MU: <span className="text-slate-200 font-mono font-bold">{fmtNum(divisionCounts.reduce((a, b) => a + b, 0))}</span></span>
                <span>{divisionCounts.length} divisi</span>
              </div>
              {Number.isFinite(myDivision) && myDivision >= 0 && (
                <div className="text-[10px] font-semibold text-emerald-300">
                  MU kamu: <span className="text-emerald-200">{divisionName(myDivision)}</span>
                  <span className="ml-2 text-emerald-400/80 font-mono">x{divisionMultiplier(myDivision)}</span>
                </div>
              )}
              <div className="flex items-center gap-2 pt-1 text-[9px] uppercase tracking-wider text-slate-600 font-bold">
                <span className="w-24 shrink-0">Divisi</span>
                <span className="w-12 shrink-0 text-right">Multiplier</span>
                <span className="flex-1">Jumlah MU</span>
                <span className="w-10 text-right">MU</span>
              </div>
              <div className="space-y-1.5">
                {[...divisionCounts.keys()].reverse().map((division) => {
                  const count = divisionCounts[division] || 0;
                  const isMine = division === myDivision;
                  const name = divisionName(division);
                  return (
                    <div key={division} className="flex items-center gap-2">
                      <span
                        title={`Division ${division}`}
                        className={`w-24 shrink-0 text-[10px] font-semibold ${isMine ? 'text-emerald-300' : divisionTone(division).split(' ')[0]}`}
                      >
                        {name}
                      </span>
                      <span className={`w-12 shrink-0 text-right text-[10px] font-mono ${isMine ? 'text-emerald-300' : 'text-amber-300/80'}`}>
                        x{divisionMultiplier(division) ?? '—'}
                      </span>
                      <div className="flex-1 h-4 bg-slate-900 rounded overflow-hidden">
                        <div
                          className={`h-full rounded ${isMine ? 'bg-emerald-500/60' : 'bg-slate-600/60'}`}
                          style={{ width: `${(count / divisionMax) * 100}%` }}
                        />
                      </div>
                      <span className={`w-10 text-right text-[10px] font-mono ${isMine ? 'text-emerald-300' : 'text-slate-300'}`}>
                        {fmtNum(count)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
