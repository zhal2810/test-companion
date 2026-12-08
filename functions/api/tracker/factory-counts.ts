import { getTableCreds } from '../_shared/supabase';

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

export const onRequestGet: PagesFunction = async (context) => {
  const { request } = context;
  const headers = getCorsHeaders(request);
  const url = new URL(request.url);
  const itemCode = url.searchParams.get('itemCode');
  const env = (context as any)?.env || {};

  const creds = getTableCreds(env, 'factories');
  if (!creds) {
    return Response.json({ success: false, error: 'Database error' }, { status: 500, headers });
  }

  try {
    // Agregasi di Postgres (RPC) — hindari batas 1000 baris PostgREST.
    const rpcHeaders = {
      apikey: creds.key,
      Authorization: `Bearer ${creds.key}`,
      'Content-Type': 'application/json',
    };
    const body = JSON.stringify({ p_item: itemCode || null });

    const [regionRes, countryRes] = await Promise.all([
      fetch(`${creds.url}/rest/v1/rpc/factory_region_counts`, { method: 'POST', headers: rpcHeaders, body }),
      fetch(`${creds.url}/rest/v1/rpc/factory_country_counts`, { method: 'POST', headers: rpcHeaders, body }),
    ]);

    const byRegion: Record<string, number> = {};
    const byCountry: Record<string, number> = {};

    if (regionRes.ok) {
      const rows: any[] = await regionRes.json();
      for (const r of rows || []) {
        if (!r?.region_id) continue;
        byRegion[r.region_id] = Number(r.cnt) || 0;
      }
    }
    if (countryRes.ok) {
      const rows: any[] = await countryRes.json();
      for (const r of rows || []) {
        if (!r?.country_id) continue;
        byCountry[r.country_id] = Number(r.cnt) || 0;
      }
    }

    // Coverage: total pabrik & yang sudah punya region.
    let total = 0;
    let mapped = 0;
    try {
      const allRes = await fetch(`${creds.url}/rest/v1/factories?select=factory_id&limit=1`, {
        headers: {
          apikey: creds.key,
          Authorization: `Bearer ${creds.key}`,
          Prefer: 'count=exact',
          Range: '0-0',
        },
      });
      const range = allRes.headers.get('content-range') || '';
      const m = range.match(/\/(\d+)$/);
      if (m) total = Number(m[1]) || 0;
    } catch {
      /* abaikan */
    }
    mapped = Object.values(byRegion).reduce((a, b) => a + b, 0);

    return Response.json(
      {
        success: regionRes.ok && countryRes.ok,
        data: byCountry,
        byRegion,
        coverage: { total, mapped },
        updatedAt: new Date().toISOString(),
        ...(regionRes.ok && countryRes.ok
          ? {}
          : { error: (await countryRes.text().catch(() => '')).slice(0, 200) }),
      },
      { headers }
    );
  } catch (err: any) {
    return Response.json({ success: false, error: err.message }, { status: 500, headers });
  }
};
