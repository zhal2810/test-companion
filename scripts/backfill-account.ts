// scripts/backfill-account.ts
// Backfill tabel account_tx per userId langsung via community API + Supabase REST.
// Tidak butuh server lokal jalan. Dijalankan bertahap (cursor di-print tiap akhir).
//
// Usage: npx tsx scripts/backfill-account.ts <userId> [pages=100] [cursor]
import 'dotenv/config';

const COMMUNITY = 'https://warera.realmarijn.nl';
const userId = String(process.argv[2] || '').trim();
const maxPages = Math.max(1, Number(process.argv[3]) || 100);
let cursor: string | null = process.argv[4] || null;

if (!userId) {
  console.error('Usage: npx tsx scripts/backfill-account.ts <userId> [pages] [cursor]');
  process.exit(1);
}
const SB_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SB_KEY = process.env.SUPABASE_SERVICE_KEY || '';
// Owner token (opsional, dari .env): untuk prosedur ber-key via api2 langsung.
const OWNER_KEY = process.env.OWNER_API_TOKEN || '';
if (!SB_URL || !SB_KEY) {
  console.error('SUPABASE_URL / SUPABASE_SERVICE_KEY belum di-set (.env)');
  process.exit(1);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const toNum = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

async function community(input: Record<string, any>, timeoutMs = 15000): Promise<any | null> {
  // api2/api4 langsung dulu (pakai owner key bila ada), fallback community proxy.
  // UA browser wajib — tanpa itu 403.
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
  for (let attempt = 0; attempt < 2; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': UA };
      if (OWNER_KEY) headers['X-API-Key'] = OWNER_KEY;
      let ok = false;
      for (const base of ['https://api2.warera.io', 'https://api4.warera.io']) {
        try {
          const res = await fetch(`${base}/trpc/transaction.getPaginatedTransactions`, {
            method: 'POST',
            headers,
            body: JSON.stringify(input ?? {}),
            signal: ctrl.signal,
          });
          if (!res.ok) continue;
          const j: any = await res.json();
          if (j && j.result) {
            clearTimeout(timer);
            return { result: j.result };
          }
        } catch {
          // coba base berikut
        }
      }
      clearTimeout(timer);
      void ok;
    } catch {
      // lanjut fallback
    } finally {
      clearTimeout(timer);
    }
    await sleep(500);
  }
  // Fallback: community proxy (tanpa key).
  for (let attempt = 0; attempt < 2; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${COMMUNITY}/api/proxy/transaction.getPaginatedTransactions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(input),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (!res.ok) continue;
      const json: any = await res.json();
      if (json?.ok && json?.data) return json.data;
    } catch {
      // retry sekali
    } finally {
      clearTimeout(timer);
    }
    await sleep(800);
  }
  return null;
}

async function upsertBatch(rows: Record<string, any>[]): Promise<number> {
  if (rows.length === 0) return 0;
  const res = await fetch(`${SB_URL}/rest/v1/account_tx?on_conflict=tx_id`, {
    method: 'POST',
    headers: {
      apikey: SB_KEY,
      Authorization: `Bearer ${SB_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=ignore-duplicates,return=representation',
    },
    body: JSON.stringify(rows),
  });
  if (!res.ok) {
    console.error(`UPSERT-FAIL ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return 0;
  }
  const arr: any = await res.json().catch(() => []);
  return Array.isArray(arr) ? arr.length : 0;
}

async function main() {
  const nowIso = new Date().toISOString();
  let done = false;
  let scanned = 0;
  let newRows = 0;
  let buffer: Record<string, any>[] = [];

  for (let page = 0; page < maxPages; page++) {
    const input: Record<string, any> = { userId, limit: 100 };
    if (cursor) input.cursor = cursor;
    const json = await community(input);
    if (!json) {
      console.log(`PAGE ${page}: fetch gagal, berhenti sementara. cursor=${cursor || '-'}`);
      break;
    }
    const data = json?.result?.data;
    const items = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
    if (items.length === 0) {
      if (!data?.nextCursor) done = true;
      else cursor = data.nextCursor;
      if (done) break;
      continue;
    }
    for (const tx of items) {
      const txId = String(tx?._id || tx?.id || '');
      if (!txId) continue;
      const created = String(tx?.createdAt || tx?.offerCreatedAt || '');
      const t = new Date(created).getTime();
      if (!Number.isFinite(t)) continue;
      scanned++;
      const money = toNum(tx?.money ?? tx?.amount ?? tx?.price);
      const qty = toNum(tx?.quantity);
      buffer.push({
        tx_id: txId,
        user_id: userId,
        transaction_type: String(tx?.transactionType || ''),
        item_code: String(tx?.itemCode || ''),
        money,
        quantity: qty,
        unit_price: qty > 0 ? money / qty : 0,
        buyer_id: String(tx?.buyerId || ''),
        seller_id: String(tx?.sellerId || ''),
        buyer_country_id: String(tx?.buyerCountryId || ''),
        seller_country_id: String(tx?.sellerCountryId || ''),
        created_at: new Date(t).toISOString(),
        inserted_at: nowIso,
      });
      if (buffer.length >= 300) {
        newRows += await upsertBatch(buffer);
        buffer = [];
      }
    }
    cursor = data?.nextCursor || null;
    if (page % 10 === 9) console.log(`PAGE ${page + 1}: scanned=${scanned} new=${newRows} cursor=${cursor ? cursor.slice(0, 12) + '...' : '-'}`);
    if (!cursor) {
      done = true;
      break;
    }
  }
  if (buffer.length > 0) newRows += await upsertBatch(buffer);

  console.log(`RESULT scanned=${scanned} newRows=${newRows} done=${done} nextCursor=${cursor || '-'}`);
}

main().catch((e) => {
  console.error('FATAL', e?.message || e);
  process.exit(1);
});
