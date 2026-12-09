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
import { batchGetUsers } from '../_shared/batchUsers';
import { getSupabaseCreds, sbSelect, sbUpsert, sbUpsertNew } from '../_shared/supabase';
import { mondayOf } from '../_shared/flow';

const ALLOWED_ORIGINS = [
  'https://www.warera-companion.web.id',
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

interface WarEvent {
  at: string;
  region: string;
  bounty: number;
  contract: number;
  total: number;
}
interface WarItem {
  region: string;
  bounty: number;
  contract: number;
  total: number;
  at: string;
  timeLabel: string;
  count: number;
  lastAt: string;
}
interface WarDay {
  date: string;
  total: number;
  count: number;
  items: WarItem[];
}
interface WarWeek {
  weekStart: string;
  total: number;
  count: number;
  daysMap: Map<string, WarDay>;
}

function buildWarWeeks(events: WarEvent[]) {
  const days = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  const mons = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const byKey = new Map<string, WarWeek>();
  let totalBounty = 0;
  let totalContract = 0;
  let totalCount = 0;
  for (const e of events) {
    const t = new Date(e.at);
    if (Number.isNaN(t.getTime())) continue;
    const d = t.getUTCDate();
    const m = t.getUTCMonth() + 1;
    const y = t.getUTCFullYear();
    const mon = mondayOf(t.toISOString());
    let wk = byKey.get(mon);
    if (!wk) {
      wk = { weekStart: mon, total: 0, count: 0, daysMap: new Map<string, WarDay>() };
      byKey.set(mon, wk);
    }
    const dk = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    let day = wk.daysMap.get(dk);
    if (!day) {
      day = { date: dk, total: 0, count: 0, items: [] };
      wk.daysMap.set(dk, day);
    }
    const hb = t.getUTCHours();
    const mb = t.getUTCMinutes();
    // Group by region within same day
    const existing = day.items.find(it => it.region === e.region);
    if (existing) {
      existing.bounty = round2(existing.bounty + e.bounty);
      existing.contract = round2(existing.contract + e.contract);
      existing.total = round2(existing.total + e.bounty + e.contract);
      existing.count += 1;
      if (e.at > existing.at) existing.at = e.at;
      if (e.at > existing.lastAt) existing.lastAt = e.at;
    } else {
      day.items.push({
        region: e.region,
        bounty: round2(e.bounty),
        contract: round2(e.contract),
        total: round2(e.bounty + e.contract),
        at: e.at,
        timeLabel: `${String(hb).padStart(2, '0')}.${String(mb).padStart(2, '0')}`,
        count: 1,
        lastAt: e.at,
      });
    }
    day.total += e.bounty + e.contract;
    day.count += 1;
    wk.total += e.bounty + e.contract;
    wk.count += 1;
    totalBounty += e.bounty;
    totalContract += e.contract;
    totalCount += 1;
  }
  const weeks = Array.from(byKey.values())
    .sort((a, b) => b.weekStart.localeCompare(a.weekStart))
    .map((w) => {
      const daysArr = Array.from(w.daysMap.values())
        .sort((a, b) => b.date.localeCompare(a.date))
        .map((d) => {
          const dt = new Date(`${d.date}T12:00:00Z`);
          const label = `${days[dt.getUTCDay()]}, ${dt.getUTCDate()} ${mons[dt.getUTCMonth()]}`;
          return {
            label,
            total: round2(d.total),
            count: d.count,
            items: d.items.slice().sort((x, y) => y.at.localeCompare(x.at)),
          };
        });
      const ws = new Date(`${w.weekStart}T12:00:00Z`);
      const we = new Date(ws.getTime() + 6 * 86400000);
      const wlabel = `${ws.getUTCDate()} ${mons[ws.getUTCMonth()]}–${we.getUTCDate()} ${mons[we.getUTCMonth()]}`;
      return { label: wlabel, total: round2(w.total), count: w.count, days: daysArr };
    });
  return {
    total: round2(totalBounty + totalContract),
    bounty: round2(totalBounty),
    contract: round2(totalContract),
    count: totalCount,
    weeks,
  };
}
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
    const [countryJson, regionsJson, gameJson, pricesJson, diploJson, govJson, battlesJson] = await Promise.all([
      callCommunity('country.getCountryById', { countryId }, 8000),
      callCommunity('region.getRegionsObject', {}, 15000),
      callCommunity('gameConfig.getGameConfig', {}, 8000).catch(() => null),
      callCommunity('itemTrading.getPrices', {}, 6000).catch(() => null),
      callCommunity('countryDiplomacy.getByCountry', { countryId }, 8000).catch(() => null),
      callCommunity('government.getByCountryId', { countryId }, 8000).catch(() => null),
      callCommunity('battle.getBattles', { limit: 100, isActive: false, countryId }, 8000).catch(() => null),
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

    // Pengeluaran perang sejak `from` = bounty (battle_bounty) + kontrak
    // mercenary (mercenary_contracts), dikelompokkan per region yang
    // dipertarungkan. Region di-resolve dari battle.getBattles (battle selesai)
    // + battle.getById (battle yang masih aktif / tidak ada di list).
    const battleRegion = new Map<string, string>();
    for (const bt of (battlesJson?.result?.data?.items || [])) {
      const rid = String(bt?.defender?.region || bt?.attacker?.region || '');
      if (!rid) continue;
      battleRegion.set(String(bt?._id || ''), String(regionsObj[rid]?.name || regionsObj[rid]?.code || ''));
    }
    const resolveBattleRegion = (battleId: string): string => {
      const cached = battleRegion.get(battleId);
      return cached === undefined ? '' : cached;
    };
    const warEvents: Array<{ at: string; region: string; bounty: number; contract: number; total: number }> = [];
    if (creds) {
      // a) Bounty
      try {
        const wrows: any[] = await sbSelect(
          creds,
          'battle_bounty',
          `country_id=eq.${countryId}&ended_at=gte.${fromParam}T00:00:00.000Z&select=battle_id,bounty,ended_at&order=ended_at.desc&limit=500`,
        );
        for (const r of wrows) {
          const b = toNumber(r.bounty);
          const at = String(r.ended_at || '');
          const reg = resolveBattleRegion(String(r.battle_id || '')) || 'Region tak diketahui';
          if (b > 0 || at) warEvents.push({ at, region: reg, bounty: b, contract: 0, total: b });
        }
      } catch {
        // abaikan
      }
      // b) Contract
      try {
        const crows: any[] = await sbSelect(
          creds,
          'mercenary_contracts',
          `for_country=eq.${countryId}&created_at=gte.${fromParam}T00:00:00.000Z&select=battle_id,payout,created_at&limit=1000`,
        );
        const missing = new Set<string>();
        for (const r of crows) {
          const bid = String(r.battle_id || '');
          if (bid && !battleRegion.has(bid)) missing.add(bid);
        }
        const missIds = Array.from(missing).slice(0, 80);
        const resolved = await Promise.all(
          missIds.map((id) => callCommunity('battle.getById', { battleId: id }, 6000).catch(() => null)),
        );
        missIds.forEach((id, i) => {
          const d = resolved[i]?.result?.data;
          const rid = String(d?.defender?.region || d?.attacker?.region || '');
          battleRegion.set(id, rid ? String(regionsObj[rid]?.name || regionsObj[rid]?.code || '') : '');
        });
        for (const r of crows) {
          const p = toNumber(r.payout);
          const at = String(r.created_at || '');
          const reg = resolveBattleRegion(String(r.battle_id || '')) || 'Region tak diketahui';
          if (p > 0 || at) warEvents.push({ at, region: reg, bounty: 0, contract: p, total: p });
        }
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

    // 6) Gaji pemerintahan (government.getByCountryId + gameConfig).
    // Upah harian dibayar dari kas negara, basis = CORE development.
    // Presiden = presidentWagePercent (3%), anggota lain = memberWagePercent (1%).
    // Pos yang kosong tidak menambah biaya.
    const gov = govJson?.result?.data;
    const govCfg = gameJson?.result?.data?.government || {};
    const presidentPct = toNumber(govCfg.presidentWagePercent) || 3;
    const memberPct = toNumber(govCfg.memberWagePercent) || 1;
    const coreDev = toNumber(country.coreDevelopment);
    const govDefs: { role: string; userId: string; percent: number }[] = [
      { role: 'PRESIDENT', userId: String(gov?.president || ''), percent: presidentPct },
      { role: 'VICE_PRESIDENT', userId: String(gov?.vicePresident || ''), percent: memberPct },
      { role: 'MIN_OF_DEFENSE', userId: String(gov?.minOfDefense || ''), percent: memberPct },
      { role: 'MIN_OF_ECONOMY', userId: String(gov?.minOfEconomy || ''), percent: memberPct },
      { role: 'MIN_OF_FOREIGN_AFFAIRS', userId: String(gov?.minOfForeignAffairs || ''), percent: memberPct },
    ];
    const govNames = new Map<string, string>();
    const govIds = govDefs.map((r) => r.userId).filter(Boolean);
    if (govIds.length > 0) {
      try {
        const m = await batchGetUsers(govIds);
        for (const [id, info] of m) govNames.set(id, info.username);
      } catch {
        // tanpa nama -> fallback id pendek
      }
    }
    let govTotal = 0;
    const govRoles = govDefs.map((r) => {
      const wage = r.userId ? round2((coreDev * r.percent) / 100) : 0;
      govTotal += wage;
      return {
        role: r.role,
        userId: r.userId,
        username: r.userId ? govNames.get(r.userId) || r.userId.slice(0, 8) : '',
        percent: r.percent,
        wage,
      };
    });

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
          government: {
            presidentWagePercent: presidentPct,
            memberWagePercent: memberPct,
            coreDevelopment: round2(coreDev),
            total: round2(govTotal),
            roles: govRoles,
          },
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
          war: buildWarWeeks(warEvents),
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
