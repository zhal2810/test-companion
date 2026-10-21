// scripts/snapshot-countries.ts
// Salin isi tabel countries saat ini -> country_snapshots (1 row/negara).
// Idempoten: snapshot hari ini (UTC) dihapus dulu sebelum insert.
// Jalankan harian: npx tsx scripts/snapshot-countries.ts
import 'dotenv/config';

const SB_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SB_KEY = process.env.SUPABASE_SERVICE_KEY || '';
if (!SB_URL || !SB_KEY) {
  console.error('SUPABASE_URL / SUPABASE_SERVICE_KEY belum di-set (.env)');
  process.exit(1);
}

const H = {
  apikey: SB_KEY,
  Authorization: `Bearer ${SB_KEY}`,
  'Content-Type': 'application/json',
};

async function main() {
  const nowIso = new Date().toISOString();
  const todayStart = nowIso.slice(0, 10) + 'T00:00:00.000Z';

  const res = await fetch(
    `${SB_URL}/rest/v1/countries?select=country_id,country_wealth,current_population,active_population,average_development,specialized_item,production_bonus&limit=250`,
    { headers: H },
  );
  if (!res.ok) throw new Error(`baca countries gagal: ${res.status}`);
  const countries: any = await res.json();
  if (!Array.isArray(countries) || countries.length === 0) {
    console.log('countries kosong, snapshot dibatalkan');
    return;
  }

  // Hapus snapshot hari ini dulu (idempoten bila dijalankan 2x sehari).
  await fetch(
    `${SB_URL}/rest/v1/country_snapshots?captured_at=gte.${encodeURIComponent(todayStart)}`,
    { method: 'DELETE', headers: H },
  ).catch(() => null);

  const rows = countries
    .filter((c: any) => c?.country_id)
    .map((c: any) => ({
      country_id: String(c.country_id),
      captured_at: nowIso,
      wealth: c.country_wealth ?? null,
      current_population: c.current_population ?? null,
      active_population: c.active_population ?? null,
      average_development: c.average_development ?? null,
      specialized_item: c.specialized_item ?? null,
      production_bonus: c.production_bonus ?? null,
    }));

  let inserted = 0;
  for (let i = 0; i < rows.length; i += 200) {
    const r = await fetch(`${SB_URL}/rest/v1/country_snapshots`, {
      method: 'POST',
      headers: { ...H, Prefer: 'return=minimal' },
      body: JSON.stringify(rows.slice(i, i + 200)),
    });
    if (!r.ok) throw new Error(`insert gagal: ${r.status} ${(await r.text()).slice(0, 200)}`);
    inserted += Math.min(200, rows.length - i);
  }
  console.log(`snapshot ok: ${inserted} negara @ ${nowIso}`);

  // Simpan riwayat 7 hari saja (pembanding UI memakai window 7 hari).
  const RETENTION_DAYS = 7;
  const cutoff = new Date(Date.now() - RETENTION_DAYS * 86400000).toISOString();
  const del = await fetch(
    `${SB_URL}/rest/v1/country_snapshots?captured_at=lt.${encodeURIComponent(cutoff)}`,
    { method: 'DELETE', headers: H },
  ).catch(() => null);
  console.log(`prune > ${RETENTION_DAYS} hari: ${del?.ok ? 'ok' : 'gagal'}`);
}

main().catch((e) => {
  console.error('FATAL', e?.message || e);
  process.exit(1);
});
