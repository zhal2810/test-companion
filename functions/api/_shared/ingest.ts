// functions/api/_shared/ingest.ts
// Ingest tiers: fetch api2 via upstream (egress) and write DB cache + typed tables.
// Full raw payload is always persisted in upstream_cache by upstream(); typed upserts
// below only fill columns that actually exist in the schema.
import { upstream, getPostgrestCreds } from './upstream.js';
import { SbCreds, sbSelect, sbUpsert } from './supabase.js';

export type Tier = 'static' | 'paged' | 'stream' | 'ondemand' | 'prune' | 'all';

function env(): Record<string, any> {
  return { ...(process.env as any) };
}

function pg(): SbCreds | null {
  // Fallback chain SUPABASE_* -> SUPABASE_CORE_* -> SUPABASE_BIGDATA_*
  // (same as server.ts); see getPostgrestCreds in upstream.ts.
  return getPostgrestCreds(env());
}

function iso(days = 0): string {
  return new Date(Date.now() - days * 86400_000).toISOString();
}

function resultData(json: any): any {
  return json?.result?.data ?? json?.data ?? json?.result;
}

function asArray(d: any): any[] {
  if (Array.isArray(d)) return d;
  if (d && typeof d === 'object') {
    for (const k of [
      'items', 'rows', 'countries', 'regions', 'alliances', 'parties', 'mus',
      'companies', 'tournaments', 'events', 'transactions', 'orders', 'battles',
      'auctions', 'articles', 'offers', 'users',
    ]) {
      if (Array.isArray(d[k])) return d[k];
    }
  }
  return [];
}

async function upsert(table: string, rows: any[], conflict: string): Promise<number> {
  const valid = rows.filter(Boolean);
  if (!valid.length) return 0;
  const creds = pg();
  if (!creds) return 0;
  try {
    await sbUpsert(creds, table, valid, conflict);
    return valid.length;
  } catch (e: any) {
    console.warn(`[ingest] upsert ${table} failed: ${e?.message || e}`);
    return 0;
  }
}

