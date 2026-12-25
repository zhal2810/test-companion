// update-company-estimate.ts
// Update dim_company_estimate dengan data per frame (production) dari factories table.
// Memperbaiki estimasi production_per_point jika data factory tersedia.
// Jalankan: tsx scripts/update-company-estimate.ts

import { dbSelect, dbUpsert, getTableCreds } from './functions/api/_shared/db.ts';

const BASE_URL = 'http://127.0.0.1:3002/rest/v1';
const SERVICE_KEY = process.env.SUPABASE_BIGDATA_SERVICE_KEY || '';

async function fetchFactories(): Promise<any[]> {
  const creds = getTableCreds(undefined, 'factories');
  if (!creds) {
    throw new Error('Missing database credentials for factories');
  }
  const query = 'select=company_id,item_code,production,worker_count,cap&order=company_id,item_code';
  const rows = await dbSelect(creds, 'factories', query);
  return rows;
}

async function updateCompanyEstimate() {
  let count = 0;
  let updated = 0;
  const factories = await fetchFactories();

  for (const factory of factories) {
    const companyId = String(factory.company_id);
    const itemCode = String(factory.item_code || '');
    const production = Number(factory.production) || 0;
    const workerCount = Number(factory.worker_count) || 0;
    const cap = Number(factory.cap) || 0;

    if (cap === 0) continue; // tidak ada cap, skip

    // Compute production per point = total production / cap
    const prodPerPoint = production > 0 ? production / cap : 0;

    const rows = [
      {
        company_id: companyId,
        item_code: itemCode,
        production_per_point: prodPerPoint,
        // Update production jika diizinkan (opsional)
        // production,
        updated_at: new Date().toISOString(),
      },
    ];

    const creds = getTableCreds(undefined, 'dim_company_estimate');
    if (!creds) continue;

    await dbUpsert(creds, 'dim_company_estimate', rows, 'company_id');
    updated++;

    count++;
  }

  console.log(`Updated ${updated} company estimates from ${count} factories.`);
}

updateCompanyEstimate()
  .then(() => {
    console.log('Done.');
    process.exit(0);
  })
  .catch((err) => {
    console.error('Error:', err);
    process.exit(1);
  });
