// src/services/db/d1Client.ts
/**
 * Tahap 2: Klien Cloudflare D1 (Edge SQLite: Game Config, Regions, Live Prices)
 * Memenuhi 5 Aturan Arsitektur & Clean Code.
 */

import { Result, Ok, Err } from '../../core/result';
import { logger } from '../../core/logger';
import { validateHex24 } from '../../core/validators';

const regionCache = new Map<string, string>();

/**
 * Eksekusi Query D1 via HTTP Gateway / Direct Proxy
 */
export async function queryD1<T = any>(sql: string, params: unknown[] = []): Promise<Result<T[]>> {
  if (!sql || !sql.trim()) {
    return Err('SQL statement cannot be empty', 400);
  }

  const startTime = Date.now();
  logger.info('DB_D1', `Executing D1 Query: ${sql.slice(0, 60)}...`);

  try {
    const res = await fetch('/api/d1/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql, params }),
    });

    if (!res.ok) {
      const errText = await res.text();
      logger.error('DB_D1', `HTTP ${res.status} from D1 gateway`, errText);
      return Err(`D1 query failed (${res.status}): ${errText}`, res.status);
    }

    const payload: any = await res.json();
    const rows = Array.isArray(payload?.results) ? payload.results : [];
    logger.info('DB_D1', `Query finished in ${Date.now() - startTime}ms (${rows.length} rows)`);
    return Ok(rows);
  } catch (err: any) {
    logger.error('SYS_ERROR', 'Network error querying D1', err);
    return Err(err?.message || 'Network error querying D1', 500, err);
  }
}

/**
 * Mengambil nama region berdasarkan regionId (HEX24) dengan in-memory cache
 */
export async function getRegionNameFromD1(regionId: string): Promise<Result<string>> {
  const valid = validateHex24(regionId, 'RegionId');
  if (!valid.success) return valid;

  const rid = valid.data;
  if (regionCache.has(rid)) {
    return Ok(regionCache.get(rid)!);
  }

  const res = await queryD1<{ region_name: string }>(
    'SELECT region_name FROM regions WHERE region_id = ? LIMIT 1',
    [rid]
  );

  if (!res.success) return res;

  const name = res.data[0]?.region_name || rid;
  regionCache.set(rid, name);
  return Ok(name);
}
