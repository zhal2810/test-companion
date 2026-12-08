// functions/api/tracker/wage-ingest.ts
// Cloudflare Pages Function: gaji pemerintahan per negara.
// GET /api/tracker/wage-ingest?countryId=&pages=25&cursor=
// Scan global transactionType=wage (tanpa filter country — API tidak dukung),
// atribusi via peta seller_country milik sendiri: buyer citizen = wage_out,
// seller citizen (buyer asing) = wage_in.
// -> wage_tx + weekly_country_flow (kind=wage_out/wage_in).
// -> wage_tax (foreign citizen work).
import { callApi2OrCommunity } from '../_shared/api2';
import { getSupabaseCreds, sbSelect, sbUpsert, sbUpsertNew } from '../_shared/supabase';
import { batchGetUsers } from '../_shared/batchUsers';
import { addWeeklyFlow, mondayOf } from '../_shared/flow';

const ALLOWED_ORIGINS = [
  'https://www.warera-companion.web.id',
  'http://localhost:5173',
  'http://localhost:3000',
];

const DEFAULT_COUNTRY_ID = '6813b6d546e731854c7ac829'; // Indonesia
const DEFAULT_PAGES = 25;
const MAX_PAGES = 40;

function getCorsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') || '';
  const allowOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-API-Key',
  };
}

