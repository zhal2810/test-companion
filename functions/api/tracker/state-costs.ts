// functions/api/tracker/state-costs.ts
// Cloudflare Pages Function: biaya negara (oil + paper) per countryId.
//
// A) OIL per region Indonesia (dari region.getRegionsObject, 1 call):
//    oil/jam = max(min[level], pct[level] x avgDev negara), bila status active.
//    pct bunker/base/PC = 4/8/16/32/64%, min = 1/2/5/10/25.
//    (Wiki + screenshot: "% of country Development".)
// B) PAPER upkeep treaty harian (rumus terkalibrasi 11 Okt 2026):
//    - aliansi  = avgDev + 0.5 x (allianceAvgDev / members)        -> 464
//    - enemy   = floor(avgDev/10) x fidelity x 2                   -> 820
//    - pact    = floor(avgDev/10) x 5 x nPact x 0.5                -> 1742.5
// C) Kalkulator harga aksi live: battle orders (base x citizens factor),
//    laws (base gameConfig x avgDev/10).
// D) Belanja paper aktual dari event (law-spend, sejak `from`, default 1 Okt):
//    disimpan ke Supabase (dedupe event_id), chunked via cursor seperti biasa.
//
// GET /api/tracker/state-costs?countryId=&from=2026-10-01&cursor=&pages=15
import { callCommunity } from '../_shared/community';
import { getSupabaseCreds, sbSelect, sbUpsert, sbUpsertNew } from '../_shared/supabase';

const ALLOWED_ORIGINS = [
  'https://test-companion.pages.dev',
  'http://localhost:5173',
  'http://localhost:3000',
];

const DEFAULT_COUNTRY_ID = '6813b6d546e731854c7ac829'; // Indonesia
const DEFAULT_FROM = '2026-10-01';
const DEFAULT_PAGES = 15;
const MAX_PAGES = 30;
const FIDELITY_DEFAULT = 10; // flag: sumber live fidelity belum pasti
const OIL_PCT: Record<number, number> = { 1: 0.04, 2: 0.08, 3: 0.16, 4: 0.32, 5: 0.64 };
const OIL_MIN: Record<number, number> = { 1: 1, 2: 2, 3: 5, 4: 10, 5: 25 };
const OIL_TYPES = ['bunker', 'base', 'pacificationCenter'];
const ORDER_BASE = { low: 5, medium: 10, high: 20 };
// Event -> law paper (hanya yang ber-paper; sisanya disembunyikan).
const LAW_EVENT_KINDS = new Set([
  'defensivePactFormed',
  'warDeclared',
  'countryMoneyTransfer',
  'newPresident',
]);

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

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export const onRequestOptions: PagesFunction = async ({ request }) =>
  new Response(null, { status: 204, headers: getCorsHeaders(request) });

