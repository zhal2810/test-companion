import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const TAG = 'TEST_DATA' as const;
const HEX24 = /^[0-9a-f]{24}$/i;

export interface TestCountryRef {
  id: string;
  name: string | null;
  code: string | null;
}

export interface TestCountryResource {
  name: string;
  regions: { id: string; name: string | null }[];
}

export interface TestCountryRanking {
  value: number | null;
  rank: number | null;
  tier: string | null;
}

export interface TestCountryIncome {
  development: number | null;
  strategicResourcesBonus: number | null;
  employeeIncomeTax: number | null;
  managerIncomeTax: number | null;
  govType: number | null;
  total: number | null;
}

export interface TestCountryRow {
  country_id: string;
  name: string;
  code: string | null;
  money: number;
  gov_type: string;
  tax_income: number;
  tax_market: number;
  tax_selfwork: number;
  core_development: number;
  average_development: number;
  current_development: number;
  current_population: number;
  active_population: number;
  active_pop_rank: number;
  total_income: number;
  damage_value: number;
  damage_rank: number;
  damage_tier: string;
  allies_count: number;
  country_wealth: number;
  country_wealth_rank: number | null;
  alliance_id: string | null;
  ruling_party: string | null;
  specialized_item: string | null;
  production_bonus: number | null;
  enemy: string | null;
  defensive_pacts: string[];
  wars_with: string[];
  orgs: string[];
  allies: string[];
  resources: TestCountryResource[];
  rankings: Record<string, TestCountryRanking>;
  income: TestCountryIncome;
  unrest: Record<string, unknown> | null;
  scheme: string | null;
  map_accent: string | null;
  non_aggression_until: string | null;
  captured_at: string;
  raw: Record<string, string>;
}

export interface TestCountryPlayerRow {
  user_id: string;
  country_id: string;
  source: 'roster';
  snapshot_date: string | null;
  updated_at: string;
}

export interface TestMarketPriceRow {
  item_code: string;
  price: number;
  change_24h: number;
  updated_at: string;
}

export interface TestMarketHistoryRow {
  item_code: string;
  day_index: number;
  total_quantity: number;
  total_value: number;
  avg_value: number;
  is_current_day: boolean;
}

export interface TestAllianceMemberRow {
  alliance_id: string;
  country_id: string;
  core_development: number | null;
  average_development: number | null;
  suspended: boolean;
  raw: Record<string, string>;
}

export interface TestAllianceRow {
  alliance_id: string;
  name: string;
  scheme: string | null;
  map_accent: string | null;
  leader: string | null;
  current_development: number | null;
  core_development: number | null;
  average_development: number | null;
  loot_chance: number | null;
  development_percent: number | null;
  created_at: string | null;
  updated_at: string | null;
  members: string[];
  raw: Record<string, string>;
}

export interface TestRegionRow {
  region_id: string;
  name: string;
  code: string | null;
  country_id: string;
  country_code: string | null;
  development: number | null;
  base_development: number | null;
  current_population: number | null;
  population: number | null;
  residents: number | null;
  company_count: number | null;
  employee_count: number | null;
  deposit_type: string | null;
  deposit_bonus_percent: number | null;
  lvl_base: number | null;
  lvl_bunker: number | null;
  lvl_pacification_center: number | null;
  has_active_battle: boolean;
  main_city: string | null;
  biome: string | null;
  climate: string | null;
  resistance: number | null;
  resistance_max: number | null;
  is_capital: boolean;
  is_linked_to_capital: boolean;
  longitude: number | null;
  latitude: number | null;
  neighbors: string[];
  income: TestCountryIncome;
  upgrades_v2: Record<string, unknown> | null;
  last_ownership_change_at: string | null;
  raw: Record<string, string>;
  updated_at: string;
}

export interface TestDataSet {
  countries: TestCountryRow[];
  country_players: TestCountryPlayerRow[];
  market_prices: TestMarketPriceRow[];
  market_history: TestMarketHistoryRow[];
  alliances: TestAllianceRow[];
  alliance_members: TestAllianceMemberRow[];
  regions: TestRegionRow[];
}

export interface TestDataResult {
  success: boolean;
  error: string | null;
  data: TestDataSet | null;
}

