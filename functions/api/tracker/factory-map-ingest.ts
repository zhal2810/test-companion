import { callApi2OrCommunity } from '../_shared/api2';
import { getSupabaseCreds, sbSelect, sbUpdateReturn } from '../_shared/supabase';

const CONCURRENCY = 4;
const DELAY_MS = 120;

export async function onRequest(context: any): Promise<Response> {
  const creds = getSupabaseCreds(context.env);
  if (!creds) {
    return new Response(JSON.stringify({ error: 'Database context tidak tersedia' }), { status: 500 });
  }

  const url = new URL(context.request.url);
  const limit = Math.max(10, Math.min(400, Number(url.searchParams.get('limit')) || 200));

  // Ambil N pabrik yang region_id nya masih kosong (acak supaya batch paralel tidak tumpang tindih)
  const factories = await sbSelect(
    creds,
    'factories',
    `region_id=eq.&select=factory_id&order=factory_id.desc&limit=${limit}`
  ).catch(() => []);

  if (!factories || factories.length === 0) {
    const total = await sbSelect(creds, 'factories', 'select=factory_id&limit=1').catch(() => []);
    return new Response(
      JSON.stringify({ message: 'Semua pabrik sudah terpetakan', processed: 0, mapped: 0, failed: 0 }),
      { status: 200 }
    );
  }

  // Cache region_id -> country_id
  const regionData = await sbSelect(creds, 'regions', 'select=region_id,country_id').catch(() => []);
  const regionToCountry = new Map<string, string>();
  for (const r of regionData) {
    regionToCountry.set(String(r.region_id), String(r.country_id));
  }

  let mappedCount = 0;
  let failedCount = 0;
  const errors: string[] = [];

  const queue = [...factories];
  const workers = Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
    while (queue.length > 0) {
      const f = queue.shift();
      if (!f) break;
      try {
        const res = await callApi2OrCommunity(
          'company.getById',
          { companyId: f.factory_id },
          context.env
        );
        const comp = res?.result?.data ?? res?.result;

        if (comp && comp.region) {
          const regionId = String(comp.region);
          const countryId = regionToCountry.get(regionId) || '';

          await sbUpdateReturn(
            creds,
            'factories',
          {
            region_id: regionId,
            country_id: countryId,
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
          mappedCount++;
        } else {
          failedCount++;
          if (errors.length < 3) errors.push(`${f.factory_id}: ${JSON.stringify(res).slice(0, 140)}`);
        }
      } catch (e: any) {
        failedCount++;
        if (errors.length < 3) errors.push(`${f.factory_id}: ${e?.message || e}`);
      }
      await new Promise((r) => setTimeout(r, DELAY_MS));
    }
  });

  await Promise.all(workers);

  return new Response(
    JSON.stringify({
      message: 'Mapping pabrik berjalan',
      processed: factories.length,
      mapped: mappedCount,
      failed: failedCount,
      errors,
    }),
    { status: 200 }
  );
}
