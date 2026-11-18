import { useEffect, useState } from 'react';
import { fetchWarera } from '../api/apiClient';

const POLL_MS = 60_000;

// Jumlah battle aktif global dari battle.getBattles.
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
          if (b?._id && b.isActive !== false) ids.add(String(b._id));
        }
        cursor = res.data?.nextCursor || null;
        if (!cursor || items.length === 0) break;
      }

      if (!cancelled) setCount(ids.size);
    };

    load();
    const timer = setInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  return count;
}
