// scripts/_shared/db.ts
// Wrapper di atas functions/api/_shared/db.ts (satu pintu akses PostgREST).
// Tetap expose API Result<> yang dipakai skrip, tanpa hardcode /rest/v1 di sini.
import { Err, Ok, Result } from '../../src/core/result';
import { logger } from '../../src/core/logger';
import { validateHttpUrl, validateRequiredString } from '../../src/core/validators';
import {
  DbCreds,
  DbError,
  dbCount,
  dbDelete,
  dbInsert,
  dbRequest,
  dbRpc,
  dbSelect,
  dbUpsert,
  dbUpsertNew,
  dbUpdateReturn,
  getDbCreds,
  getRpcCredsOrThrow,
  getTableCreds,
  getTableCredsOrThrow,
  TABLE_PROJECT_MAP,
  type DbFetchOptions,
} from '../../functions/api/_shared/db';

const TAG = 'SCRIPT_DB' as const;

export type DbConfig = DbCreds;
export type DbProject = 'core' | 'bigdata';

export interface DbRequestInit extends Omit<RequestInit, 'headers'> {
  headers?: Record<string, string>;
}

/** Ambil kredensial per project ('core' | 'bigdata' | nama tabel). */
export function readDbConfig(
  env: NodeJS.ProcessEnv = process.env,
  project: string = env.SB_PROJECT || 'core',
): Result<DbConfig> {
  const target = TABLE_PROJECT_MAP[project] ?? (project === 'bigdata' ? 'bigdata' : 'core');
  const creds = getDbCreds(env as Record<string, any>, target);
  if (!creds) {
    const urlKey = target === 'bigdata' ? 'SUPABASE_BIGDATA_URL' : 'SUPABASE_CORE_URL';
    const keyKey = target === 'bigdata' ? 'SUPABASE_BIGDATA_SERVICE_KEY' : 'SUPABASE_CORE_SERVICE_KEY';
    const url = validateHttpUrl(env[urlKey], urlKey);
    if (!url.success) return Err(url.error, url.code, url.details);
    const key = validateRequiredString(env[keyKey], keyKey);
    if (!key.success) return Err(key.error, key.code, key.details);
    return Err(`Kredensial ${target} tidak tersedia`, 503, 'missing credentials');
  }
  return Ok(creds);
}

/** Wrapper dbRequest → Result<Response>. */
export async function requestDb(
  config: DbConfig,
  path: string,
  init: DbRequestInit,
  context: string,
): Promise<Result<Response>> {
  try {
    const res = await dbRequest(config, path, init);
    return Ok(res);
  } catch (error) {
    logger.error(TAG, `${context}: ${error}`, String(error));
    const status = error instanceof DbError ? error.status : 502;
    return Err(`${context} failed`, status, String(error));
  }
}

/** Wrapper dbSelect → Result<T[]>. */
export async function selectRows<T = Record<string, unknown>>(
  config: DbConfig,
  table: string,
  query: string,
  context: string = `select ${table}`,
): Promise<Result<T[]>> {
  try {
    const data = await dbSelect(config, table, query);
    return Ok(data as T[]);
  } catch (error) {
    logger.error(TAG, `${context}: ${error}`, String(error));
    const status = error instanceof DbError ? error.status : 502;
    return Err(`${context} failed`, status, String(error));
  }
}

/** Wrapper dbUpsertNew (ignore-duplicates) → Result<number>. */
export async function insertRowsIgnoreDuplicates(
  config: DbConfig,
  table: string,
  rows: Record<string, unknown>[],
  onConflict: string,
  context: string = `insert ${table}`,
): Promise<Result<number>> {
  if (rows.length === 0) return Ok(0);
  try {
    await dbUpsertNew(config, table, rows as Record<string, any>[], onConflict);
    return Ok(rows.length);
  } catch (error) {
    logger.error(TAG, `${context}: ${error}`, String(error));
    const status = error instanceof DbError ? error.status : 502;
    return Err(`${context} failed`, status, String(error));
  }
}

/** Wrapper dbUpsert (merge-duplicates) → Result<number>. */
export async function upsertRows(
  config: DbConfig,
  table: string,
  rows: Record<string, unknown>[],
  onConflict: string,
  context: string = `upsert ${table}`,
): Promise<Result<number>> {
  if (rows.length === 0) return Ok(0);
  try {
    await dbUpsert(config, table, rows as Record<string, any>[], onConflict);
    return Ok(rows.length);
  } catch (error) {
    logger.error(TAG, `${context}: ${error}`, String(error));
    const status = error instanceof DbError ? error.status : 502;
    return Err(`${context} failed`, status, String(error));
  }
}

/** Wrapper dbDelete → Result<number>. */
export async function deleteRows(
  config: DbConfig,
  table: string,
  query: string,
  context: string = `delete ${table}`,
): Promise<Result<number>> {
  try {
    await dbDelete(config, table, query);
    return Ok(0);
  } catch (error) {
    logger.error(TAG, `${context}: ${error}`, String(error));
    const status = error instanceof DbError ? error.status : 502;
    return Err(`${context} failed`, status, String(error));
  }
}

/** Wrapper dbRpc → Result<any>. */
export async function callRpc(
  config: DbConfig,
  fn: string,
  args: Record<string, any> = {},
  context: string = `rpc ${fn}`,
): Promise<Result<any>> {
  try {
    const data = await dbRpc(config, fn, args);
    return Ok(data);
  } catch (error) {
    logger.error(TAG, `${context}: ${error}`, String(error));
    const status = error instanceof DbError ? error.status : 502;
    return Err(`${context} failed`, status, String(error));
  }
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

/** Re-export helpers resmi dari _shared/db (digunakan skrip yang perlu akses langsung). */
export {
  DbError,
  dbCount,
  dbDelete,
  dbInsert,
  dbRequest,
  dbRpc,
  dbSelect,
  dbUpsert,
  dbUpsertNew,
  dbUpdateReturn,
  getDbCreds,
  getRpcCredsOrThrow,
  getTableCreds,
  getTableCredsOrThrow,
  TABLE_PROJECT_MAP,
};
export type { DbCreds, DbFetchOptions };