async function insertRows(table: string, rows: any[]): Promise<number> {
  const valid = rows.filter(Boolean);
  if (!valid.length) return 0;
  const creds = pg();
  if (!creds) return 0;
  try {
    const res = await fetch(`${creds.url}/rest/v1/${table}`, {
      method: 'POST',
      headers: {
        apikey: creds.key,
        Authorization: `Bearer ${creds.key}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify(valid),
    });
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      console.warn(`[ingest] insert ${table} ${res.status}: ${t.slice(0, 200)}`);
      return 0;
    }
    return valid.length;
  } catch (e: any) {
    console.warn(`[ingest] insert ${table} failed: ${e?.message || e}`);
    return 0;
  }
}

async function fetchProc(proc: string, input: unknown, ttlSec = 120): Promise<any> {
  const res = await upstream(proc, input, env(), { egress: true, ttlSec, timeoutMs: 15000 });
  return res.data;
}

async function cursorGet(proc: string, scope: string): Promise<{ cursor: string | null; page: number }> {
  const creds = pg();
  if (!creds) return { cursor: null, page: 1 };
  try {
    const rows: any[] = await sbSelect(
      creds,
      'upstream_cursor',
      `procedure=eq.${encodeURIComponent(proc)}&scope=eq.${encodeURIComponent(scope)}&select=cursor,page&limit=1`,
    );
    if (rows?.length) return { cursor: rows[0].cursor ?? null, page: Number(rows[0].page) || 1 };
  } catch {}
  return { cursor: null, page: 1 };
}

async function cursorSet(proc: string, scope: string, cursor: string | null, page: number) {
  const creds = pg();
  if (!creds) return;
  try {
    await sbUpsert(
      creds,
      'upstream_cursor',
      [{ procedure: proc, scope, cursor, page, updated_at: new Date().toISOString() }],
      'procedure,scope',
    );
  } catch {}
}

async function logRun(worker: string, tier: string, proc: string, items: number, ok: boolean, error?: string) {
  const creds = pg();
  if (!creds) return;
  try {
    const res = await fetch(`${creds.url}/rest/v1/ingest_runs`, {
      method: 'POST',
      headers: {
        apikey: creds.key,
        Authorization: `Bearer ${creds.key}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify([{ worker, tier, procedure: proc, items, ok, error: error ?? null }]),
    });
    if (!res.ok) {
      /* ignore */
    }
  } catch {}
}

const STATIC_PROCS = [
  'country.getAllCountries',
  'region.getAll',
  'region.getRegionsObject',
  'map.getMapData',
  'map.getRegionState',
  'map.getCountryShapes',
  'gameConfig.getGameConfig',
  'gameConfig.getDates',
  'gameConfig.getMaxBountyRate',
  'gameStat.getWorldDevelopment',
  'gameStat.getBadgeStats',
  'gameStat.getMilestoneStats',
  'gameStat.getPpMoneyValue',
  'gameStat.getPpMoneyValueByItem',
  'itemTrading.getPrices',
  // upgrade.getMapUpgrades / upgradeConstruction.getMapConstructions removed
  // from this list: explorer marks them deprecated — still answering, but the
  // game client no longer calls them (map upgrades/constructions gone in
  // v0.28.3) and no code path here consumes them.
  'shop.getLastGifts',
  'shop.getSubscribedUsers',
  'shop.getTopGiftGivers',
  'skinStudio.getImageVersions',
  'skinStudio.getHitSounds',
  'seasonalEvent.getOpen',
  'muLeague.getDivisionCounts',
  'article.getPinnedArticles',
];

// Cache-only crawls: typed tables parties/military_units do not exist in
// the schema, so payloads persist raw in upstream_cache only.
// (company.getCompanies is handled separately below: ID-only discovery
// into `factories`, like the old factory-discovery tracker endpoint.)
// NOTE: 'workOffer.getWorkOffersPaginated' and 'sanction.getPaginated' were
// removed from this list — the explorer marks both REMOVED from the API
// (404 "No procedure found": workOffer checked 2026-11-07, sanction
// 2026-11-23 replaced by the karma system). Scheduling them could never
// succeed.
const PAGED_CURSOR_PROCS = [
  'party.getManyPaginated',
  'tournament.getManyPaginated',
  'article.getArticlesPaginated',
  'mercenaryContractAuction.getPaginatedAuctions',
  'ranking.getRankingPage',
  'managerOffer.getManyPaginated',
];

const STREAM_PROCS = [
  'battle.getBattles',
  'transaction.getPaginatedTransactions',
  'event.getEventsPaginated',
  'donation.getManyPaginated',
];

export async function runStatic(): Promise<void> {
  for (const proc of STATIC_PROCS) {
    try {
      const json = await fetchProc(proc, {}, 900);
      const d = resultData(json);
      // Typed upserts only touch columns that exist in the real schema
      // (migration/core_schema.sql + bigdata_schema.sql). Tables parties /
      // companies / military_units / game_config do NOT exist, and several
      // existing tables have no `data` column — those payloads stay raw-only
      // in upstream_cache. Fields absent from the payload are omitted from
      // the row so an upsert never zeroes/nulls a column it didn't fetch.
      if (proc === 'country.getAllCountries') {
        const rows = asArray(d).map((c: any) => {
          const id = String(c.countryId ?? c.id ?? c._id ?? '');
          const row: Record<string, any> = {
            country_id: id,
            name: String(c.name ?? c.code ?? id),
            updated_at: new Date().toISOString(),
          };
          const num = (key: string, ...vals: any[]) => {
            const v = vals.find((x) => x != null && x !== '');
            if (v != null && Number.isFinite(Number(v))) row[key] = Number(v);
          };
          const str = (key: string, ...vals: any[]) => {
            const v = vals.find((x) => x != null && x !== '');
            if (v != null) row[key] = String(v);
          };
          num('current_population', c.currentPopulation, c.current_population);
          num('average_development', c.averageDevelopment, c.average_development);
          num('core_development', c.coreDevelopment, c.core_development);
          num('current_development', c.currentDevelopment, c.current_development);
          num('money', c.money, c.countryWealth, c.country_wealth);
          num('income_tax', c.incomeTax, c.income_tax);
          num('market_tax', c.marketTax, c.market_tax);
          num('manager_tax', c.managerTax, c.manager_tax);
          num('total_income', c.totalIncome, c.total_income);
          num('active_population', c.activePopulation, c.active_population);
          str('code', c.code);
          str('gov_type', c.govType, c.gov_type);
          str('alliance_id', c.allianceId, c.alliance_id);
          str('ruling_party', c.rulingParty, c.ruling_party);
          return row;
        }).filter((r: any) => r.country_id);
        await upsert('countries', rows, 'country_id');
      } else if (proc === 'region.getAll' || proc === 'region.getRegionsObject') {
        const rows = asArray(d).map((r: any) => {
          const id = String(r.regionId ?? r.id ?? r._id ?? '');
          const name = String(r.name ?? r.regionName ?? r.code ?? id);
          const row: Record<string, any> = {
            region_id: id,
            region_name: name,
            name,
            updated_at: new Date().toISOString(),
          };
          const num = (key: string, ...vals: any[]) => {
            const v = vals.find((x) => x != null && x !== '');
            if (v != null && Number.isFinite(Number(v))) row[key] = Number(v);
          };
          const str = (key: string, ...vals: any[]) => {
            const v = vals.find((x) => x != null && x !== '');
            if (v != null) row[key] = String(v);
          };
          str('code', r.code);
          str('country_id', r.countryId, r.country_id, r.country);
          str('deposit_type', r.depositType, r.deposit_type);
          num('development', r.development);
          num('base_development', r.baseDevelopment, r.base_development);
          num('deposit_bonus_percent', r.depositBonusPercent, r.deposit_bonus_percent);
          num('current_population', r.currentPopulation, r.current_population);
          num('lvl_base', r.lvlBase, r.lvl_base);
          num('lvl_bunker', r.lvlBunker, r.lvl_bunker);
          num('lvl_pacification_center', r.lvlPacificationCenter, r.lvl_pacification_center);
          if (r.hasActiveBattle != null || r.has_active_battle != null) {
            row.has_active_battle = Boolean(r.hasActiveBattle ?? r.has_active_battle);
          }
          return row;
        }).filter((r: any) => r.region_id);
        await upsert('regions', rows, 'region_id');
      } else if (proc === 'itemTrading.getPrices') {
        const map = d?.prices ?? d;
        if (map && typeof map === 'object' && !Array.isArray(map)) {
          const rows = Object.entries(map).map(([item_code, price]: any) => {
            const row: Record<string, any> = {
              item_code,
              price: Number(typeof price === 'object' ? price?.price ?? price?.value : price) || 0,
              updated_at: new Date().toISOString(),
            };
            const chg = typeof price === 'object' ? price?.change24h ?? price?.change_24h : null;
            if (chg != null && Number.isFinite(Number(chg))) row.change_24h = Number(chg);
            return row;
          });
          await upsert('market_prices', rows, 'item_code');
        }
      }
      await logRun('ingest-static', 'static', proc, asArray(d).length, true);
    } catch (e: any) {
      await logRun('ingest-static', 'static', proc, 0, false, String(e?.message || e));
    }
  }
}

async function crawlCursor(proc: string, scope: string, makeInput: (cursor: string | null, page: number) => any, maxPages: number): Promise<number> {
  const state = await cursorGet(proc, scope);
  let cursor = state.cursor;
  let page = state.page;
  let items = 0;
  for (let p = 0; p < maxPages; p++) {
    const input = makeInput(cursor, page);
    const json = await fetchProc(proc, input, 3600);
    const raw = resultData(json);
    const rows = asArray(raw);
    if (!rows.length) break;
    items += rows.length;
    const next = raw?.nextCursor ?? raw?.cursor ?? json?.result?.nextCursor ?? null;
    if (input && typeof input === 'object' && 'page' in input) page += 1;
    await cursorSet(proc, scope, next, page);
    if (!next) break;
    cursor = next;
  }
  return items;
}

export async function runPaged(maxPages = 5): Promise<void> {
  // Cursor-based collections
  for (const proc of PAGED_CURSOR_PROCS) {
    try {
      const pageBased = proc === 'alliance.getManyPaginated' || proc === 'mercenaryContractAuction.getPaginatedAuctions';
      const items = await crawlCursor(
        proc,
        'all',
        (cursor, page) => (pageBased ? { page, limit: 100 } : { limit: 100, cursor }),
        maxPages,
      );
      await logRun('ingest-paged', 'paged', proc, items, true);
    } catch (e: any) {
      await logRun('ingest-paged', 'paged', proc, 0, false, String(e?.message || e));
    }
  }

  // Alliances (page-based) — fill known columns only
  try {
    let items = 0;
    const state = await cursorGet('alliance.getManyPaginated', 'all');
    let page = state.page;
    for (let p = 0; p < maxPages; p++) {
      const json = await fetchProc('alliance.getManyPaginated', { page, limit: 100 }, 3600);
      const rows = asArray(resultData(json));
      if (!rows.length) break;
      const mapped = rows.map((a: any) => {
        const id = String(a.allianceId ?? a.id ?? a._id ?? '');
        const row: Record<string, any> = {
          alliance_id: id,
          name: String(a.name ?? id),
          updated_at: new Date().toISOString(),
        };
        if (a.avatarUrl != null && a.avatarUrl !== '') row.avatar_url = String(a.avatarUrl);
        if (Array.isArray(a.members)) row.members = a.members;
        return row;
      }).filter((r: any) => r.alliance_id);
      items += await upsert('alliances', mapped, 'alliance_id');
      page += 1;
      if (rows.length < 100) break;
    }
    await cursorSet('alliance.getManyPaginated', 'all', null, page);
    await logRun('ingest-paged', 'paged', 'alliance.getManyPaginated', items, true);
  } catch (e: any) {
    await logRun('ingest-paged', 'paged', 'alliance.getManyPaginated', 0, false, String(e?.message || e));
  }

  // Companies discovery (ID-only): company.getCompanies without userId
  // returns company IDs. Insert only IDs not yet in `factories` (detail
  // region/owner/item stays with factory-map-ingest / ondemand getById).
  try {
    const creds = pg();
    if (creds) {
      const state = await cursorGet('company.getCompanies', 'all');
      let cursor = state.cursor;
      let page = state.page;
      const found = new Set<string>();
      for (let p = 0; p < maxPages; p++) {
        const json = await fetchProc('company.getCompanies', { limit: 100, cursor }, 3600);
        const raw = resultData(json);
        const rows = asArray(raw);
        if (!rows.length) break;
        for (const r of rows) {
          const id = typeof r === 'string'
            ? r
            : String(r?.companyId ?? r?.factoryId ?? r?.id ?? r?._id ?? '');
          if (id) found.add(id);
        }
        const next = raw?.nextCursor ?? raw?.cursor ?? json?.result?.nextCursor ?? null;
        page += 1;
        await cursorSet('company.getCompanies', 'all', next, page);
        if (!next) break;
        cursor = next;
      }
      let inserted = 0;
      const ids = [...found];
      if (ids.length) {
        const newIds: string[] = [];
        for (let i = 0; i < ids.length; i += 200) {
          const chunk = ids.slice(i, i + 200);
          let have = new Set<string>();
          try {
            const existing: any[] = await sbSelect(
              creds,
              'factories',
              `select=factory_id&factory_id=in.(${chunk.join(',')})`,
            );
            have = new Set((existing || []).map((r: any) => String(r.factory_id)));
          } catch { /* treat all as new; PK upsert still dedupes */ }
          for (const id of chunk) if (!have.has(id)) newIds.push(id);
        }
        const nowIso = new Date().toISOString();
        const rows = newIds.map((factory_id) => ({
          factory_id,
          owner_id: '',
          snapshot_date: nowIso.slice(0, 10),
          updated_at: nowIso,
        }));
        for (let i = 0; i < rows.length; i += 500) {
          inserted += await upsert('factories', rows.slice(i, i + 500), 'factory_id');
        }
      }
      await logRun('ingest-paged', 'paged', 'company.getCompanies', inserted, true);
    }
  } catch (e: any) {
    await logRun('ingest-paged', 'paged', 'company.getCompanies', 0, false, String(e?.message || e));
  }

  // Users by country (ID + country only): store user_id -> country_id in
  // `country_players`. Add-only per the old census semantics: the census
  // endpoint is known to miss some long-time citizens, so rows are never
  // deleted when a user disappears from a later census page.
  try {
    const creds = pg();
    if (creds) {
      const countries: any[] = await sbSelect(creds, 'countries', 'select=country_id&limit=500');
      let items = 0;
      for (const c of countries || []) {
        const cid = String(c.country_id || '');
        if (!cid) continue;
        const state = await cursorGet('user.getUsersByCountry', cid);
        let cursor = state.cursor;
        let page = state.page;
        const ids = new Set<string>();
        for (let p = 0; p < maxPages; p++) {
          const json = await fetchProc('user.getUsersByCountry', { countryId: cid, limit: 100, cursor }, 3600);
          const raw = resultData(json);
          const rows = asArray(raw);
          if (!rows.length) break;
          for (const r of rows) {
            const id = typeof r === 'string'
              ? r
              : String(r?.userId ?? r?.id ?? r?._id ?? '');
            if (id) ids.add(id);
          }
          const next = raw?.nextCursor ?? raw?.cursor ?? json?.result?.nextCursor ?? null;
          page += 1;
          await cursorSet('user.getUsersByCountry', cid, next, page);
          if (!next) break;
          cursor = next;
        }
        if (!ids.size) continue;
        const nowIso = new Date().toISOString();
        const rows = [...ids].map((user_id) => ({
          user_id,
          country_id: cid,
          source: 'census',
          snapshot_date: nowIso.slice(0, 10),
          updated_at: nowIso,
        }));
        items += await upsert('country_players', rows, 'user_id');
      }
      await logRun('ingest-paged', 'paged', 'user.getUsersByCountry', items, true);
    }
  } catch (e: any) {
    await logRun('ingest-paged', 'paged', 'user.getUsersByCountry', 0, false, String(e?.message || e));
  }

  // Per-country details (cache warming): one call per country per procedure.
  // Payloads persist raw in upstream_cache; typed mapping stays with the
  // existing routes (country-refresh / state-costs read through upstream).
  try {
    const creds = pg();
    if (creds) {
      const countries: any[] = await sbSelect(creds, 'countries', 'select=country_id&limit=500');
      const procs: { proc: string; ttl: number }[] = [
        { proc: 'country.getCountryById', ttl: 300 },
        { proc: 'government.getByCountryId', ttl: 300 },
        { proc: 'countryDiplomacy.getByCountry', ttl: 300 },
        { proc: 'country.getStrategicResourceBonuses', ttl: 900 },
      ];
      const okCount: Record<string, number> = Object.fromEntries(procs.map((p) => [p.proc, 0]));
      for (const c of countries || []) {
        const cid = String(c.country_id || '');
        if (!cid) continue;
        for (const { proc, ttl } of procs) {
          try {
            const json = await fetchProc(proc, { countryId: cid }, ttl);
            if (resultData(json) != null) okCount[proc] += 1;
          } catch { /* one country failing must not abort the loop */ }
          await new Promise((r) => setTimeout(r, 25));
        }
      }
      for (const { proc } of procs) {
        await logRun('ingest-paged', 'paged', proc, okCount[proc], okCount[proc] > 0);
      }
    }
  } catch (e: any) {
    await logRun('ingest-paged', 'paged', 'country.getCountryById', 0, false, String(e?.message || e));
  }

  // Per-alliance details (cache warming): detail + strategic bonuses for
  // every alliance already known in the `alliances` table.
  try {
    const creds = pg();
    if (creds) {
      const alliances: any[] = await sbSelect(creds, 'alliances', 'select=alliance_id&limit=500');
      const procs: { proc: string; ttl: number }[] = [
        { proc: 'alliance.getById', ttl: 1800 },
        { proc: 'alliance.getStrategicResourceBonuses', ttl: 3600 },
      ];
      const okCount: Record<string, number> = Object.fromEntries(procs.map((p) => [p.proc, 0]));
      for (const a of alliances || []) {
        const aid = String(a.alliance_id || '');
        if (!aid) continue;
        for (const { proc, ttl } of procs) {
          try {
            const json = await fetchProc(proc, { allianceId: aid }, ttl);
            if (resultData(json) != null) okCount[proc] += 1;
          } catch { /* one alliance failing must not abort the loop */ }
          await new Promise((r) => setTimeout(r, 25));
        }
      }
      for (const { proc } of procs) {
        await logRun('ingest-paged', 'paged', proc, okCount[proc], okCount[proc] > 0);
      }
    }
  } catch (e: any) {
    await logRun('ingest-paged', 'paged', 'alliance.getById', 0, false, String(e?.message || e));
  }
}

export async function runStream(maxPages = 3): Promise<void> {
  for (const proc of STREAM_PROCS) {
    try {
      const scope = 'all';
      const state = await cursorGet(proc, scope);
      let cursor = state.cursor;
      const page = state.page;
      let items = 0;
      for (let p = 0; p < maxPages; p++) {
        const input: any = { limit: 100, cursor };
        if (proc === 'battle.getBattles') input.isActive = true;
        const json = await fetchProc(proc, input, 60);
        const raw = resultData(json);
        const rows = asArray(raw);
        if (!rows.length) break;
        const now = new Date().toISOString();
        if (proc === 'battle.getBattles') {
          items += await insertRows('battle_history', rows.map((r: any) => ({ battle_id: String(r.battleId ?? r.id ?? r._id ?? ''), payload: r, captured_at: now })));
        } else if (proc === 'event.getEventsPaginated') {
          items += await insertRows('event_history', rows.map((r: any) => ({ event_id: String(r.eventId ?? r.id ?? r._id ?? ''), payload: r, captured_at: now })));
        } else if (proc === 'transaction.getPaginatedTransactions') {
          items += await insertRows('txn_history', rows.map((r: any) => ({ tx_id: String(r.txId ?? r._id ?? r.id ?? ''), item_code: r.itemCode ?? null, tx_type: r.transactionType ?? null, payload: r, captured_at: now })));
        } else if (proc === 'donation.getManyPaginated') {
          items += await insertRows('donation_history', rows.map((r: any) => ({ donation_id: String(r.donationId ?? r.id ?? r._id ?? ''), payload: r, captured_at: now })));
        }
        cursor = raw?.nextCursor ?? raw?.cursor ?? json?.result?.nextCursor ?? null;
        await cursorSet(proc, scope, cursor, page);
        if (!cursor) break;
      }
      await logRun('ingest-stream', 'stream', proc, items, true);
    } catch (e: any) {
      await logRun('ingest-stream', 'stream', proc, 0, false, String(e?.message || e));
    }
  }
}

const ONDEMAND_PROCS: Record<string, { proc: string; key: string }> = {
  user: { proc: 'user.getUserById', key: 'userId' },
  company: { proc: 'company.getById', key: 'companyId' },
  battle: { proc: 'battle.getById', key: 'battleId' },
  war: { proc: 'war.getById', key: 'warId' },
  round: { proc: 'round.getById', key: 'roundId' },
  article: { proc: 'article.getArticleById', key: 'articleId' },
  poll: { proc: 'poll.getPoll', key: 'pollId' },
  election: { proc: 'election.getElection', key: 'electionId' },
  itemOffer: { proc: 'itemOffer.getById', key: 'itemOfferId' },
  // workOffer.getById removed: procedure REMOVED from API (404, checked
  // 2026-11-07) — a watchlist entry for it could only ever fail.
  subGiftDrop: { proc: 'subGiftDrop.getView', key: 'dropId' },
  tournamentTeam: { proc: 'tournamentTeam.getById', key: 'tournamentTeamId' },
};

export async function runOnDemand(maxItems = 100): Promise<void> {
  const creds = pg();
  if (!creds) return;
  const rows: any[] = await sbSelect(
    creds,
    'ingest_watchlist',
    `status=eq.pending&order=requested_at.asc&limit=${maxItems}`,
  );
  for (const row of rows || []) {
    const def = ONDEMAND_PROCS[String(row.entity_type)];
    const nextAttempts = Number(row.attempts || 0) + 1;
    if (!def) {
      await sbUpsert(
        creds,
        'ingest_watchlist',
        [{ entity_type: row.entity_type, entity_id: row.entity_id, status: 'failed', attempts: nextAttempts, last_attempt: new Date().toISOString(), last_error: 'unknown_entity_type' }],
        'entity_type,entity_id',
      );
      continue;
    }
    if (Number(row.attempts || 0) >= 5) {
      await sbUpsert(
        creds,
        'ingest_watchlist',
        [{ entity_type: row.entity_type, entity_id: row.entity_id, status: 'failed', attempts: nextAttempts, last_attempt: new Date().toISOString(), last_error: 'max_attempts' }],
        'entity_type,entity_id',
      );
      continue;
    }
    try {
      const json = await fetchProc(def.proc, { [def.key]: row.entity_id }, 1800);
      // Typed fill for users: batchGetUsers reads `user_profiles`, so warming
      // upstream_cache alone never resolves names/avatars (UI fell back to
      // truncated IDs). Upsert the profile fields the payload actually has.
      if (String(row.entity_type) === 'user') {
        const u: any = resultData(json);
        const username = u?.username || u?.name;
        if (username) {
          const str = (...vals: any[]): string | undefined => {
            for (const v of vals) {
              if (typeof v === 'string' && v !== '') return v;
              if (typeof v === 'number') return String(v);
            }
            return undefined;
          };
          const num = (...vals: any[]): number | undefined => {
            for (const v of vals) {
              if (v != null && v !== '' && Number.isFinite(Number(v))) return Number(v);
            }
            return undefined;
          };
          const profile: Record<string, any> = {
            user_id: String(row.entity_id),
            username: String(username),
            updated_at: new Date().toISOString(),
          };
          const countryId = str(u.countryId, u.country_id, u.country);
          if (countryId) profile.country_id = countryId;
          const avatarUrl = str(u.avatarUrl, u.avatar);
          if (avatarUrl) profile.avatar_url = avatarUrl;
          const level = num(u.level);
          if (level != null) profile.level = level;
          const prestige = num(u.prestigeLevel, u.prestige_level);
          if (prestige != null) profile.prestige_level = prestige;
          const rank = num(u.militaryRank, u.military_rank);
          if (rank != null) profile.military_rank = rank;
          const damages = num(u.damagesCount, u.damages_count);
          if (damages != null) profile.damages_count = damages;
          await upsert('user_profiles', [profile], 'user_id');
        }
      }
      await sbUpsert(
        creds,
        'ingest_watchlist',
        [{ entity_type: row.entity_type, entity_id: row.entity_id, status: 'done', attempts: nextAttempts, last_attempt: new Date().toISOString(), last_error: null }],
        'entity_type,entity_id',
      );
    } catch (e: any) {
      await sbUpsert(
        creds,
        'ingest_watchlist',
        [{ entity_type: row.entity_type, entity_id: row.entity_id, status: 'failed', attempts: nextAttempts, last_attempt: new Date().toISOString(), last_error: String(e?.message || e) }],
        'entity_type,entity_id',
      );
    }
  }
}

export async function enqueueWatchlist(items: { entity_type: string; entity_id: string }[]) {
  const creds = pg();
  if (!creds || !items.length) return;
  try {
    const res = await fetch(`${creds.url}/rest/v1/ingest_watchlist?on_conflict=entity_type,entity_id`, {
      method: 'POST',
      headers: {
        apikey: creds.key,
        Authorization: `Bearer ${creds.key}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      // Reset existing rows to pending so done/failed entries are reprocessed.
      body: JSON.stringify(items.map((it) => ({ ...it, status: 'pending' }))),
    });
    if (!res.ok) { /* ignore */ }
  } catch {}
}

export async function runPrune(days = 90): Promise<void> {
  const creds = pg();
  if (!creds) return;
  const cutoff = iso(days);
  for (const t of ['battle_history', 'event_history', 'txn_history', 'donation_history']) {
    try {
      await fetch(`${creds.url}/rest/v1/${t}?captured_at=lt.${encodeURIComponent(cutoff)}`, {
        method: 'DELETE',
        headers: { apikey: creds.key, Authorization: `Bearer ${creds.key}`, Prefer: 'return=minimal' },
      });
    } catch {}
  }
}

export async function runTier(tier: Tier): Promise<void> {
  if (tier === 'static' || tier === 'all') await runStatic();
  if (tier === 'paged' || tier === 'all') await runPaged();
  if (tier === 'stream' || tier === 'all') await runStream();
  if (tier === 'ondemand' || tier === 'all') await runOnDemand();
  if (tier === 'prune' || tier === 'all') await runPrune();
}
