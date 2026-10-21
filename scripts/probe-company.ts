import 'dotenv/config';
const TOKEN = process.env.OWNER_API_TOKEN || '';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36';
const ID = process.argv[2] || '6ad72e016c40525bff76ad37';

async function main() {
  for (const base of ['https://api2.warera.io', 'https://api4.warera.io']) {
    const h: Record<string, string> = { 'Content-Type': 'application/json', 'User-Agent': UA };
    if (TOKEN) h['X-API-Key'] = TOKEN;
    try {
      const r = await fetch(`${base}/trpc/company.getById`, {
        method: 'POST', headers: h, body: JSON.stringify({ companyId: ID }),
      });
      const txt = await r.text();
      console.log(base, '->', r.status, txt.slice(0, 300));
    } catch (e: any) {
      console.log(base, '-> ERR', e?.message);
    }
  }
}
main();
