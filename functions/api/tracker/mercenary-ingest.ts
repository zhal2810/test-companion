// functions/api/tracker/mercenary-ingest.ts
// Cloudflare Pages Function: kontrak mercenary yang WON per negara.
// GET /api/tracker/mercenary-ingest?countryId=&pages=10&cursor=
// -> mercenary_contracts + weekly_country_flow (kind=mercenary).
import { callApi2OrCommunity } from '../_shared/api2';
import { getSupabaseCreds, sbUpsertNew } from '../_shared/supabase';
import { addWeeklyFlow, mondayOf } from '../_shared/flow';

const ALLOWED_ORIGINS = [
  'https://test-companion.pages.dev',
  'http://localhost:5173',
  'http://localhost:3000',
];

const DEFAULT_COUNTRY_ID = '6813b6d546e731854c7ac829'; // Indonesia
const DEFAULT_PAGES = 10;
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
    let done = false;
    let scanned = 0;
    const rows: Record<string, any>[] = [];
    for (let page = 0; page < pages; page++) {
      const input: Record<string, any> = { status: 'won', forCountry: countryId, limit: 100 };
      if (cursor) input.cursor = cursor;
      const json = await callApi2OrCommunity('mercenaryContractAuction.getPaginatedAuctions', input, env, 10000);
      if (!json) break;
      const data = json?.result?.data;
      const items = Array.isArray(data?.items) ? data.items : [];
      if (items.length === 0) {
        if (!data?.nextCursor) done = true;
        else cursor = data.nextCursor;
        if (done) break;
        continue;
      }
      for (const a of items) {
        const id = String(a?._id || '');
        if (!id) continue;
        scanned++;
        const payout = toNumber(a?.currentPayout ?? a?.payout);
        const when = String(a?.expiredAt || a?.createdAt || '');
        const t = new Date(when).getTime();
        rows.push({
          auction_id: id,
          for_country: String(a?.forCountry || countryId),
          for_side: String(a?.forCountrySide || ''),
          battle_id: String(a?.battle || ''),
          budget: toNumber(a?.budget),
          payout,
          per_k: toNumber(a?.currentPerK ?? a?.perK),
          winner_mu: String(a?.bids?.[0]?.mu || ''),
          winner_user: String(a?.bids?.[0]?.user || a?.createdBy || ''),
          status: String(a?.status || 'won'),
          created_at: Number.isFinite(t) ? new Date(t).toISOString() : nowIso,
          expired_at: a?.expiredAt ? new Date(a.expiredAt).toISOString() : null,
          inserted_at: nowIso,
        });
      }
      cursor = data?.nextCursor || null;
      if (!cursor) {
        done = true;
        break;
      }
    }

    const inserted = await sbUpsertNew(creds, 'mercenary_contracts', rows, 'auction_id').catch(() => []);
    const fresh = Array.isArray(inserted) ? inserted : [];
    await addWeeklyFlow(
      creds,
      fresh.map((r: any) => ({
        country_id: String(r.for_country || countryId),
        week_start: mondayOf(r.expired_at || r.created_at),
        kind: 'mercenary',
        total: Number(r.payout) || 0,
        tx_count: 1,
      })),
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
    console.error('[CF Mercenary Ingest Error]', err);
    return Response.json({ success: false, error: 'Gagal ingest mercenary' }, { status: 502, headers });
  }
};
