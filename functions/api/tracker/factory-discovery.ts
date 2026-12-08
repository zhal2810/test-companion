import { callApi2OrCommunity } from '../_shared/api2';
import { getSupabaseCreds, sbSelect, sbUpsert } from '../_shared/supabase';

const ALLOWED_ORIGINS = [
  'https://www.warera-companion.web.id',
  'http://localhost:5173',
  'http://localhost:3000',
];

function getCorsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') || '';
  const allowOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-API-Key',
  };
}

export const onRequestOptions: PagesFunction = async ({ request }) =>
  new Response(null, { status: 204, headers: getCorsHeaders(request) });

export async function onRequest(context: any): Promise<Response> {
  const headers = getCorsHeaders(context.request);
  const creds = getSupabaseCreds(context.env);
  if (!creds) {
    return Response.json({ success: false, error: 'Database context tidak tersedia' }, { status: 500, headers });
  }

  const url = new URL(context.request.url);
  const maxPages = Math.max(1, Math.min(2000, Number(url.searchParams.get('pages')) || 200));
  const cursorIn = url.searchParams.get('cursor') || null;

  let cursor: string | null = cursorIn;
  let pages = 0;
  let scanned = 0;
  const found: string[] = [];

  while (pages < maxPages) {
    const input: Record<string, any> = {};
    if (cursor) input.cursor = cursor;
    const json = await callApi2OrCommunity('company.getCompanies', input, context.env);
    if (!json) break;
    const data = json?.result?.data || {};
    const items: string[] = Array.isArray(data.items) ? data.items : [];
    pages++;
    scanned += items.length;
    found.push(...items);
    cursor = data.nextCursor || null;
    if (!cursor) break;
    await new Promise((r) => setTimeout(r, 120));
  }

  let inserted = 0;
  const unique = Array.from(new Set(found));
  if (unique.length > 0) {
    const newIds: string[] = [];
    for (let i = 0; i < unique.length; i += 200) {
      const chunk = unique.slice(i, i + 200);
      const existing = await sbSelect(
        creds,
        'factories',
        `select=factory_id&factory_id=in.(${chunk.join(',')})`
      ).catch(() => []);
      const have = new Set(existing.map((r: any) => String(r.factory_id)));
      for (const id of chunk) if (!have.has(id)) newIds.push(id);
    }
    const snapshotDate = new Date().toISOString().slice(0, 10);
    const nowIso = new Date().toISOString();
    const rows = newIds.map((factory_id) => ({
      factory_id,
      owner_id: '',
      snapshot_date: snapshotDate,
      updated_at: nowIso,
    }));
    for (let i = 0; i < rows.length; i += 500) {
      await sbUpsert(creds, 'factories', rows.slice(i, i + 500), 'factory_id').catch(() => null);
      inserted += Math.min(500, rows.length - i);
    }
  }

  return Response.json(
    {
      success: true,
      data: {
        pages,
        scanned,
        found: unique.length,
        inserted,
        nextCursor: cursor,
      },
    },
    { headers }
  );
}
