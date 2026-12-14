import { Err, Ok, Result } from '../../src/core/result';
import { logger } from '../../src/core/logger';
import { validateHttpUrl, validateRequiredString } from '../../src/core/validators';

const TAG = 'SCRIPT_SUPABASE' as const;

export interface SupabaseConfig {
  readonly url: string;
  readonly key: string;
}

export interface SupabaseRequestInit extends Omit<RequestInit, 'headers'> {
  headers?: Record<string, string>;
}

export type SupabaseProject = 'core' | 'bigdata';

/** Peta tabel → project (sama dengan functions/api/_shared/supabase.ts). */
const TABLE_PROJECT_MAP: Record<string, SupabaseProject> = {
  countries: 'core',
  country_snapshots: 'core',
  country_flow: 'core',
  weekly_country_flow: 'core',
  wage_tx: 'core',
  wage_tax: 'core',
  donation_tx: 'core',
  donation_ingest_state: 'core',
  mercenary_contracts: 'core',
  battle_bounty: 'core',
  money_transfers: 'core',
  wealth_snapshots: 'core',
  factories: 'bigdata',
  active_roster: 'bigdata',
  user_profiles: 'bigdata',
  country_players: 'bigdata',
  trading_search_cache: 'bigdata',
  account_tx: 'bigdata',
  work_daily: 'bigdata',
  seller_country: 'bigdata',
  market_tx: 'bigdata',
  trading_tx: 'bigdata',
  weekly_tax: 'bigdata',
  ingest_state: 'bigdata',
  battle_orders: 'bigdata',
  law_spend: 'bigdata',
  bursa_candles: 'bigdata',
  bursa_frontier: 'bigdata',
  alliances: 'bigdata',
  alliance_members: 'bigdata',
  market_history: 'bigdata',
  market_prices: 'bigdata',
  regions: 'bigdata',
  item_turnover: 'bigdata',
};

/** Pilih kredensial project: 'core' | 'bigdata' (atau nama tabel mana pun). */
function projectEnvKeys(project: string): { urlKey: string; keyKey: string } {
  if (project === 'bigdata') {
    return { urlKey: 'SUPABASE_BIGDATA_URL', keyKey: 'SUPABASE_BIGDATA_SERVICE_KEY' };
  }
  return { urlKey: 'SUPABASE_CORE_URL', keyKey: 'SUPABASE_CORE_SERVICE_KEY' };
}

export function readSupabaseConfig(
  env: NodeJS.ProcessEnv = process.env,
  project: string = env.SB_PROJECT || 'core',
): Result<SupabaseConfig> {
  // Nama tabel / project eksplisit keduanya diterima.
  const target = TABLE_PROJECT_MAP[project] ?? (project === 'bigdata' ? 'bigdata' : 'core');
  const { urlKey, keyKey } = projectEnvKeys(target);
  const url = validateHttpUrl(env[urlKey], urlKey);
  if (!url.success) {
    logger.error('SCRIPT_ENV', `${urlKey} tidak valid`, url.details);
    return Err(url.error, url.code, url.details);
  }

  const key = validateRequiredString(env[keyKey], keyKey);
  if (!key.success) {
    logger.error('SCRIPT_ENV', `${keyKey} tidak valid`, key.details);
    return Err(key.error, key.code, key.details);
  }

  return Ok({ url: url.data, key: key.data });
}

export function buildSupabaseHeaders(
  config: SupabaseConfig,
  extra: Record<string, string> = {}
): Record<string, string> {
  return {
    apikey: config.key,
    Authorization: `Bearer ${config.key}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

export async function readResponseText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch (error) {
    logger.warn(TAG, 'failed reading response body', error);
    return '';
  }
}

export async function readResponseJson(
  response: Response,
  context: string
): Promise<Result<unknown>> {
  const text = await readResponseText(response);
  if (!text) return Ok(null);

  try {
    return Ok(JSON.parse(text));
  } catch (error) {
    logger.error(TAG, `${context}: invalid JSON response`, error);
    return Err(`Invalid JSON response from ${context}`, 502, error);
  }
}

export async function requestSupabase(
  config: SupabaseConfig,
  path: string,
  init: SupabaseRequestInit,
  context: string
): Promise<Result<Response>> {
  let response: Response;

  try {
    response = await fetch(`${config.url}/rest/v1/${path}`, {
      ...init,
      headers: buildSupabaseHeaders(config, init.headers),
    });
  } catch (error) {
    logger.error(TAG, `${context}: network error`, error);
    return Err(`Network error during ${context}`, 502, error);
  }

  if (!response.ok) {
    const body = await readResponseText(response);
    logger.error(TAG, `${context}: HTTP ${response.status}`, body.slice(0, 300));
    return Err(`${context} failed with HTTP ${response.status}`, response.status, body.slice(0, 300));
  }

  return Ok(response);
}

export async function selectRows<T = Record<string, unknown>>(
  config: SupabaseConfig,
  table: string,
  query: string,
  context: string = `select ${table}`
): Promise<Result<T[]>> {
  const response = await requestSupabase(config, `${table}?${query}`, {}, context);
  if (!response.success) return Err(response.error, response.code, response.details);

  const payload = await readResponseJson(response.data, context);
  if (!payload.success) return Err(payload.error, payload.code, payload.details);
  if (!Array.isArray(payload.data)) {
    logger.error(TAG, `${context}: payload is not an array`);
    return Err(`${context} response must be an array`, 502, payload.data);
  }

  return Ok(payload.data as T[]);
}

export async function insertRowsIgnoreDuplicates(
  config: SupabaseConfig,
  table: string,
  rows: Record<string, unknown>[],
  onConflict: string,
  context: string = `insert ${table}`
): Promise<Result<number>> {
  if (rows.length === 0) return Ok(0);

  const response = await requestSupabase(
    config,
    `${table}?on_conflict=${onConflict}`,
    {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
      body: JSON.stringify(rows),
    },
    context
  );
  if (!response.success) return Err(response.error, response.code, response.details);

  const payload = await readResponseJson(response.data, context);
  if (!payload.success) return Err(payload.error, payload.code, payload.details);
  if (!Array.isArray(payload.data)) {
    return Err(`${context} response must be an array`, 502, payload.data);
  }

  return Ok(payload.data.length);
}

export async function upsertRows(
  config: SupabaseConfig,
  table: string,
  rows: Record<string, unknown>[],
  onConflict: string,
  context: string = `upsert ${table}`
): Promise<Result<number>> {
  if (rows.length === 0) return Ok(0);

  const response = await requestSupabase(
    config,
    `${table}?on_conflict=${onConflict}`,
    {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(rows),
    },
    context
  );
  if (!response.success) return Err(response.error, response.code, response.details);

  return Ok(rows.length);
}