export const onRequestGet: PagesFunction = async (context) => {
  const { request } = context;
  const headers = getCorsHeaders(request);
  const url = new URL(request.url);
  const countryId = url.searchParams.get('countryId') || DEFAULT_COUNTRY_ID;
  const fromParam = url.searchParams.get('from') || DEFAULT_FROM;
  const fromMs = /^\d{4}-\d{2}-\d{2}$/.test(fromParam)
    ? new Date(`${fromParam}T00:00:00.000Z`).getTime()
    : new Date(`${DEFAULT_FROM}T00:00:00.000Z`).getTime();
  const pages = Math.max(1, Math.min(MAX_PAGES, Number(url.searchParams.get('pages')) || DEFAULT_PAGES));
  let cursor: string | null = url.searchParams.get('cursor') || null;

  const creds = getSupabaseCreds((context as any)?.env || {});

  try {
    const nowIso = new Date().toISOString();

    // 1) Country + alliance + regions + gameConfig(law) + oil price (paralel).
    const [countryJson, regionsJson, gameJson, pricesJson, diploJson] = await Promise.all([
      callCommunity('country.getCountryById', { countryId }, 8000),
      callCommunity('region.getRegionsObject', {}, 15000),
      callCommunity('gameConfig.getGameConfig', {}, 8000).catch(() => null),
      callCommunity('itemTrading.getPrices', {}, 6000).catch(() => null),
      callCommunity('countryDiplomacy.getByCountry', { countryId }, 8000).catch(() => null),
    ]);
    const country = countryJson?.result?.data;
    if (!country) {
      return Response.json({ success: false, error: 'Country tidak ditemukan' }, { status: 502, headers });
    }
    const avgDev = toNumber(country.averageDevelopment);
    const activePop = toNumber(country.currentPopulation) || toNumber(country.rankings?.countryActivePopulation?.value);
    const pactIds: string[] = Array.isArray(country.defensivePacts) ? country.defensivePacts : [];
    const enemyId: string = country.enemy || '';
    const allianceId: string = country.allianceId || '';
    // Himpunan "ally" untuk fee transfer: allies[] + pact partners + se-aliansi.
    const allySet = new Set<string>();
    if (Array.isArray(country.allies)) for (const a of country.allies) allySet.add(String(a));
    for (const p of pactIds) allySet.add(String(p));

    let allianceAvgDev = 0;
    let allianceMembers = 0;
    let allianceName = '';
    if (allianceId) {
      try {
        const al = await callCommunity('alliance.getById', { allianceId }, 6000);
        const ad = al?.result?.data;
        if (ad) {
          allianceAvgDev = toNumber(ad.averageDevelopment);
          allianceMembers = Array.isArray(ad.memberCountries) ? ad.memberCountries.length : 0;
          allianceName = String(ad.name || '');
          if (Array.isArray(ad.memberCountries)) {
            for (const m of ad.memberCountries) allySet.add(String((m as any)?.country || m));
          }
        }
      } catch {
        // abaikan
      }
    }

    const lawCfg = gameJson?.result?.data?.law || {};
    const lawBase: Record<string, number> = {
      define_enemy_country: toNumber(lawCfg.define_enemy_country?.cost) || 10,
      create_alliance: toNumber(lawCfg.create_alliance?.cost) || 20,
      set_color_scheme: toNumber(lawCfg.set_color_scheme?.cost) || 5,
    };
    const prices = pricesJson?.result?.data ?? {};
    const oilPrice = toNumber(prices?.oil) || toNumber(prices?.Oil) || 0;

    // 2) Region Indonesia + oil per upgrade yang RUNNING.
    // Aturan main (terverifikasi vs Eastern Namibia):
    // - upgradesV2.upgrades = bangunan yang TERBANGUN (status konstruksi).
    // - activeUpgradeLevels = upkeep yang DINYALAKAN (bayar oil) — HANYA ini yang dihitung.
    const regionsObj = regionsJson?.result?.data || {};
    const regions: any[] = [];
    let oilPerHour = 0;
    for (const key of Object.keys(regionsObj)) {
      const r = regionsObj[key];
      if (!r || String(r.country || '') !== countryId) continue;
      const running = r?.activeUpgradeLevels || {};
      const upgrades = r?.upgradesV2?.upgrades || {};
      const upg = { bunker: null as any, base: null as any, pacificationCenter: null as any };
      let regionOil = 0;
      for (const t of OIL_TYPES) {
        const runLevel = toNumber(running[t]);
        const built = upgrades[t];
        const level = toNumber(built?.level);
        const isRunning = runLevel > 0;
        const oil = isRunning ? Math.max(OIL_MIN[runLevel] ?? 0, (OIL_PCT[runLevel] ?? 0) * avgDev) : 0;
        upg[t as keyof typeof upg] = {
          level,
          runLevel,
          status: built?.status || 'none',
          running: isRunning,
          oilPerHour: round2(oil),
        };
        regionOil += oil;
      }
      oilPerHour += regionOil;
      regions.push({
        regionId: String(r._id || key),
        name: String(r.name || r.code || key),
        development: toNumber(r.development),
        upgrades: upg,
        oilPerHour: round2(regionOil),
      });
    }
    regions.sort((a, b) => b.oilPerHour - a.oilPerHour);
    oilPerHour = round2(oilPerHour);

    // 3) Paper upkeep harian.
    // Diplomasi live: fidelity enemy + bonus per pact (pengganti konstanta).
    const diplo = diploJson?.result?.data;
    const enemyFidelity = toNumber(diplo?.swornEnemy?.bonusPercent) || FIDELITY_DEFAULT;
    const enemyDamages = toNumber(diplo?.swornEnemy?.damagesDealt);
    const diploPacts: { partner: string; bonus: number; damages: number }[] = Array.isArray(diplo?.defensivePacts)
      ? diplo.defensivePacts.map((p: any) => ({
          partner: String(p?.partner || ''),
          bonus: toNumber(p?.bonusPercent),
          damages: toNumber(p?.damagesDealt),
        }))
      : [];
    const pactUnit = Math.floor(avgDev / 10);
    const upkeepAlliance = allianceId ? round2(avgDev + 0.5 * (allianceMembers > 0 ? allianceAvgDev / allianceMembers : 0)) : 0;
    const upkeepEnemy = enemyId ? round2(pactUnit * enemyFidelity * 2) : 0;
    const upkeepPacts = round2(pactUnit * 5 * pactIds.length * 0.5);
    const upkeepTotal = round2(upkeepAlliance + upkeepEnemy + upkeepPacts);

    // Nama partner pact (cache 24 jam).
    const pactNames = new Map<string, string>();
    try {
      const cache = caches.default;
      for (const p of diploPacts) {
        if (!p.partner) continue;
        const key = new URL(`https://cache.internal/__tracker_country_name/${p.partner.replace(/[^a-zA-Z0-9_-]/g, '_')}`);
        let nm = '';
        try {
          const hit = await cache.match(key);
          if (hit) nm = String(((await hit.json()) as any)?.name || '');
        } catch { /* miss */ }
        if (!nm) {
          try {
            const cj = await callCommunity('country.getCountryById', { countryId: p.partner }, 5000);
            nm = String(cj?.result?.data?.name || p.partner.slice(0, 6));
            await cache.put(key, new Response(JSON.stringify({ name: nm }), {
              headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400, s-maxage=86400' },
            })).catch(() => null);
          } catch { nm = p.partner.slice(0, 6); }
        }
        pactNames.set(p.partner, nm);
      }
    } catch { /* abaikan */ }

    // 4) Kalkulator harga aksi.
    const citizenFactor = Math.max(1, Math.floor(activePop / 5));
    const orders = {
      low: ORDER_BASE.low * citizenFactor,
      medium: ORDER_BASE.medium * citizenFactor,
      high: ORDER_BASE.high * citizenFactor,
      vsEnemyFactor: 0.5,
    };
    const laws = [
      { key: 'define_enemy_country', label: 'Sworn Enemy', base: lawBase.define_enemy_country, cost: round2((lawBase.define_enemy_country * avgDev) / 10) },
      { key: 'create_alliance', label: 'Create Alliance', base: lawBase.create_alliance, cost: round2((lawBase.create_alliance * avgDev) / 10) },
      { key: 'set_color_scheme', label: 'Set Country Color', base: lawBase.set_color_scheme, cost: round2((lawBase.set_color_scheme * avgDev) / 10) },
      { key: 'propose_pact', label: 'Propose Defensive Pact', base: 10, cost: round2((10 * avgDev) / 10), estimatedBase: true },
      { key: 'transfer_fee', label: 'Transfer Money fee', base: null as number | null, cost: null as number | null, note: '50% ally / 100% eksternal (paper)' },
    ];

    // 5) Belanja aktual dari event (chunked, disimpan ke law_spend).
    const lawEvents: any[] = [];
    let done = false;
    let scanned = 0;
    let newRows = 0;
    // Batas awal = event terbaru tersimpan (delta) atau fromMs (backfill).
    // Force refresh (?) = jalan penuh dari terbaru sampai fromMs (hitung ulang).
    let stopAt = fromMs;
    const forceFull = url.searchParams.has('_');
    if (!forceFull && creds) {
      try {
        const latest: any[] = await sbSelect(
          creds,
          'law_spend',
          `country_id=eq.${countryId}&select=created_at&order=created_at.desc&limit=1`,
        );
        if (latest[0]?.created_at) {
          const lt = new Date(latest[0].created_at).getTime();
          if (lt > stopAt) stopAt = lt - 60000;
        }
      } catch {
        // tabel belum ada -> backfill penuh
      }
    }
    for (let page = 0; page < pages; page++) {
      const input: Record<string, any> = { limit: 100 };
      if (cursor) input.cursor = cursor;
      let json: any = null;
      try {
        json = await callCommunity('event.getEventsPaginated', input, 8000);
      } catch {
        json = null;
      }
      if (!json) break;
      const data = json?.result?.data;
      const items = Array.isArray(data?.items) ? data.items : [];
      if (items.length === 0) {
        if (!data?.nextCursor) done = true;
        else cursor = data.nextCursor;
        if (done) break;
        continue;
      }
      let stopChunk = false;
      for (const ev of items) {
        const t = new Date(ev?.createdAt || 0).getTime();
        if (!Number.isFinite(t)) continue;
        if (t < stopAt) {
          done = true;
          stopChunk = true;
          break;
        }
        scanned++;
        const countries: string[] = Array.isArray(ev?.countries) ? ev.countries.map(String) : [];
        if (!countries.includes(countryId)) continue;
        const type = String(ev?.data?.type || '');
        if (!LAW_EVENT_KINDS.has(type)) continue;
        let paper: number | null = null;
        let coins: number | null = null;
        let detail: Record<string, any> = { eventType: type };
        if (type === 'defensivePactFormed') {
          paper = round2((10 * avgDev) / 10);
        } else if (type === 'warDeclared') {
          const isAttacker = String(ev?.data?.attackerCountry || '') === countryId;
          detail = { ...detail, side: isAttacker ? 'attacker' : 'defender' };
          paper = null; // base Declare War belum diketahui
        } else if (type === 'countryMoneyTransfer') {
          // Konvensi: countries[0] = pengirim (terverifikasi kasus ID->Laos).
          // Fee paper hanya bila kita yang kirim: 50% ke ally (allies/pact/se-aliansi), 100% eksternal.
          const money = toNumber(ev?.data?.money);
          const sender = countries[0] || '';
          const other = countries.find((c) => c !== countryId) || '';
          if (sender === countryId) {
            const feeRate = allySet.has(other) ? 0.5 : 1;
            paper = round2(money * feeRate);
            detail = { ...detail, money, direction: 'out', feeRate, to: other };
          } else {
            continue; // kita penerima -> tidak ada biaya, jangan simpan
          }
        } else if (type === 'newPresident') {
          coins = 20;
        }
        lawEvents.push({
          event_id: String(ev?._id || ''),
          country_id: countryId,
          kind: type,
          paper,
          coins,
          detail,
          created_at: new Date(t).toISOString(),
          inserted_at: nowIso,
        });
      }
      if (stopChunk) break;
      cursor = data?.nextCursor || null;
      if (!cursor) {
        done = true;
        break;
      }
    }
    if (creds && lawEvents.length > 0) {
      // Merge (bukan ignore) supaya paper yang dihitung ulang menimpa baris lama.
      const inserted: any[] = await sbUpsert(creds, 'law_spend', lawEvents, 'event_id').catch(() => []);
      newRows = (inserted || []).length;
    } else if (creds && done) {
      // Tandai selesai via baris penjaga? Cukup mengandalkan stopAt berikutnya.
    }

    // Baca agregat belanja aktual dari tabel (sumber kebenaran UI).
    let spendRows: any[] = [];
    if (creds) {
      spendRows = await sbSelect(
        creds,
        'law_spend',
        `country_id=eq.${countryId}&created_at=gte.${fromParam}T00:00:00.000Z&select=kind,paper,coins,created_at,detail&order=created_at.desc&limit=500`,
      ).catch(() => []);
    }
    // Total order paper sejak `from` (untuk total keseluruhan).
    let ordersTotal = 0;
    let ordersCount = 0;
    if (creds) {
      try {
        const orows: any[] = await sbSelect(
          creds,
          'battle_orders',
          `country_id=eq.${countryId}&first_seen_at=gte.${fromParam}T00:00:00.000Z&select=paper&limit=500`,
        );
        for (const r of orows) {
          ordersTotal += toNumber(r.paper);
          ordersCount++;
        }
        ordersTotal = round2(ordersTotal);
      } catch {
        // abaikan
      }
    }
    let spendPaper = 0;
    let spendCoins = 0;
    const spendByKind: Record<string, { count: number; paper: number; coins: number }> = {};
    for (const r of spendRows) {
      const p = toNumber(r.paper);
      const c = toNumber(r.coins);
      spendPaper += p;
      spendCoins += c;
      const k = String(r.kind);
      if (!spendByKind[k]) spendByKind[k] = { count: 0, paper: 0, coins: 0 };
      spendByKind[k].count++;
      spendByKind[k].paper += p;
      spendByKind[k].coins += c;
    }

    return Response.json(
      {
        success: true,
        data: {
          countryId,
          from: fromParam,
          fetchedAt: nowIso,
          inputs: {
            averageDevelopment: avgDev,
            activePopulation: activePop,
            citizenFactor,
            pactCount: pactIds.length,
            enemyId,
            allianceId,
            allianceName,
            allianceAvgDev: round2(allianceAvgDev),
            allianceMembers,
            oilPrice: round2(oilPrice),
          },
          oil: {
            perHour: oilPerHour,
            perDay: round2(oilPerHour * 24),
            goldPerDay: round2(oilPerHour * 24 * oilPrice),
            regions,
          },
          upkeep: {
            alliance: upkeepAlliance,
            enemy: upkeepEnemy,
            enemyDamages,
            fidelity: enemyFidelity,
            fidelityLive: !!diplo?.swornEnemy,
            pacts: upkeepPacts,
            pactUnit,
            pactDetail: diploPacts.map((p) => ({
              partnerId: p.partner,
              partnerName: pactNames.get(p.partner) || p.partner.slice(0, 6),
              bonus: p.bonus,
              damages: p.damages,
            })),
            total: upkeepTotal,
          },
          calculator: { orders, laws },
          spend: {
            paper: round2(spendPaper),
            coins: round2(spendCoins),
            byKind: spendByKind,
            ordersPaper: ordersTotal,
            ordersCount,
            events: spendRows.slice(0, 60).map((r: any) => ({
              kind: r.kind,
              paper: r.paper,
              coins: r.coins,
              at: r.created_at,
              detail: r.detail,
            })),
          },
          ingest: { done, nextCursor: done ? null : cursor, scanned, newRows },
        },
      },
      { headers },
    );
  } catch (err: any) {
    console.error('[CF State Costs Error]', err);
    return Response.json({ success: false, error: 'Gagal mengambil biaya negara' }, { status: 502, headers });
  }
};
