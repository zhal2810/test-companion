import 'dotenv/config';

const BASE = process.env.INGEST_BASE || 'http://localhost:8788';
const COUNTRY = process.env.COUNTRY_ID || '6813b6d546e731854c7ac829';
const PAGES = Number(process.argv[2]) || 40;

async function call(cursor: string | null) {
  const url = new URL(`${BASE}/api/tracker/wage-ingest`);
  url.searchParams.set('countryId', COUNTRY);
  url.searchParams.set('pages', String(PAGES));
  if (cursor) url.searchParams.set('cursor', cursor);
  const res = await fetch(url.toString());
  const json: any = await res.json();
  if (!json.success) throw new Error(json.error || `HTTP ${res.status}`);
  return json.data as { done: boolean; nextCursor: string | null };
}

async function main() {
  let cursor: string | null = null;
  let rounds = 0;
  for (;;) {
    const roundStart = Date.now();
    let data;
    try {
      data = await call(cursor);
    } catch (e: any) {
      console.warn('gagal:', e?.message || e);
      break;
    }
    rounds++;
    console.log(
      `[r${rounds}] done=${data.done} cursor=${data.nextCursor ? 'ada' : '-'} ${Date.now() - roundStart}ms`
    );
    if (data.done) break;
    cursor = data.nextCursor;
    if (!cursor) break;
  }
  console.log('SELESAI wage-ingest');
}

main();
