import { Err, Ok, Result } from '../core/result';
import { postJson, requestEnvelope, requestJson, withQuery } from './httpClient';

const TRACKER = '/api/tracker';
const API_BASE = import.meta.env.VITE_API_BASE || '';

export function getTradingTxs<T>(countryId: string, weekStart: string): Promise<Result<T>> {
  return requestEnvelope<T>(
    withQuery(`${TRACKER}/trading-txs`, { countryId, weekStart }),
    { context: 'load trading transactions' }
  );
}

export function getOpenOrders<T>(countryId: string): Promise<Result<T>> {
  return requestEnvelope<T>(
    withQuery(`${TRACKER}/open-orders`, { countryId }),
    { context: 'load open orders' }
  );
}

export function getTradingPnl<T>(countryId: string, weekStart: string, force = false): Promise<Result<T>> {
  return requestEnvelope<T>(
    withQuery(`${TRACKER}/trading-pnl`, {
      countryId,
      weekStart,
      _: force ? Date.now() : undefined,
    }),
    { context: 'load trading pnl' }
  );
}

export function ingestTrading<T>(countryId: string, from: string, pages: number): Promise<Result<T>> {
  return requestEnvelope<T>(
    withQuery(`${TRACKER}/trading-ingest`, { countryId, from, pages }),
    { context: 'ingest trading transactions' }
  );
}

export function getDonations<T>(countryId: string, weekStart: string, force = false): Promise<Result<T>> {
  return requestEnvelope<T>(
    withQuery(`${TRACKER}/donations`, {
      countryId,
      weekStart,
      _: force ? Date.now() : undefined,
    }),
    { context: 'load donations' }
  );
}

export function getMarketTax<T>(
  countryId: string,
  weekStart: string,
  options: { cursor?: string | null; pages?: number; force?: boolean } = {}
): Promise<Result<T>> {
  return requestEnvelope<T>(
    withQuery(`${TRACKER}/market-tax`, {
      countryId,
      weekStart,
      pages: options.pages,
      cursor: options.cursor ?? undefined,
      _: options.force ? Date.now() : undefined,
    }),
    { context: 'load market tax' }
  );
}

export function getStateCosts<T>(
  countryId: string,
  options: { from?: string; cursor?: string | null; pages?: number; force?: boolean } = {}
): Promise<Result<T>> {
  return requestEnvelope<T>(
    withQuery(`${TRACKER}/state-costs`, {
      countryId,
      from: options.from,
      cursor: options.cursor ?? undefined,
      pages: options.pages,
      _: options.force ? Date.now() : undefined,
    }),
    { context: 'load state costs' }
  );
}

export function getBattleOrders<T>(countryId: string): Promise<Result<T>> {
  return requestEnvelope<T>(
    withQuery(`${TRACKER}/battle-orders`, { countryId }),
    { context: 'load battle orders' }
  );
}

export function ingestBounty<T>(countryId: string): Promise<Result<T>> {
  return requestEnvelope<T>(
    withQuery(`${TRACKER}/bounty-ingest`, { countryId }),
    { context: 'ingest bounty' }
  );
}

export function ingestMercenary<T>(countryId: string, pages = 8): Promise<Result<T>> {
  return requestEnvelope<T>(
    withQuery(`${TRACKER}/mercenary-ingest`, { countryId, pages }),
    { context: 'ingest mercenary contracts' }
  );
}

export function getStateWageTax<T>(countryId: string): Promise<Result<T>> {
  return requestEnvelope<T>(
    withQuery(`${API_BASE}${TRACKER}/state-wage-tax`, { countryId }),
    { context: 'load state wage tax' }
  );
}

export function getMarketOverview<T>(): Promise<Result<T>> {
  return requestEnvelope<T>(`${TRACKER}/market-overview`, {
    context: 'load market overview',
  });
}

export function getOilMaintenance<T>(countryId: string, force = false): Promise<Result<T>> {
  return requestEnvelope<T>(
    withQuery(`${TRACKER}/oil-maintenance`, { countryId, _: force ? Date.now() : undefined }),
    { context: 'load oil maintenance' }
  );
}

export function getItemDetail<T>(
  itemCode: string,
  timeframe: 'week' | 'month' = 'week'
): Promise<Result<T>> {
  return requestEnvelope<T>(
    withQuery(`${TRACKER}/item-detail`, { itemCode, tf: timeframe }),
    { context: 'load item detail' }
  );
}

