import 'dotenv/config';
const TOKEN = process.env.OWNER_API_TOKEN || '';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36';
const IDS = process.argv.slice(2);
if (IDS.length === 0) IDS.push('6ad7934893a881f75292c8a7');

async function one(id: string) {
  const h: Record<string, string> = { 'Content-Type': 'application/json', 'User-Agent': UA };
  if (TOKEN) h['X-API-Key'] = TOKEN;
  const r = await fetch('https://api2.warera.io/trpc/company.getById', {
    method: 'POST', headers: h, body: JSON.stringify({ companyId: id }),
  });
  const t = await r.text();
  return `${r.status} ${t.slice(0, 90)}`;
}

async function main() {
  const start = Date.now();
  const results = await Promise.all(IDS.map((id, i) => new Promise<string>(async (res) => {
    await new Promise((r) => setTimeout(r, i * 80));
    try { res(await one(id)); } catch (e: any) { res('ERR ' + e?.message); }
  })));
  results.forEach((r, i) => console.log(IDS[i], '->', r));
  console.log('durasi', Date.now() - start, 'ms');
}
main();
