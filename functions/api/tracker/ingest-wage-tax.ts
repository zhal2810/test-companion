// functions/api/tracker/ingest-wage-tax.ts
// Ingest wage tax stats (income, manager, employee) ke Supabase.
import { getSupabaseCreds, sbUpsertNew } from '../_shared/supabase';
import { callApi2OrCommunity } from '../_shared/api2';
import { mondayOf } from '../_shared/flow';

export const onRequestGet: PagesFunction = async (context) => {
  const env = (context as any)?.env || {};
  const countryId = '6813b6d546e731854c7ac829'; // Default Indonesia
  const creds = getSupabaseCreds(env);
  if (!creds) return Response.json({ success: false, error: 'Database error' }, { status: 500 });

  try {
    // 1. Fetch data dari API game
    const countryRes = await callApi2OrCommunity('country.getCountryById', { countryId }, env, 8000);
    const countryData = countryRes?.result?.data ?? countryRes;
    
    // 2. Kalkulasi estimasi (mirip state-wage-tax.ts)
    const empTax = Number(countryData?.income?.employeeIncomeTax || 0) / 100;
    const mgrTax = Number(countryData?.income?.managerIncomeTax || 0) / 100;
    
    // Asumsi: wage base bisa didapat dari summary atau estimasi kasar
    // Untuk ingest berkala, sebaiknya ambil dari aggregate table atau RPC
    const wageBase = 1000000; // Contoh nilai, harus disesuaikan dengan data riil
    const incomeTaxEstimate = wageBase * 0.7 * empTax;
    const managerEstimate = wageBase * 0.2 * mgrTax;
    const employeeEstimate = wageBase * 0.1 * empTax; // Bot/Employee

    // 3. Simpan ke Supabase
    const nowIso = new Date().toISOString();
    await sbUpsertNew(creds, 'wage_tax', [{
      country_id: countryId,
      week_start: mondayOf(new Date()),
      tax: incomeTaxEstimate,
      manager_tax: managerEstimate,
      employee_tax: employeeEstimate,
      updated_at: nowIso
    }], 'country_id,week_start');

    return Response.json({ success: true, message: 'Wage tax ingested' });
  } catch (err: any) {
    return Response.json({ success: false, error: err.message }, { status: 500 });
  }
};