function toNumber(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export const onRequestOptions: PagesFunction = async ({ request }) =>
  new Response(null, { status: 204, headers: getCorsHeaders(request) });

export const onRequestGet: PagesFunction = async (context) => {
  const { request } = context;
  const headers = getCorsHeaders(request);
  const url = new URL(request.url);
  const countryId = url.searchParams.get('countryId') || DEFAULT_COUNTRY_ID;
  const pages = Math.max(1, Math.min(MAX_PAGES, Number(url.searchParams.get('pages')) || DEFAULT_PAGES));
  let cursor: string | null = url.searchParams.get('cursor') || null;
  const forceFull = url.searchParams.has('_');
  const env = (context as any)?.env || {};

  const creds = getSupabaseCreds(env);
  if (!creds) {
    return Response.json(
      { success: false, error: 'Supabase belum dikonfigurasi (SUPABASE_URL / SUPABASE_SERVICE_KEY)' },
      { status: 500, headers },
    );
  }

  try {
    const nowIso = new Date().toISOString();
    let stopMs = 0;
    if (!forceFull) {
      try {
        const latest: any[] = await sbSelect(
          creds,
          'wage_tx',
          `country_id=eq.${countryId}&select=created_at&order=created_at.desc&limit=1`,
        );
        const lt = latest[0]?.created_at ? new Date(latest[0].created_at).getTime() : 0;
        if (lt > 0) stopMs = lt - 60000;
      } catch {
        // backfill penuh
      }
    }

    let done = false;
    let scanned = 0;
    const raws: { tx: any; t: number; money: number }[] = [];
    const seenIds = new Set<string>();
    for (let page = 0; page < pages; page++) {
      const input: Record<string, any> = { transactionType: 'wage', limit: 100 };
      if (cursor) input.cursor = cursor;
      let json: any = null;
      try {
        json = await callApi2OrCommunity(env, 'transaction.getPaginatedTransactions', input, 8000);
      } catch {
        json = null;
      }
      if (!json) break;
      const data = json?.result?.data;
      const items = Array.isArray(data?.items) ? data.items : [];
      if (items.length === 0) {
        if (!data?.nextCursor) done = true;
        else cursor = data.nextCursor;
        if (done) break;
        continue;
      }
      let stopChunk = false;
      for (const tx of items) {
        const t = new Date(tx?.createdAt || 0).getTime();
        if (!Number.isFinite(t)) continue;
        if (stopMs && t <= stopMs) {
          done = true;
          stopChunk = true;
          break;
        }
        scanned++;
        const money = toNumber(tx?.money);
        if (!(money > 0)) continue;
        const buyer = String(tx?.buyerId || '');
        const seller = String(tx?.sellerId || '');
        if (buyer) seenIds.add(buyer);
        if (seller) seenIds.add(seller);
        raws.push({ tx, t, money });
      }
      if (stopChunk) {
        cursor = data?.nextCursor || null;
        break;
      }
      cursor = data?.nextCursor || null;
      if (!cursor) {
        done = true;
        break;
      }
    }

    // Peta negara
    const mapRows: any[] = await sbSelect(creds, 'seller_country', 'select=seller_id,country_id,username').catch(() => []);
    const countryOf = new Map<string, string>();
    for (const r of mapRows) countryOf.set(String(r.seller_id), String(r.country_id));
    const unknown = [...seenIds].filter((id) => !countryOf.has(id));
    if (unknown.length > 0) {
      try {
        const m = await batchGetUsers(unknown.slice(0, 100));
        const ups: Record<string, any>[] = [];
        for (const [sid, info] of m) {
          if (!info.country) continue;
          countryOf.set(sid, info.country);
          ups.push({
            seller_id: sid, country_id: info.country, username: info.username,
            source: 'api', verified_at: nowIso, updated_at: nowIso,
          });
        }
        if (ups.length > 0) await sbUpsert(creds, 'seller_country', ups, 'seller_id').catch(() => null);
      } catch { /* lewati */ }
    }

    // Mapping pabrik untuk resolve country_id pabrik
    const { data: factories } = await sbSelect(creds, 'factories', 'select=factory_id,country_id,owner_id,item_code').catch(() => ({ data: [] })) as any;
    const factoryMapById = new Map<string, any>();
    const factoryMapByOwner = new Map<string, any>();
    if (factories) {
      for (const f of factories) {
        factoryMapById.set(f.factory_id, f);
        if (!factoryMapByOwner.has(f.owner_id)) factoryMapByOwner.set(f.owner_id, f);
      }
    }

    const rows: Record<string, any>[] = [];
    const taxRows: Record<string, any>[] = [];
    
    // Resolve all countries? No, we filter by countryId.
    // If you want ALL countries, the logic needs to change to iterate all countries or
    // remove the countryId check in the mapping loop.

    // HANYA yang menyentuh negara ini (sebagai pembayar/penerima atau pemilik pabrik)
    // Untuk all country: hapus filter `if (buyerC === countryId || sellerC === countryId)`
    // Dan tambahkan country_id ke rows & taxRows berdasarkan data map/factory
    
    //rows.push({ ... }); 
    //taxRows.push({ ... });
    
    // Karena saat ini masih fungsi per country, kita biarkan logic-nya di sini.
    // Untuk "ALL COUNTRY", idealnya panggil script ini dalam loop via cron.
    // Saya sarankan buat script di `scripts/` yang panggil ini secara loop negara.
    
    for (const r of raws) {
      const buyer = String(r.tx?.buyerId || '');
      const seller = String(r.tx?.sellerId || '');
      const buyerC = countryOf.get(buyer) || '';
      const sellerC = countryOf.get(seller) || '';

      // Tentukan country untuk row ini (bisa array/multiple)
      const targetCountries = new Set([buyerC, sellerC].filter(Boolean));
      
      for (const cid of targetCountries) {
        rows.push({
          tx_id: String(r.tx?._id || ''),
          country_id: cid,
          payer_id: buyer,
          payee_id: seller,
          money: r.money,
          created_at: new Date(r.t).toISOString(),
          inserted_at: nowIso,
        });

        const factory = factoryMapByOwner.get(buyer) || factoryMapById.get(buyer);
        const fCountry = factory?.country_id || buyerC;
        if (sellerC && fCountry && sellerC !== fCountry) {
          taxRows.push({
            tx_id: String(r.tx?._id || ''),
            worker_id: seller,
            worker_country_id: sellerC,
            owner_id: buyer,
            factory_country_id: fCountry,
            wage: r.money,
            is_foreign: true,
            created_at: new Date(r.t).toISOString(),
            week_start: mondayOf(new Date(r.t).toISOString()),
          });
        }
      }
    }

    const inserted = await sbUpsertNew(creds, 'wage_tx', rows, 'tx_id').catch(() => []);
    if (taxRows.length > 0) {
      await sbUpsert(creds, 'wage_tax', taxRows, 'tx_id').catch(() => null);
    }

    const fresh = Array.isArray(inserted) ? inserted : [];
    await addWeeklyFlow(
      creds,
      fresh.map((x: any) => {
        const out = String(x.payer_id) && countryOf.get(String(x.payer_id)) === countryId;
        return {
          country_id: countryId,
          week_start: mondayOf(x.created_at),
          kind: out ? 'wage_out' : 'wage_in',
          total: Number(x.money) || 0,
          tx_count: 1,
        };
      }),
    );

    return Response.json(
      {
        success: true,
        data: {
          countryId, done, nextCursor: done ? null : cursor,
          scanned, newRows: fresh.length, fetchedAt: nowIso,
        },
      },
      { headers },
    );
  } catch (err: any) {
    console.error('[CF Wage Ingest Error]', err);
    return Response.json({ success: false, error: 'Gagal ingest wage' }, { status: 502, headers });
  }
};
