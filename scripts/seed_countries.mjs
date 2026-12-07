import { createAPIClient } from '@wareraprojects/api';

const BASE = 'http://127.0.0.1:3000';
const SPACING_MS = 700; // ~85 req/min, di bawah limit 100/min
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const client = createAPIClient();
const all = await client.country.getAllCountries();
console.log(`countries from WarEra: ${all.length}`);

let ok = 0, fail = 0;
const failed = [];
for (let i = 0; i < all.length; i++) {
  const id = all[i]._id;
  try {
    const r = await fetch(`${BASE}/api/tracker/country-refresh?countryId=${id}`, {
      signal: AbortSignal.timeout(20000),
    });
    const j = await r.json().catch(() => null);
    if (r.ok && j?.success) ok++;
    else { fail++; failed.push({ id, status: r.status }); }
  } catch (e) {
    fail++; failed.push({ id, error: String(e?.message || e) });
  }
  if ((i + 1) % 20 === 0) console.log(`progress ${i + 1}/${all.length} ok=${ok} fail=${fail}`);
  await sleep(SPACING_MS);
}
console.log(`DONE ok=${ok} fail=${fail}`);
if (failed.length) console.log('failed:', JSON.stringify(failed.slice(0, 20)));
