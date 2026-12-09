// functions/api/tracker/battle-orders.ts
// Cloudflare Pages Function: snapshot battle aktif -> catat country orders.
//
// Sumber: realmarijn /api/gevechten/battles (bukan community proxy):
// per battle: attacker/defender {country_id, order_details [{country_id,
// priority "5%"/"10%"/"15%"}]}. Priority -> base paper 5/10/20.
// Paper order negara X = base x max(1, floor(activePopX / 5)) x (0.5 bila
// target = sworn enemy X; hanya dihitung akurat untuk negara yang di-track).
// Order yang terlihat dicatat SEKALI (PK battle_id+country_id) ke battle_orders.
import { callCommunity } from '../_shared/community';
import { getSupabaseCreds, sbSelect, sbUpsertNew } from '../_shared/supabase';

const ALLOWED_ORIGINS = [
  'https://www.warera-companion.web.id',
  'http://localhost:5173',
  'http://localhost:3000',
];

const DEFAULT_COUNTRY_ID = '6813b6d546e731854c7ac829'; // Indonesia
const GEVECHTEN_URL = 'https://warera.realmarijn.nl/api/gevechten/battles';

function getCorsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') || '';
  const allowOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-API-Key',
  };
}

function toNumber(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function baseFromPriority(priority: string): number {
  const p = parseFloat(String(priority || ''));
  if (p >= 15) return 20;
  if (p >= 10) return 10;
  if (p >= 5) return 5;
  return 5;
}

async function countryName(cache: Cache, waitUntil: any, cid: string): Promise<string> {
  if (!cid) return '';
  const key = new URL(`https://cache.internal/__tracker_country_name/${cid.replace(/[^a-zA-Z0-9_-]/g, '_')}`);
  try {
    const hit = await cache.match(key);
    if (hit) {
      const j = (await hit.json()) as any;
      if (j?.name) return String(j.name);
    }
  } catch {
    // miss
  }
  try {
    const cj = await callCommunity('country.getCountryById', { countryId: cid }, 5000);
    const name = String(cj?.result?.data?.name || '');
    if (name) {
      const p = cache.put(
        key,
        new Response(JSON.stringify({ name }), {
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400, s-maxage=86400' },
        }),
      );
      if (waitUntil) waitUntil(p);
      else await p;
      return name;
    }
  } catch {
    // abaikan
  }
  return cid.slice(0, 6);
}

export const onRequestOptions: PagesFunction = async ({ request }) =>
  new Response(null, { status: 204, headers: getCorsHeaders(request) });

export const onRequestGet: PagesFunction = async (context) => {
  const { request } = context;
  const headers = getCorsHeaders(request);
  const url = new URL(request.url);
  const countryId = url.searchParams.get('countryId') || DEFAULT_COUNTRY_ID;

  const creds = getSupabaseCreds((context as any)?.env || {});
  if (!creds) {
    return Response.json(
      { success: false, error: 'Supabase belum dikonfigurasi (SUPABASE_URL / SUPABASE_SERVICE_KEY)' },
      { status: 500, headers },
    );
  }

  try {
    const cache = caches.default;
    const waitUntil = (context as any)?.waitUntil;
    const nowIso = new Date().toISOString();

    // Input live: brauchbare country (factor + enemy) + daftar battle aktif.
    const [countryJson, gevRes] = await Promise.all([
      callCommunity('country.getCountryById', { countryId }, 8000),
      fetch(GEVECHTEN_URL, { headers: { Accept: 'application/json' } }).then((r) => {
        if (!r.ok) throw new Error(`gevechten ${r.status}`);
        return r.json();
      }),
    ]);
    const country = countryJson?.result?.data;
    if (!country) {
      return Response.json({ success: false, error: 'Country tidak ditemukan' }, { status: 502, headers });
    }
    const activePop = toNumber(country.currentPopulation) || toNumber(country.rankings?.countryActivePopulation?.value);
    const factor = Math.max(1, Math.floor(activePop / 5));
    const enemyId = String(country.enemy || '');
    const pactIds: string[] = Array.isArray(country.defensivePacts) ? country.defensivePacts.map(String) : [];
    const battles: any[] = Array.isArray((gevRes as any)?.battles) ? (gevRes as any).battles : [];

    // Region -> pemilik (untuk deteksi bela pact partner).
    let regionOwner = new Map<string, string>();
    try {
      const rj = await callCommunity('region.getRegionsObject', {}, 8000);
      const robj = rj?.result?.data || {};
      for (const k of Object.keys(robj)) {
        const rid = String(robj[k]?._id || k);
        if (robj[k]?.country) regionOwner.set(rid, String(robj[k].country));
      }
    } catch {
      // abaikan — tanpa peta region, diskon pact-support dilewati
    }

    const sightings: Record<string, any>[] = [];
    for (const b of battles) {
      const battleId = String(b?.id || '');
      if (!battleId) continue;
      const regionId = String(b?.region_id || '');
      for (const side of ['attacker', 'defender'] as const) {
        const s = b?.[side] || {};
        const vsCountryId = String((side === 'attacker' ? b?.defender : b?.attacker)?.country_id || '');
        // Dukung pact partner = order di sisi defender + region milik pact partner.
        const defendsPactPartner =
          side === 'defender' &&
          (!!regionOwner.get(regionId) && pactIds.includes(regionOwner.get(regionId)!));
        const details = Array.isArray(s.order_details) ? s.order_details : [];
        for (const od of details) {
          const oc = String(od?.country_id || '');
          if (!oc) continue;
          // Fokus negara yang di-track (hemat baris; negara lain tetap bisa via countryId lain).
          if (oc !== countryId) continue;
          const base = baseFromPriority(String(od?.priority || ''));
          const vsEnemy = !!enemyId && vsCountryId === enemyId;
          const discount = vsEnemy || defendsPactPartner ? 0.5 : 1;
          sightings.push({
            battle_id: battleId,
            country_id: oc,
            side,
            priority: String(od?.priority || ''),
            paper: base * factor * discount,
            discount_reason: vsEnemy ? 'vs-enemy' : defendsPactPartner ? 'pact-support' : '',
            vs_country_id: vsCountryId,
            region_name: String(b?.region_name || ''),
            first_seen_at: nowIso,
          });
        }
      }
    }

    const inserted = await sbUpsertNew(creds, 'battle_orders', sightings, 'battle_id,country_id').catch(() => []);

    // Baca kembali order negara ini (untuk UI) + nama lawan.
    const rows: any[] = await sbSelect(
      creds,
      'battle_orders',
      `country_id=eq.${countryId}&select=battle_id,side,priority,paper,discount_reason,region_name,vs_country_id,first_seen_at&order=first_seen_at.desc&limit=200`,
    ).catch(() => []);
    const vsIds = [...new Set(rows.map((r: any) => String(r.vs_country_id || '')).filter(Boolean))];
    const vsNames = new Map<string, string>();
    for (const id of vsIds) vsNames.set(id, await countryName(cache, waitUntil, id));
    const ownName = await countryName(cache, waitUntil, countryId);

    return Response.json(
      {
        success: true,
        data: {
          countryId,
          fetchedAt: nowIso,
          battlesActive: battles.length,
          citizenFactor: factor,
          countryName: ownName,
          newSightings: (inserted || []).length,
          orders: rows.map((r: any) => ({
            battleId: r.battle_id,
            side: r.side,
            priority: r.priority,
            paper: toNumber(r.paper),
            discountReason: String(r.discount_reason || ''),
            region: r.region_name,
            vsCountryId: r.vs_country_id,
            vsCountryName: vsNames.get(String(r.vs_country_id)) || String(r.vs_country_id || '').slice(0, 6),
            at: r.first_seen_at,
          })),
        },
      },
      { headers },
    );
  } catch (err: any) {
    console.error('[CF Battle Orders Error]', err);
    return Response.json({ success: false, error: 'Gagal mengambil battle orders' }, { status: 502, headers });
  }
};
