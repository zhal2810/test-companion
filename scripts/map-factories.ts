import 'dotenv/config';

const SB_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SB_KEY = process.env.SUPABASE_SERVICE_KEY || '';
const OWNER_TOKEN = process.env.OWNER_API_TOKEN || '';
const API_BASES = ['https://api2.warera.io', 'https://api4.warera.io'];
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const CONCURRENCY = Number(process.argv[2]) || 5;
const BATCH = 500;
const MAX_ROUNDS = Number(process.argv[3]) || 2000;
let DELAY_MS = 120;

if (!SB_URL || !SB_KEY) {
  console.error('SUPABASE_URL / SUPABASE_SERVICE_KEY belum di-set');
  process.exit(1);
}

const H = { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json' };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function sbSelect(table: string, query: string): Promise<any[]> {
  const res = await fetch(`${SB_URL}/rest/v1/${table}?${query}`, { headers: H });
  if (!res.ok) throw new Error(`SB select ${table} ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

async function sbPatch(table: string, patch: Record<string, any>, filter: string): Promise<void> {
  const res = await fetch(`${SB_URL}/rest/v1/${table}?${filter}`, {
    method: 'PATCH',
    headers: { ...H, Prefer: 'return=minimal' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(`SB patch ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

async function sbDelete(table: string, filter: string): Promise<void> {
  const res = await fetch(`${SB_URL}/rest/v1/${table}?${filter}`, {
    method: 'DELETE',
    headers: { ...H, Prefer: 'return=minimal' },
  });
  if (!res.ok) throw new Error(`SB delete ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

async function callApi2(
  procedure: string,
  input: unknown
): Promise<{ status: number; data: any | null }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'User-Agent': UA,
  };
  if (OWNER_TOKEN) headers['X-API-Key'] = OWNER_TOKEN;
  for (const base of API_BASES) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      const res = await fetch(`${base}/trpc/${procedure}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(input),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (res.status === 429) {
        DELAY_MS = Math.min(1000, DELAY_MS + 100);
        continue;
      }
      if (!res.ok) return { status: res.status, data: null };
      const json: any = await res.json();
      return { status: 200, data: json?.result?.data ?? json?.result ?? null };
    } catch {
      /* timeout / jaringan: coba base berikutnya */
    }
  }
  return { status: 0, data: null };
}

async function main() {
  const regionRows = await sbSelect('regions', 'select=region_id,country_id');
  const regionToCountry = new Map<string, string>();
  for (const r of regionRows) regionToCountry.set(String(r.region_id), String(r.country_id));

  let mapped = 0;
  let deleted = 0;
  let failed = 0;
  let rounds = 0;
  const deadIds: string[] = [];

  while (rounds < MAX_ROUNDS) {
    const factories = await sbSelect(
      'factories',
      `region_id=eq.&select=factory_id&order=factory_id.desc&limit=${BATCH}`
    );
    if (!factories || factories.length === 0) break;
    rounds++;

    const queue = [...factories];
    const mappedBefore = mapped;
    const deletedBefore = deleted;
    const workers = Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
      while (queue.length > 0) {
        const f = queue.shift();
        if (!f) break;
        const id = f.factory_id;
        try {
          const r = await callApi2('company.getById', { companyId: id });
          const comp = r.data;
          if (r.status === 404) {
            // Pabrik benar-benar tidak ada lagi di game.
            await sbDelete('factories', `factory_id=eq.${id}`);
            deleted++;
            if (deadIds.length < 10) deadIds.push(id);
          } else if (comp && comp.region) {
            const regionId = String(comp.region);
            await sbPatch(
              'factories',
              {
                region_id: regionId,
                country_id: regionToCountry.get(regionId) || '',
                owner_id: comp.user || '',
                item_code: comp.itemCode || '',
                name: comp.name || '',
                worker_count: comp.workerCount || 0,
                production: comp.production || 0,
                concrete_invested: comp.concreteInvested || 0,
                is_full: !!comp.isFull,
                updated_at: new Date().toISOString(),
              },
              `factory_id=eq.${id}`
            );
            mapped++;
          } else {
            // Transien (timeout/5xx/429) -> biarkan untuk ronde berikutnya.
            failed++;
          }
        } catch {
          failed++;
        }
        await sleep(DELAY_MS);
      }
    });
    await Promise.all(workers);

    console.log(
      `[r${rounds}] mapped=${mapped} dihapus=${deleted} gagal-sementara=${failed} batch=${factories.length}`
    );

    if (mapped === mappedBefore && deleted === deletedBefore) {
      console.log(`Tidak ada progres di ronde ${rounds}; sisa ${factories.length} gagal permanen.`);
      break;
    }
  }

  console.log(`SELESAI. mapped=${mapped} dihapus(404)=${deleted} gagal-sementara=${failed}`);
  if (deadIds.length) console.log('contoh 404:', deadIds.join(', '));
}

main();
