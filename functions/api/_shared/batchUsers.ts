// functions/api/_shared/batchUsers.ts
// Resolve banyak user dari tabel user_profiles (PostgREST). User yang belum
// ada TIDAK di-fetch langsung di jalur request — mereka di-enqueue ke
// ingest_watchlist dan diisi worker era-ingest-ondemand (upstream VPS), jadi
// tampilan pertama bisa fallback ID dan tampilan berikutnya sudah benar.
// Creds boleh tidak dioper pemanggil; fungsi mengambilnya dari env sendiri.

import { SbCreds, sbSelect } from './supabase.js';

export interface BatchUser {
  username: string;
  avatarUrl: string;
  country: string;
}

export async function batchGetUsers(
  userIds: string[],
  timeoutMs = 10000,
  creds?: SbCreds | null,
): Promise<Map<string, BatchUser>> {
  const out = new Map<string, BatchUser>();
  const uniq = [...new Set((userIds || []).filter(Boolean))];

  // Pemanggil lama (endpoint user-profiles, market-activity inline server.ts)
  // tidak mengoper creds — dulu lookup profilnya terlewati total sehingga UI
  // (Antrian Order, Aktivitas Pasar) jatuh ke fallback potongan ID. Ambil
  // creds dari env bila tidak dioper.
  const effectiveCreds = creds ?? getPostgrest();

  if (effectiveCreds && uniq.length > 0) {
    for (let i = 0; i < uniq.length; i += 200) {
      const chunk = uniq.slice(i, i + 200);
      try {
        const rows: any[] = await sbSelect(
          effectiveCreds,
          'user_profiles',
          `user_id=in.(${chunk.join(',')})&select=user_id,username,avatar_url,country_id`,
        );
        for (const row of rows || []) {
          const id = String(row?.user_id || '');
          if (!id) continue;
          out.set(id, {
            username: String(row.username || id.slice(0, 8)),
            avatarUrl: String(row.avatar_url || ''),
            country: String(row.country_id || ''),
          });
        }
      } catch {
        // lanjut ke API
      }
    }
  }

  const missing = uniq.filter((id) => !out.has(id));
  // Missing users go through upstream cache (egress only from VPS ingest worker).
  // Watchlist ensures they get refreshed by era-ingest-ondemand (which now
  // also fills user_profiles). Merge-upsert with status='pending' so rows
  // already marked done before that typed fill existed get reprocessed from
  // the warm cache instead of being ignored forever.
  if (missing.length > 0 && typeof process !== 'undefined') {
    const { sbUpsert } = await import('./supabase');
    const sb = getPostgrest();
    if (sb) {
      try {
        await sbUpsert(
          sb,
          'ingest_watchlist',
          missing.map((id) => ({ entity_type: 'user', entity_id: id, status: 'pending' })),
          'entity_type,entity_id',
        );
      } catch {
        // ignore
      }
    }
  }
  return out;

function getPostgrest(): SbCreds | null {
  // Fallback chain sama seperti server.ts (CORE/BIGDATA env names).
  const e: Record<string, any> = (typeof process !== 'undefined' ? (process as any).env ?? {} : {}) as any;
  const url = e.SUPABASE_URL || e.SUPABASE_CORE_URL || e.SUPABASE_BIGDATA_URL || '';
  const key = e.SUPABASE_SERVICE_KEY || e.SUPABASE_CORE_SERVICE_KEY || e.SUPABASE_BIGDATA_SERVICE_KEY || '';
  if (!url || !key) return null;
  return { url: String(url).replace(/\/$/, ''), key: String(key) };
}
}
