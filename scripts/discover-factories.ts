import 'dotenv/config';
import fs from 'fs';

const SB_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SB_KEY = process.env.SUPABASE_SERVICE_KEY || '';
const OWNER_TOKEN = process.env.OWNER_API_TOKEN || '';
const API_BASES = ['https://api2.warera.io', 'https://api4.warera.io'];
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const MAX_PAGES = Number(process.argv[2]) || 20000;
const DELAY_MS = Number(process.argv[3]) || 120;

if (!SB_URL || !SB_KEY) {
  console.error('SUPABASE_URL / SUPABASE_SERVICE_KEY belum di-set');
  process.exit(1);
}

const H = { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json' };

async function sbSelect(table: string, query: string): Promise<any[]> {
  const res = await fetch(`${SB_URL}/rest/v1/${table}?${query}`, { headers: H });
  if (!res.ok) throw new Error(`SB ${table} ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

async function sbInsertIgnore(table: string, rows: Record<string, any>[], onConflict: string): Promise<number> {
  if (rows.length === 0) return 0;
  const res = await fetch(`${SB_URL}/rest/v1/${table}?on_conflict=${onConflict}`, {
    method: 'POST',
    headers: { ...H, Prefer: 'resolution=ignore-duplicates,return=minimal' },
    body: JSON.stringify(rows),
  });
  if (!res.ok) throw new Error(`SB insert ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return rows.length;
}

async function callApi2(procedure: string, input: unknown): Promise<any | null> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'User-Agent': UA,
  };
  if (OWNER_TOKEN) headers['X-API-Key'] = OWNER_TOKEN;
  for (const base of API_BASES) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 12000);
      const res = await fetch(`${base}/trpc/${procedure}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(input ?? {}),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (!res.ok) continue;
      const json: any = await res.json();
      if (json && json.result) return { result: json.result };
    } catch {
      /* lanjut base berikutnya */
    }
  }
  return null;
}

async function main() {
  const snapshotDate = new Date().toISOString().slice(0, 10);
  const CURSOR_FILE = 'discover-cursor.txt';
  let cursor: string | null =
    process.argv[4] ||
    (fs.existsSync(CURSOR_FILE) ? fs.readFileSync(CURSOR_FILE, 'utf8').trim() || null : null);
  let pages = 0;
  let scanned = 0;
  let inserted = 0;
  let complete = false;
  const found: string[] = [];
  if (cursor) console.log('lanjut dari cursor tersimpan');

  while (pages < MAX_PAGES) {
    const input: Record<string, any> = {};
    if (cursor) input.cursor = cursor;
    let json = await callApi2('company.getCompanies', input);
    for (let attempt = 0; !json && attempt < 3; attempt++) {
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
      json = await callApi2('company.getCompanies', input);
    }
    if (!json) {
      console.warn('api gagal di halaman', pages + 1, '— cursor disimpan untuk resume');
      if (cursor) fs.writeFileSync(CURSOR_FILE, cursor);
      break;
    }
    const data = json?.result?.data || {};
    const items: string[] = Array.isArray(data.items) ? data.items : [];
    pages++;
    scanned += items.length;
    found.push(...items);

    if (items.length === 0 && !data.nextCursor) {
      complete = true;
      break;
    }
    cursor = data.nextCursor || null;
    if (pages % 25 === 0) {
      console.log(`halaman ${pages} · terlihat ${scanned}`);
      if (cursor) fs.writeFileSync(CURSOR_FILE, cursor);
    }
    if (!cursor) {
      complete = true;
      break;
    }
    await new Promise((r) => setTimeout(r, DELAY_MS));
  }

  if (!complete) {
    console.log('scan belum selesai — jalankan lagi untuk melanjutkan dari cursor.');
    return;
  }
  if (fs.existsSync(CURSOR_FILE)) fs.rmSync(CURSOR_FILE);

  // Dedupe & cek mana yang belum ada di DB (chunk 200 id per query).
  const unique = Array.from(new Set(found));
  console.log(`selesai scan ${pages} halaman · ${unique.length} id unik`);
  const newIds: string[] = [];
  for (let i = 0; i < unique.length; i += 200) {
    const chunk = unique.slice(i, i + 200);
    const existing = await sbSelect('factories', `select=factory_id&factory_id=in.(${chunk.join(',')})`);
    const have = new Set(existing.map((r: any) => String(r.factory_id)));
    for (const id of chunk) if (!have.has(id)) newIds.push(id);
  }

  console.log(`pabrik baru: ${newIds.length}`);
  const rows = newIds.map((factory_id) => ({
    factory_id,
    owner_id: '',
    snapshot_date: snapshotDate,
    updated_at: new Date().toISOString(),
  }));
  for (let i = 0; i < rows.length; i += 500) {
    inserted += await sbInsertIgnore('factories', rows.slice(i, i + 500), 'factory_id');
  }
  console.log(`ditambahkan: ${inserted}. Jalankan map-factories.ts untuk mengisi region/country.`);
}

main();