export function getItemTurnover<T>(
  itemCode: string,
  options: { hours?: number; pages?: number } = {}
): Promise<Result<T>> {
  return requestEnvelope<T>(
    withQuery(`${TRACKER}/item-turnover`, {
      itemCode,
      hours: options.hours ?? 24,
      pages: options.pages ?? 30,
    }),
    { context: 'load item turnover' }
  );
}

export function getMarketActivity<T>(
  range: '24h' | '7d' = '24h',
  force = false
): Promise<Result<T>> {
  return requestEnvelope<T>(
    withQuery(`${TRACKER}/market-activity`, {
      range,
      _: force ? Date.now() : undefined,
    }),
    { context: 'load market activity' }
  );
}

export interface UserSearchResult {
  userId: string;
  username: string;
  avatarUrl: string;
  countryId: string;
  level: number;
  prestigeLevel: number;
}

export function searchUserProfiles(
  query: string,
  limit = 8
): Promise<Result<UserSearchResult[]>> {
  return requestEnvelope<UserSearchResult[]>(
    withQuery(`${TRACKER}/user-search`, { q: query, limit }),
    { context: 'search user profiles' }
  );
}

export function getWealthHistory<T>(userId: string): Promise<Result<T>> {
  return requestEnvelope<T>(
    withQuery(`${TRACKER}/wealth-history`, { userId }),
    { context: 'load wealth history' }
  );
}

export function postWealthSnapshot<T>(payload: Record<string, unknown>): Promise<Result<T>> {
  return postJson<T>(`${TRACKER}/wealth-snapshot`, payload, {
    context: 'save wealth snapshot',
  });
}

export function getUserOrders<T>(userId: string): Promise<Result<T>> {
  return requestEnvelope<T>(
    withQuery(`${TRACKER}/user-orders`, { userId }),
    { context: 'load user orders' }
  );
}

export function getCountries<T>(): Promise<Result<T>> {
  return requestEnvelope<T>(`${TRACKER}/countries`, { context: 'load countries' });
}

// Cache riwayat trading on-demand (BE → PostgREST trading_search_cache).
export function getTradingCache<T>(searchKey: string): Promise<Result<T>> {
  return requestEnvelope<T>(
    withQuery(`${TRACKER}/trading-cache`, { search_key: searchKey }),
    { context: 'load trading cache' }
  );
}

export function saveTradingCache(rows: Record<string, any>[]): Promise<Result<{ count: number }>> {
  return postJson<{ success: boolean; count: number }>(
    `${TRACKER}/trading-cache`,
    { rows },
    { context: 'save trading cache' }
  );
}

export function getCountryRegions<T>(countryId: string): Promise<Result<T>> {
  return requestEnvelope<T>(
    withQuery(`${TRACKER}/country-regions`, { countryId }),
    { context: 'load country regions' }
  );
}

export function refreshCountry<T>(countryId: string): Promise<Result<T>> {
  return requestEnvelope<T>(
    withQuery(`${TRACKER}/country-refresh`, { countryId }),
    { context: 'refresh country snapshot' }
  );
}

export function getAccountTxs<T>(
  userId: string,
  from: string,
  limit: number
): Promise<Result<T>> {
  return requestEnvelope<T>(
    withQuery(`${TRACKER}/account-txs`, { userId, from, limit }),
    { context: 'load account transactions' }
  );
}

export function getAccountIngest<T>(
  userId: string,
  options: { pages: number; cursor?: string | null; stopAt?: number }
): Promise<Result<T>> {
  return requestEnvelope<T>(
    withQuery(`${TRACKER}/account-ingest`, {
      userId,
      pages: options.pages,
      cursor: options.cursor ?? undefined,
      stopAt: options.stopAt,
    }),
    { context: 'ingest account transactions' }
  );
}

export async function getMuById<T>(muId: string): Promise<Result<T>> {
  const response = await requestJson<{ result?: { data?: T } }>(
    withQuery('/api/players/mu.getById', { muId }),
    { context: 'load MU detail' }
  );
  if (!response.success) return Err(response.error, response.code, response.details);

  const data = response.data?.result?.data;
  if (data === undefined) {
    return Err('MU response missing result.data', 502, response.data);
  }

  return Ok(data);
}
