import 'dotenv/config';

const SB_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SB_KEY = process.env.SUPABASE_SERVICE_KEY || '';
const OWNER_TOKEN = process.env.OWNER_API_TOKEN || '';
const API_BASES = ['https://api2.warera.io', 'https://api4.warera.io'];
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const CONCURRENCY = Number(process.argv[2]) || 3;
const DELAY_MS = Number(process.argv[3]) || 250;
const WINDOW_FROM = '2026-10-01';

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

async function sbUpsert(table: string, rows: Record<string, any>[], onConflict: string): Promise<void> {
  if (rows.length === 0) return;
  const res = await fetch(`${SB_URL}/rest/v1/${table}?on_conflict=${onConflict}`, {
    method: 'POST',
    headers: { ...H, Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(rows),
  });
  if (!res.ok) throw new Error(`SB upsert ${table} ${res.status}: ${(await res.text()).slice(0, 200)}`);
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

async function loadOwners(): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  for (let off = 0; off < 500000; off += 1000) {
    const rows = await sbSelect(
      'factories',
      `select=owner_id,factory_id&country_id=neq.&order=owner_id.asc&limit=1000&offset=${off}`
    );
    for (const r of rows) {
      const owner = String(r.owner_id || '');
      if (!owner) continue;
      if (!map.has(owner)) map.set(owner, []);
      map.get(owner)!.push(String(r.factory_id));
    }
    if (rows.length < 1000) break;
  }
  return map;
}

async function main() {
  const owners = await loadOwners();
  console.log(`owner aktif (punya pabrik terpetakan): ${owners.size}`);
  let done = 0;
  let skipped = 0;
  let companies = 0;
  let rowsInserted = 0;

  const entries = [...owners.entries()];
  let idx = 0;

  const worker = async () => {
    while (idx < entries.length) {
      const [ownerId, factoryIds] = entries[idx++];
      done++;
      try {
        const uRes = await callApi2('work.getStatsByUserId', { userId: ownerId });
        const uStats: any[] = uRes?.result?.data ?? uRes?.result ?? [];
        const active = (Array.isArray(uStats) ? uStats : []).some(
          (s: any) => (Number(s.wage) > 0 || Number(s.selfWork) > 0) && String(s.dailyDate) >= WINDOW_FROM
        );
        if (!active) {
          skipped++;
        } else {
          for (const id of factoryIds) {
            const cRes = await callApi2('work.getStatsByCompany', { companyId: id, days: 31 });
            const list: any[] = cRes?.result?.data ?? cRes?.result ?? [];
            const rows: Record<string, any>[] = [];
            for (const s of Array.isArray(list) ? list : []) {
              const day = String(s.dailyDate || s.date || '').slice(0, 10);
              if (!day || day < WINDOW_FROM) continue;
              rows.push({
                company_id: id,
                daily_date: day,
                total: Number(s.total) || 0,
                wage: Number(s.wage) || 0,
                employee_prod: Number(s.employeeProd) || 0,
                self_work: Number(s.selfWork) || 0,
                automated_engine: Number(s.automatedEngine) || 0,
              });
            }
            if (rows.length > 0) {
              await sbUpsert('work_daily', rows, 'company_id,daily_date');
              rowsInserted += rows.length;
            }
            companies++;
            await new Promise((r) => setTimeout(r, DELAY_MS));
          }
        }
      } catch {
        /* lewati owner ini */
      }
      if (done % 50 === 0) {
        console.log(`owner ${done}/${entries.length} · company ${companies} · baris ${rowsInserted} · skip ${skipped}`);
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, entries.length || 1) }, worker));
  console.log(`selesai · owner ${done}/${entries.length} · company ${companies} · baris ${rowsInserted} · skip ${skipped}`);
}

main();
