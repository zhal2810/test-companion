import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { Loader2, Search, UserRound } from 'lucide-react';
import { fetchWarera, getUserCombatProfile } from '../../../api/apiClient';
import { getImportCooldown, loadRecentUsers, rememberUser, setImportCooldown } from './storage';

interface SearchRow {
  userId: string;
  username: string;
  avatarUrl?: string;
  level?: number;
  prestigeLevel?: number;
}

interface Props {
  userId?: string;
  token?: string | null;
  username: string;
  onUsername: (value: string) => void;
  onImported: (profile: any, equipment: any, userId: string) => void;
  autoImportId?: string;
}

export default function ImportBar({ userId, token, username, onUsername, onImported, autoImportId }: Props) {
  const [rows, setRows] = useState<SearchRow[]>([]);
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState(loadRecentUsers());
  const [cooldownUntil, setCooldownUntil] = useState(getImportCooldown());
  const [seconds, setSeconds] = useState(0);
  const importLock = useRef<string | null>(null);
  const recentFixed = useRef(false);

  useEffect(() => {
    const tick = () => {
      const until = getImportCooldown();
      setCooldownUntil(until);
      setSeconds(until > Date.now() ? Math.ceil((until - Date.now()) / 1000) : 0);
    };
    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, []);

  // Perbaiki entri lama yang tersimpan sebagai userId, bukan username.
  useEffect(() => {
    if (recentFixed.current) return;
    recentFixed.current = true;
    const stale = loadRecentUsers().filter(
      (row) => row.username === row.userId || /^[a-f0-9]{24}$/i.test(row.username),
    );
    if (stale.length === 0) return;
    let alive = true;
    (async () => {
      for (const row of stale) {
        const res = await fetchWarera('user.getUserById', { userId: row.userId }, token ?? null);
        const name = res.data?.username;
        if (!alive) return;
        if (name && name !== row.username) setRecent(rememberUser(name, row.userId));
      }
    })();
    return () => { alive = false; };
  }, [token]);

  useEffect(() => {
    const q = username.trim();
    if (q.length < 2) {
      setRows([]);
      return;
    }
    let alive = true;
    const id = window.setTimeout(async () => {
      setSearching(true);
      try {
        const res = await axios.get<{ success: boolean; data: SearchRow[] }>('/api/tracker/user-search', {
          params: { q, limit: 8 },
        });
        if (alive) setRows(res.data?.success ? res.data.data ?? [] : []);
      } catch {
        if (alive) setRows([]);
      } finally {
        if (alive) setSearching(false);
      }
    }, 250);
    return () => { alive = false; window.clearTimeout(id); };
  }, [username]);

  async function importById(id: string) {
    if (!id || busy || seconds > 0) return;
    setBusy(true);
    setError(null);
    const res = await getUserCombatProfile(id, token ?? null);
    setBusy(false);
    if (!res.success || !res.data?.profile) {
      setError(res.error || 'Gagal mengimpor profil.');
      return;
    }
    setRecent(rememberUser(res.data.profile?.username || username || id, id));
    setRows([]);
    setOpen(false);
    onImported(res.data.profile, res.data.equipment, id);
    if (cooldownUntil <= Date.now()) setCooldownUntil(setImportCooldown(60));
  }

  useEffect(() => {
    const id = autoImportId ?? userId;
    if (id && importLock.current !== id) {
      importLock.current = id;
      void importById(id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoImportId, userId]);

  return (
    <div className="rounded-2xl border border-slate-800/60 bg-[#0C0D13] p-4">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative min-w-0 flex-1">
          <Search className="absolute top-2.5 left-3 size-4 text-slate-500" />
          <input
            value={username}
            onChange={(e) => { onUsername(e.target.value); setOpen(true); }}
            placeholder="Cari username WarEra…"
            className="w-full rounded-lg border border-slate-800 bg-[#08090C] py-2 pr-3 pl-9 text-sm text-slate-200 outline-none focus:border-emerald-500/60"
            onFocus={() => setOpen(true)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && rows[0]) void importById(rows[0].userId);
              if (e.key === 'Escape') setOpen(false);
            }}
          />
          {open && (rows.length > 0 || searching) && (
            <div className="absolute top-full left-0 z-30 mt-1 max-h-72 w-full overflow-y-auto rounded-lg border border-slate-700 bg-[#16181F] p-1 shadow-xl">
              {searching ? (
                <div className="px-2 py-3 text-center text-xs text-slate-500">Mencari…</div>
              ) : (
                rows.map((row) => (
                  <button
                    key={row.userId}
                    type="button"
                    onMouseDown={(e) => { e.preventDefault(); onUsername(row.username); void importById(row.userId); }}
                    className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-white/5"
                  >
                    <span className="flex size-7 items-center justify-center overflow-hidden rounded-full bg-slate-800">
                      {row.avatarUrl ? <img src={row.avatarUrl} alt="" className="size-full object-cover" /> : <UserRound className="size-4 text-slate-500" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-slate-200">{row.username}</span>
                      <span className="block text-[10px] text-slate-500">Lv {row.level ?? '–'} · Prestige {row.prestigeLevel ?? 0}</span>
                    </span>
                  </button>
                ))
              )}
            </div>
          )}
        </div>
        <button
          type="button"
          disabled={busy || seconds > 0 || username.trim().length < 2}
          onClick={() => rows[0] && importById(rows[0].userId)}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <UserRound className="size-4" />}
          {busy ? 'Importing…' : seconds > 0 ? `Import in ${seconds}s` : 'Import Profile'}
        </button>
      </div>

      {recent.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Recent</span>
          {recent.map((row) => (
            <button
              key={row.userId}
              type="button"
              onClick={() => { onUsername(row.username); void importById(row.userId); }}
              className="rounded-md border border-slate-700 px-2 py-0.5 text-xs text-slate-300 hover:border-rose-400/50"
            >
              {row.username}
            </button>
          ))}
        </div>
      )}
      {error && <p className="mt-2 text-xs text-rose-400">{error}</p>}
    </div>
  );
}
