import { useEffect, useState } from 'react';
import { fetchWarera } from '../api/apiClient';
import { isWarBattle } from '../utils/battleStatus';

const POLL_MS = 30_000;

// Jumlah perang aktif (tanpa tournament) dari battle.getBattles.
// Response API tidak punya field total/count → hitung dari items.
export function useActiveBattlesCount(): number | null {
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      const ids = new Set<string>();
      let cursor: string | null = null;

      // API tidak menyediakan field total → hitung semua halaman (max 10).
      for (let page = 0; page < 10; page++) {
        const input: Record<string, any> = { isActive: true, limit: 100 };
        if (cursor) input.cursor = cursor;
        const res = await fetchWarera('battle.getBattles', input);
        if (cancelled || !res.success) return;
        const items = Array.isArray(res.data?.items) ? res.data.items : [];
        for (const b of items) {
          if (b?._id && isWarBattle(b)) ids.add(String(b._id));
        }
        cursor = res.data?.nextCursor || null;
        if (!cursor || items.length === 0) break;
      }

      if (!cancelled) setCount(ids.size);
    };

    load();
    const timer = setInterval(load, POLL_MS);
    // Timer di tab background sering di-throttle browser → refresh saat tab aktif lagi.
    const onFocus = () => { load(); };
    const onVisibility = () => { if (document.visibilityState === 'visible') load(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  return count;
}
