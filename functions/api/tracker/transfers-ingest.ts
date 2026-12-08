// functions/api/tracker/transfers-ingest.ts
// Cloudflare Pages Function: transfer antar negara.
// GET /api/tracker/transfers-ingest?countryId=&pages=25&cursor=
// Langsung per countryId (API dukung filter) — arah dari
// sellerCountryId/buyerCountryId.
// -> money_transfers + weekly_country_flow (kind=transfer_in/transfer_out).
import { callApi2OrCommunity } from '../_shared/api2';
import { getSupabaseCreds, sbSelect, sbUpsertNew } from '../_shared/supabase';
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
        const [a, b]: any[][] = await Promise.all([
          sbSelect(creds, 'money_transfers', `from_country=eq.${countryId}&select=created_at&order=created_at.desc&limit=1`).catch(() => []),
          sbSelect(creds, 'money_transfers', `to_country=eq.${countryId}&select=created_at&order=created_at.desc&limit=1`).catch(() => []),
        ]);
        const lt = Math.max(
          a[0]?.created_at ? new Date(a[0].created_at).getTime() : 0,
          b[0]?.created_at ? new Date(b[0].created_at).getTime() : 0,
        );
        if (lt > 0) stopMs = lt - 60000;
      } catch {
        // backfill penuh
      }
    }

    let done = false;
    let scanned = 0;
    const rows: Record<string, any>[] = [];
    for (let page = 0; page < pages; page++) {
      const input: Record<string, any> = { countryId, transactionType: 'countryMoneyTransfer', limit: 100 };
      if (cursor) input.cursor = cursor;
      let json: any = null;
      try {
        json = await callApi2OrCommunity('transaction.getPaginatedTransactions', input, env, 8000);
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
        const txId = String(tx?._id || '');
        if (!txId) continue;
        rows.push({
          tx_id: txId,
          from_country: String(tx?.sellerCountryId || ''),
          to_country: String(tx?.buyerCountryId || ''),
          money,
          created_at: new Date(t).toISOString(),
          inserted_at: nowIso,
        });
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

    const inserted = await sbUpsertNew(creds, 'money_transfers', rows, 'tx_id').catch(() => []);
    const fresh = Array.isArray(inserted) ? inserted : [];
    const deltas: { country_id: string; week_start: string; kind: string; total: number; tx_count: number }[] = [];
    for (const r of fresh) {
      const w = mondayOf(r.created_at);
      if (String(r.from_country) === countryId) {
        deltas.push({ country_id: countryId, week_start: w, kind: 'transfer_out', total: Number(r.money) || 0, tx_count: 1 });
      }
      if (String(r.to_country) === countryId) {
        deltas.push({ country_id: countryId, week_start: w, kind: 'transfer_in', total: Number(r.money) || 0, tx_count: 1 });
      }
    }
    await addWeeklyFlow(creds, deltas);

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
    console.error('[CF Transfers Ingest Error]', err);
    return Response.json({ success: false, error: 'Gagal ingest transfer' }, { status: 502, headers });
  }
};
