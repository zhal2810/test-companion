import 'dotenv/config';
import { readFileSync, statSync } from 'node:fs';

const SB_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SB_KEY = process.env.SUPABASE_SERVICE_KEY || '';
const csvPath = process.argv[2] || 'D:\\UserIds.csv';
const BATCH = Math.max(1, Number(process.argv[3]) || 1000);
const HEX24 = /^[0-9a-f]{24}$/i;

if (!SB_URL || !SB_KEY) {
  console.error('SUPABASE_URL / SUPABASE_SERVICE_KEY belum di-set (.env)');
  process.exit(1);
}

function snapshotDate(): string | null {
  try {
    return new Date(statSync(csvPath).mtimeMs).toISOString().slice(0, 10);
  } catch {
    return null;
  }
}

async function upsert(rows: Record<string, any>[]): Promise<number> {
  const res = await fetch(`${SB_URL}/rest/v1/country_players?on_conflict=user_id`, {
    method: 'POST',
    headers: {
      apikey: SB_KEY,
      Authorization: `Bearer ${SB_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify(rows),
  });
  if (!res.ok) {
    throw new Error(`${res.status} ${res.statusText} ${await res.text().catch(() => '')}`);
  }
  return rows.length;
}

async function main() {
  let raw: string;
  try {
    raw = readFileSync(csvPath, 'utf8');
  } catch (e: any) {
    console.error(`Gagal baca ${csvPath}: ${e?.message || e}`);
    process.exit(1);
  }

  const snap = snapshotDate();
  const nowIso = new Date().toISOString();
  const map = new Map<string, string>();
  let lines = 0;
  let bad = 0;

  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    lines++;
    const [countryId, userId] = t.split(',').map((s) => s.trim());
    if (!HEX24.test(countryId || '') || !HEX24.test(userId || '')) {
      bad++;
      continue;
    }
    map.set(userId, countryId);
  }

  const rows = [...map].map(([user_id, country_id]) => ({
    user_id,
    country_id,
    source: 'roster',
    snapshot_date: snap,
    updated_at: nowIso,
  }));

  console.log(`File      : ${csvPath}`);
  console.log(`snapshot  : ${snap ?? '(unknown)'}`);
  console.log(`baris     : ${lines} (invalid: ${bad})`);
  console.log(`unik      : ${rows.length}`);

  let done = 0;
  for (let i = 0; i < rows.length; i += BATCH) {
    const slice = rows.slice(i, i + BATCH);
    try {
      done += await upsert(slice);
    } catch (e: any) {
      console.error(`Batch ${i}-${i + slice.length} GAGAL: ${e?.message || e}`);
      process.exit(1);
    }
    console.log(`  upsert ${done}/${rows.length}`);
  }

  console.log(`Selesai. Total di-upsert: ${done}`);
}

main();