function parseCsv(raw: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index];

    if (inQuotes) {
      if (char === '"') {
        if (raw[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (char !== '\r') {
      cell += char;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows.filter((entries) => entries.some((entry) => entry.trim() !== ''));
}

function toRecords(rows: string[][]): Record<string, string>[] {
  if (rows.length === 0) return [];
  const headers = rows[0].map((header) => header.replace(/^\uFEFF/, '').trim());
  return rows.slice(1).map((row) => {
    const record: Record<string, string> = {};
    headers.forEach((header, index) => {
      record[header] = (row[index] ?? '').trim();
    });
    return record;
  });
}

function readRecords(path: string): Record<string, string>[] {
  return toRecords(parseCsv(readFileSync(path, 'utf8')));
}

function toNumber(value: string | undefined): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toNullableNumber(value: string | undefined): number | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function toBoolean(value: string | undefined): boolean {
  const normalized = String(value || '').trim().toLowerCase();
  return normalized === 'true' || normalized === '1';
}

function parseJson<T>(value: string | undefined, fallback: T, context: string): T {
  if (!value || value === '-') return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    console.warn(`[${TAG}] invalid JSON at ${context}`);
    return fallback;
  }
}

function toStringArray(value: string | undefined, context: string): string[] {
  const parsed = parseJson<unknown>(value, [], context);
  if (!Array.isArray(parsed)) return [];
  return parsed.map((item) => String(item)).filter((item) => item.length > 0);
}

function parseRankings(value: string | undefined, context: string): Record<string, TestCountryRanking> {
  const parsed = parseJson<Record<string, unknown>>(value, {}, context);
  const rankings: Record<string, TestCountryRanking> = {};
  for (const [key, raw] of Object.entries(parsed)) {
    if (!raw || typeof raw !== 'object') continue;
    const entry = raw as Record<string, unknown>;
    rankings[key] = {
      value: toNullableNumber(String(entry.value ?? '')),
      rank: toNullableNumber(String(entry.rank ?? '')),
      tier: entry.tier === undefined || entry.tier === null ? null : String(entry.tier),
    };
  }
  return rankings;
}

function parseStrategicResources(value: string | undefined, context: string): { resources: TestCountryResource[]; first: string | null } {
  const parsed = parseJson<{ resources?: Record<string, unknown> }>(value, {}, context);
  const rawResources = parsed.resources && typeof parsed.resources === 'object' ? parsed.resources : {};
  const resources: TestCountryResource[] = [];

  for (const [name, rawIds] of Object.entries(rawResources)) {
    const ids = Array.isArray(rawIds) ? rawIds.map(String).filter((id) => HEX24.test(id)) : [];
    resources.push({ name, regions: ids.map((id) => ({ id, name: null })) });
  }

  return { resources, first: resources[0]?.name ?? null };
}

function parseIncome(record: Record<string, string>): TestCountryIncome {
  return {
    development: toNullableNumber(record.income_development),
    strategicResourcesBonus: toNullableNumber(record.income_strategicResourcesBonus),
    employeeIncomeTax: toNullableNumber(record.income_employeeIncomeTax),
    managerIncomeTax: toNullableNumber(record.income_managerIncomeTax),
    govType: toNullableNumber(record.income_govType),
    total: toNullableNumber(record.income_total),
  };
}

function parseUpgrades(value: string | undefined, context: string): Record<string, unknown> | null {
  const parsed = parseJson<Record<string, unknown>>(value, {}, context);
  return Object.keys(parsed).length > 0 ? parsed : null;
}

function upgradeLevel(upgrades: Record<string, unknown> | null, key: string): number | null {
  if (!upgrades) return null;
  const group = upgrades.upgrades;
  if (!group || typeof group !== 'object') return null;
  const entry = (group as Record<string, unknown>)[key];
  if (!entry || typeof entry !== 'object') return null;
  return toNullableNumber(String((entry as Record<string, unknown>).level ?? ''));
}

function loadRegions(path: string, updatedAt: string): TestRegionRow[] {
  return readRecords(path)
    .filter((record) => HEX24.test(record.regionId || ''))
    .map((record) => {
      const upgrades = parseUpgrades(record.upgradesV2, `regions.${record.regionId}.upgradesV2`);
      const deposit = record.strategicResource && record.strategicResource !== '-' ? record.strategicResource : null;
      return {
        region_id: record.regionId,
        name: record.regionName || record.regionId.slice(0, 8),
        code: record.code || null,
        country_id: record.countryId || '',
        country_code: record.countryCode || null,
        development: toNullableNumber(record.development),
        base_development: toNullableNumber(record.baseDevelopment),
        current_population: toNullableNumber(record.currentPopulation),
        population: toNullableNumber(record.population),
        residents: toNullableNumber(record.residents),
        company_count: toNullableNumber(record.companyCount),
        employee_count: toNullableNumber(record.employeeCount),
        deposit_type: deposit,
        deposit_bonus_percent: null,
        lvl_base: upgradeLevel(upgrades, 'base'),
        lvl_bunker: toNullableNumber(record.bunkerLevel) ?? upgradeLevel(upgrades, 'bunker'),
        lvl_pacification_center: upgradeLevel(upgrades, 'pacificationCenter'),
        has_active_battle: false,
        main_city: record.mainCity || null,
        biome: record.biome || null,
        climate: record.climate || null,
        resistance: toNullableNumber(record.resistance),
        resistance_max: toNullableNumber(record.resistanceMax),
        is_capital: toBoolean(record.isCapital),
        is_linked_to_capital: toBoolean(record.isLinkedToCapital),
        longitude: toNullableNumber(record.longitude),
        latitude: toNullableNumber(record.latitude),
        neighbors: toStringArray(record.neighbors, `regions.${record.regionId}.neighbors`),
        income: parseIncome(record),
        upgrades_v2: upgrades,
        last_ownership_change_at: record.lastOwnershipChangeAt || null,
        raw: record,
        updated_at: updatedAt,
      };
    });
}

function loadAllianceMembers(path: string): TestAllianceMemberRow[] {
  return readRecords(path)
    .filter((record) => HEX24.test(record.allianceId || '') && HEX24.test(record.countryId || ''))
    .map((record) => ({
      alliance_id: record.allianceId,
      country_id: record.countryId,
      core_development: toNullableNumber(record.coreDevelopment),
      average_development: toNullableNumber(record.averageDevelopment),
      suspended: toBoolean(record.suspended),
      raw: record,
    }));
}

function loadAlliances(path: string, members: TestAllianceMemberRow[]): TestAllianceRow[] {
  const memberIds = new Map<string, string[]>();
  for (const member of members) {
    const list = memberIds.get(member.alliance_id);
    if (list) list.push(member.country_id);
    else memberIds.set(member.alliance_id, [member.country_id]);
  }

  return readRecords(path)
    .filter((record) => HEX24.test(record.allianceId || ''))
    .map((record) => ({
      alliance_id: record.allianceId,
      name: record.allianceName || record.allianceId.slice(0, 8),
      scheme: record.scheme || null,
      map_accent: record.mapAccent || null,
      leader: record.leader || null,
      current_development: toNullableNumber(record.currentDevelopment),
      core_development: toNullableNumber(record.coreDevelopment),
      average_development: toNullableNumber(record.averageDevelopment),
      loot_chance: toNullableNumber(record.lootChance),
      development_percent: toNullableNumber(record.developmentPercent),
      created_at: record.createdAt || null,
      updated_at: record.updatedAt || null,
      members: memberIds.get(record.allianceId) ?? [],
      raw: record,
    }));
}

function loadCountries(
  path: string,
  capturedAt: string,
  regionsById: Map<string, TestRegionRow>,
  membershipByCountry: Map<string, string>
): TestCountryRow[] {
  return readRecords(path)
    .filter((record) => HEX24.test(record.countryId || ''))
    .map((record) => {
      const countryId = record.countryId;
      const strategic = parseStrategicResources(record.strategicResources, `countries.${countryId}.strategicResources`);
      const resources = strategic.resources.map((resource) => ({
        ...resource,
        regions: resource.regions.map((region) => ({
          id: region.id,
          name: regionsById.get(region.id)?.name ?? null,
        })),
      }));
      const rankings = parseRankings(record.rankings, `countries.${countryId}.rankings`);
      const allianceId = HEX24.test(record.allianceId || '')
        ? record.allianceId
        : membershipByCountry.get(countryId) ?? null;
      const active = rankings.countryActivePopulation;
      const damages = rankings.countryDamages;
      const wealth = rankings.countryWealth;

      return {
        country_id: countryId,
        name: record.countryName || 'Unknown',
        code: record.code || null,
        money: toNumber(record.money),
        gov_type: record.govType || '-',
        tax_income: toNumber(record.taxes_income),
        tax_market: toNumber(record.taxes_market),
        tax_selfwork: toNumber(record.taxes_manager),
        core_development: toNumber(record.coreDevelopment),
        average_development: toNumber(record.averageDevelopment),
        current_development: toNumber(record.currentDevelopment),
        current_population: toNumber(record.currentPopulation),
        active_population: active?.value ?? 0,
        active_pop_rank: active?.rank ?? 0,
        total_income: toNumber(record.income_total),
        damage_value: damages?.value ?? 0,
        damage_rank: damages?.rank ?? 0,
        damage_tier: damages?.tier ?? '',
        allies_count: toStringArray(record.allies, `countries.${countryId}.allies`).length,
        country_wealth: toNumber(record.money),
        country_wealth_rank: wealth?.rank ?? null,
        alliance_id: allianceId,
        ruling_party: record.rulingParty || null,
        specialized_item: strategic.first,
        production_bonus: null,
        enemy: HEX24.test(record.enemy || '') ? record.enemy : null,
        defensive_pacts: toStringArray(record.defensivePacts, `countries.${countryId}.defensivePacts`).filter((id) => HEX24.test(id)),
        wars_with: toStringArray(record.warsWith, `countries.${countryId}.warsWith`).filter((id) => HEX24.test(id)),
        orgs: toStringArray(record.orgs, `countries.${countryId}.orgs`),
        allies: toStringArray(record.allies, `countries.${countryId}.allies`).filter((id) => HEX24.test(id)),
        resources,
        rankings,
        income: parseIncome(record),
        unrest: parseJson<Record<string, unknown> | null>(record.unrest, null, `countries.${countryId}.unrest`),
        scheme: record.scheme || null,
        map_accent: record.mapAccent || null,
        non_aggression_until: record.nonAggressionUntil || null,
        captured_at: record.updatedAt || capturedAt,
        raw: record,
      };
    });
}

function loadCountryPlayers(path: string, snapshotDate: string | null, updatedAt: string): TestCountryPlayerRow[] {
  const map = new Map<string, string>();

  readRecords(path).forEach((record) => {
    const countryId = record.countryId || '';
    const userId = record.userId || '';
    if (!HEX24.test(countryId) || !HEX24.test(userId)) return;
    map.set(userId, countryId);
  });

  return [...map.entries()].map(([userId, countryId]) => ({
    user_id: userId,
    country_id: countryId,
    source: 'roster',
    snapshot_date: snapshotDate,
    updated_at: updatedAt,
  }));
}

function loadMarketPrices(path: string, updatedAt: string): TestMarketPriceRow[] {
  const map = new Map<string, number>();

  readRecords(path).forEach((record) => {
    const itemCode = record['itemCode/Name'] || record.itemCode || '';
    if (!itemCode) return;
    map.set(itemCode, toNumber(record.currentPrice));
  });

  return [...map.entries()].map(([itemCode, price]) => ({
    item_code: itemCode,
    price,
    change_24h: 0,
    updated_at: updatedAt,
  }));
}

function loadMarketHistory(path: string): TestMarketHistoryRow[] {
  return readRecords(path)
    .filter((record) => record.itemCode && Number.isFinite(Number(record.dayIndex)))
    .map((record) => ({
      item_code: record.itemCode,
      day_index: toNumber(record.dayIndex),
      total_quantity: toNumber(record.totalQuantity),
      total_value: toNumber(record.totalValue),
      avg_value: toNumber(record.avgValue),
      is_current_day: toBoolean(record.isCurrentDay),
    }))
    .filter((record) => record.item_code && record.day_index > 0);
}

export function loadTestData(baseDir = process.env.TEST_DATA_DIR || 'test_data'): TestDataResult {
  const directory = resolve(process.cwd(), baseDir);
  const updatedAt = new Date().toISOString();
  const snapshotDate = updatedAt.slice(0, 10);

  try {
    const regions = loadRegions(join(directory, 'all_regions.csv'), updatedAt);
    const regionsById = new Map(regions.map((region) => [region.region_id, region]));
    const allianceMembers = loadAllianceMembers(join(directory, 'alliance_members.csv'));
    const alliances = loadAlliances(join(directory, 'all_alliances.csv'), allianceMembers);
    const membershipByCountry = new Map(
      allianceMembers.map((member) => [member.country_id, member.alliance_id])
    );
    const countries = loadCountries(
      join(directory, 'all_countries.csv'),
      updatedAt,
      regionsById,
      membershipByCountry
    );
    const countryPlayers = loadCountryPlayers(
      join(directory, 'country-byUser.csv'),
      snapshotDate,
      updatedAt
    );
    const marketPrices = loadMarketPrices(
      join(directory, 'market_prices_terbaru.csv'),
      updatedAt
    );
    const marketHistory = loadMarketHistory(
      join(directory, 'item_trading_history_30days.csv')
    );

    if (countries.length === 0) {
      return { success: false, error: `No valid countries loaded from ${directory}`, data: null };
    }

    return {
      success: true,
      error: null,
      data: {
        countries,
        country_players: countryPlayers,
        market_prices: marketPrices,
        market_history: marketHistory,
        alliances,
        alliance_members: allianceMembers,
        regions,
      },
    };
  } catch (error: any) {
    const message = error?.message || String(error);
    console.error(`[${TAG}] failed loading CSV: ${message}`);
    return { success: false, error: message, data: null };
  }
}
