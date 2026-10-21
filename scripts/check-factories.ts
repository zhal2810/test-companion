import 'dotenv/config';
const U = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const K = process.env.SUPABASE_SERVICE_KEY || '';
const H = { apikey: K, Authorization: `Bearer ${K}` };

async function main() {
  const mode = process.argv[2] || 'check';
  if (mode === 'truncate') {
    const r = await fetch(`${U}/rest/v1/factories?owner_id=neq.${''}`, {
      method: 'DELETE',
      headers: { ...H, Prefer: 'return=representation' },
    });
    console.log('delete status', r.status);
    if (!r.ok) console.log(await r.text());
  }
  const c = await fetch(`${U}/rest/v1/factories?select=owner_id`, { headers: { ...H, Prefer: 'count=exact' } });
  console.log('total rows:', c.headers.get('content-range'));
  const s = await fetch(`${U}/rest/v1/factories?select=owner_id,factory_id&limit=3`, { headers: H });
  console.log('sample:', await s.text());
}
main();
