import { getSupabaseCreds } from '../_shared/supabase';

const ALLOWED_ORIGINS = [
  'https://test-companion.pages.dev',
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
  const countryId = url.searchParams.get('countryId') || '6813b6d546e731854c7ac829';
  const env = (context as any)?.env || {};

  const creds = getSupabaseCreds(env);
  if (!creds) {
    return Response.json({ success: false, error: 'Database error' }, { status: 500, headers });
  }

  const auth = {
    apikey: creds.key,
    Authorization: `Bearer ${creds.key}`,
    'Content-Type': 'application/json',
  };

  try {
    // 1. Rate pajak negara
    let taxIncome = 0;
    let taxSelfWork = 0;
    try {
      const cRes = await fetch(
        `${creds.url}/rest/v1/countries?country_id=eq.${countryId}&select=tax_income,tax_selfwork`,
        { headers: auth }
      );
      if (cRes.ok) {
        const rows: any[] = await cRes.json();
        taxIncome = (Number(rows[0]?.tax_income) || 0) / 100;
        taxSelfWork = (Number(rows[0]?.tax_selfwork) || 0) / 100;
      }
    } catch {
      /* abaikan */
    }

    // 2. Agregasi di Postgres (RPC) — hindari batas 1000 baris PostgREST.
    const rpcRes = await fetch(`${creds.url}/rest/v1/rpc/state_wage_tax_summary`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ p_country: countryId }),
    });

    if (!rpcRes.ok) {
      const errText = (await rpcRes.text().catch(() => '')).slice(0, 300);
      return Response.json(
        {
          success: false,
          error: `RPC state_wage_tax_summary gagal (jalankan income_tax_schema.sql): ${errText}`,
        },
        { status: 500, headers }
      );
    }

    const rows: any[] = await rpcRes.json();
    const s = rows[0] || {};
    const wageBase = Number(s.wage_base) || 0;
    const selfWorkBase = Number(s.selfwork_base) || 0;
    const foreignWage = Number(s.foreign_wage) || 0;

    const incomeTaxEstimate = wageBase * taxIncome + selfWorkBase * taxSelfWork;
    const foreignEstimate = foreignWage * 0.3 * taxIncome;

    return Response.json(
      {
        success: true,
        data: {
          countryId,
          incomeTaxes: {
            estimate: Math.round(incomeTaxEstimate),
            actual: null,
            wageBase: Math.round(wageBase),
            selfWorkBase: Math.round(selfWorkBase),
            rate: Math.round(taxIncome * 1000) / 10,
            selfWorkRate: Math.round(taxSelfWork * 1000) / 10,
          },
          foreignCitizenWork: {
            estimate: Math.round(foreignEstimate),
            actual: null,
            workers: Number(s.foreign_count) || 0,
          },
          coverage: {
            factoriesCount: Number(s.factories_count) || 0,
            daysCollected: Number(s.days_collected) || 0,
            firstDate: '2026-10-01',
          },
          updatedAt: new Date().toISOString(),
        },
      },
      { headers }
    );
  } catch (err: any) {
    return Response.json({ success: false, error: err.message }, { status: 500, headers });
  }
};
