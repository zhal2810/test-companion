import 'dotenv/config';

const SB_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SB_KEY = process.env.SUPABASE_SERVICE_KEY || '';
const OWNER_TOKEN = process.env.OWNER_API_TOKEN || '';
const API_BASES = ['https://api2.warera.io'];
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const CONCURRENCY = Number(process.argv[2]) || 6;
const BATCH = 500;
const DELAY_MS = 80;

if (!SB_URL || !SB_KEY) {
  console.error('SUPABASE_URL / SUPABASE_SERVICE_KEY belum di-set');
  process.exit(1);
}

const H = { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json' };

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
      const timer = setTimeout(() => ctrl.abort(), 10000);
      const res = await fetch(`${base}/trpc/${procedure}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(input),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (!res.ok) continue;
      const json: any = await res.json();
      if (json && json.result) return { result: json.result };
    } catch {
      /* coba base berikutnya */
    }
  }
  return null;
}

async function main() {
  const regionRows = await sbSelect('regions', 'select=region_id,country_id');
  const regionToCountry = new Map<string, string>();
  for (const r of regionRows) regionToCountry.set(String(r.region_id), String(r.country_id));

  let mapped = 0;
  let failed = 0;
  let rounds = 0;
  const failedIds: string[] = [];

  for (;;) {
    const factories = await sbSelect(
      'factories',
      `region_id=eq.&select=factory_id&order=factory_id.desc&limit=${BATCH}`
    );
    if (!factories || factories.length === 0) break;
    rounds++;

    const queue = [...factories];
    const mappedBefore = mapped;
    const workers = Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
      while (queue.length > 0) {
        const f = queue.shift();
        if (!f) break;
        try {
          const res = await callApi2('company.getById', { companyId: f.factory_id });
          const comp = res?.result?.data ?? res?.result;
          if (comp && comp.region) {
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
              `factory_id=eq.${f.factory_id}`
            );
            mapped++;
          } else {
            failed++;
            if (failedIds.length < 20) failedIds.push(f.factory_id);
          }
        } catch {
          failed++;
          if (failedIds.length < 20) failedIds.push(f.factory_id);
        }
        await new Promise((r) => setTimeout(r, DELAY_MS));
      }
    });
    await Promise.all(workers);

    console.log(
      `[r${rounds}] mapped=${mapped} failed=${failed} sisa=${factories.length} terakhir=${factories[factories.length - 1]?.factory_id}`
    );

    // Semua sisa gagal (pabrik sudah tidak ada) -> berhenti agar tidak loop selamanya.
    if (mapped === mappedBefore) {
      console.log(`Tidak ada progres di ronde ${rounds}; sisa ${factories.length} kemungkinan pabrik mati.`);
      break;
    }
  }

  console.log('SELESAI. mapped=', mapped, 'failed=', failed);
  if (failedIds.length) console.log('contoh gagal:', failedIds.slice(0, 20).join(', '));
}

main();
