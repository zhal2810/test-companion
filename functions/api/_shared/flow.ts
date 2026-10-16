// functions/api/_shared/flow.ts
// Agregat arus kas mingguan negara (weekly_country_flow) — dipakai semua
// ingest spend/income (mercenary, bounty, wage, transfer, ...).
import { sbSelect, sbUpsert, type SbCreds } from './supabase';

export function mondayOf(input: string | Date): string {
  const d = new Date(input);
  const diff = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diff))
    .toISOString()
    .slice(0, 10);
}

export interface FlowDelta {
  country_id: string;
  week_start: string;
  kind: string;
  total: number;
  tx_count: number;
}

// Tambah inkremental (baca existing -> jumlahkan -> upsert). Idempoten bila
// dipanggil dengan baris yang benar-benar baru (ignore-duplicates di hulu).
export async function addWeeklyFlow(creds: SbCreds, deltas: FlowDelta[]): Promise<void> {
  if (deltas.length === 0) return;
  const byKey = new Map<string, FlowDelta>();
  for (const d of deltas) {
    const k = `${d.country_id}|${d.week_start}|${d.kind}`;
    const e = byKey.get(k);
    if (e) {
      e.total += d.total;
      e.tx_count += d.tx_count;
    } else {
      byKey.set(k, { ...d });
    }
  }
  const nowIso = new Date().toISOString();
  for (const d of byKey.values()) {
    try {
      const existing: any[] = await sbSelect(
        creds,
        'weekly_country_flow',
        `country_id=eq.${encodeURIComponent(d.country_id)}&week_start=eq.${d.week_start}&kind=eq.${encodeURIComponent(d.kind)}&select=total,tx_count&limit=1`,
      );
      const cur = existing[0] || { total: 0, tx_count: 0 };
      await sbUpsert(creds, 'weekly_country_flow', [{
        country_id: d.country_id,
        week_start: d.week_start,
        kind: d.kind,
        total: Number(cur.total || 0) + d.total,
        tx_count: Number(cur.tx_count || 0) + d.tx_count,
        updated_at: nowIso,
      }], 'country_id,week_start,kind');
    } catch {
      // lanjut kind berikut
    }
  }
}
