import 'dotenv/config';
import { readFileSync, statSync } from 'node:fs';

const SB_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SB_KEY = process.env.SUPABASE_SERVICE_KEY || '';
const csvPath = process.argv[2] || 'public/Daftar_Pabrik.csv';
const BATCH = Math.max(1, Number(process.argv[3]) || 1000);

if (!SB_URL || !SB_KEY) {
  console.error('SUPABASE_URL / SUPABASE_SERVICE_KEY belum di-set (.env)');
  process.exit(1);
}

function getSnapshotDate(): string {
  try {
    return new Date(statSync(csvPath).mtimeMs).toISOString().slice(0, 10);
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

async function upsert(rows: Record<string, any>[]): Promise<number> {
  const res = await fetch(`${SB_URL}/rest/v1/factories?on_conflict=factory_id`, {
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

  const snap = getSnapshotDate();
  const nowIso = new Date().toISOString();
  // Map untuk dedupe: factory_id -> row data
  const map = new Map<string, any>();
  let lines = 0;

  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('owner_id')) continue; // Skip header/empty
    lines++;
    const parts = t.split(',').map((s) => s.trim());
    if (parts.length < 3) continue;
    
    // Format CSV: No, ID User (Owner), ID Pabrik, Waktu Pengambilan
    const [no, owner_id, factory_id] = parts;
    if (!owner_id || !factory_id) continue;
    if (!/^[0-9a-f]{24}$/i.test(owner_id) || !/^[0-9a-f]{24}$/i.test(factory_id)) continue;
    map.set(factory_id, {
      factory_id,
      owner_id,
      snapshot_date: snap,
      updated_at: nowIso,
    });
  }

  const rows = [...map.values()];
  console.log(`File: ${csvPath}, baris: ${lines}, unik: ${rows.length}`);

  let done = 0;
  for (let i = 0; i < rows.length; i += BATCH) {
    const slice = rows.slice(i, i + BATCH);
    try {
      done += await upsert(slice);
      console.log(`  upsert ${done}/${rows.length}`);
    } catch (e: any) {
      console.error(`Batch ${i} GAGAL: ${e?.message || e}`);
      process.exit(1);
    }
  }
  console.log(`Selesai. Total di-upsert: ${done}`);
}

main();
