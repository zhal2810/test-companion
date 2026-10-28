import { getSupabaseCreds } from '../_shared/supabase';
import { callApi2OrCommunity } from '../_shared/api2';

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
    // 1. Ambil rate pajak terbaru dari API game (country.getCountryById)
    //    Struktur baru: income.employeeIncomeTax / income.managerIncomeTax
    let taxIncome = 0;
    let taxRateSource = 'db';
    try {
      const countryRes = await callApi2OrCommunity('country.getCountryById', { countryId }, env, 8000);
      const countryData = countryRes?.result?.data ?? countryRes?.data ?? countryRes;
      if (countryData) {
        // Prioritaskan employeeIncomeTax dari income object (struktur baru)
        const empTax = countryData?.income?.employeeIncomeTax;
        if (typeof empTax === 'number') {
          taxIncome = empTax / 100;
          taxRateSource = 'api-income';
        } else if (countryData?.taxes?.income != null) {
          taxIncome = Number(countryData.taxes.income) / 100;
          taxRateSource = 'api-taxes';
        }
      }
    } catch {
      /* fallback ke DB */
    }

    // Fallback ke Supabase jika API gagal
    if (taxIncome === 0) {
      try {
        const cRes = await fetch(
          `${creds.url}/rest/v1/countries?country_id=eq.${countryId}&select=tax_income`,
          { headers: auth }
        );
        if (cRes.ok) {
          const rows: any[] = await cRes.json();
          taxIncome = (Number(rows[0]?.tax_income) || 0) / 100;
          taxRateSource = 'db';
        }
      } catch {
        /* abaikan */
      }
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
    const foreignWage = Number(s.foreign_wage) || 0;

    // 70% dari wage ke negara lokasi pabrik (Income Taxes), 30% pool pekerja asing
    const incomeTaxEstimate = wageBase * 0.7 * taxIncome;
    const foreignEstimate = wageBase * 0.3 * taxIncome;

    return Response.json(
      {
        success: true,
        data: {
          countryId,
          incomeTaxes: {
            estimate: Math.round(incomeTaxEstimate),
            actual: null,
            wageBase: Math.round(wageBase),
            rate: Math.round(taxIncome * 1000) / 10,
            rateSource: taxRateSource,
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
