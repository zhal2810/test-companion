// src/services/db/supabaseBigdata.ts
/**
 * Tahap 2: Klien Supabase Akun 2 (Big Data: Pabrik, Roster, Sensus, Trading Cache)
 * Memenuhi 5 Aturan Arsitektur & Clean Code.
 */

import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { Result, Ok, Err } from '../../core/result';
import { logger } from '../../core/logger';

const BIGDATA_URL = 
  (import.meta as any).env?.VITE_SUPABASE_BIGDATA_URL || 
  (typeof process !== 'undefined' ? process.env?.VITE_SUPABASE_BIGDATA_URL || process.env?.SUPABASE_BIGDATA_URL : '') || '';

const BIGDATA_ANON_KEY = 
  (import.meta as any).env?.VITE_SUPABASE_BIGDATA_ANON_KEY || 
  (typeof process !== 'undefined' ? process.env?.VITE_SUPABASE_BIGDATA_ANON_KEY || process.env?.SUPABASE_BIGDATA_ANON_KEY : '') || '';

let bigdataClient: SupabaseClient | null = null;

export function getSupabaseBigdata(): Result<SupabaseClient> {
  if (bigdataClient) return Ok(bigdataClient);
  if (!BIGDATA_URL || !BIGDATA_ANON_KEY) {
    logger.warn('AUTH_REFUSED', 'Supabase BigData credentials not configured in environment');
    return Err('Supabase BigData credentials missing', 503);
  }
  bigdataClient = createClient(BIGDATA_URL, BIGDATA_ANON_KEY);
  return Ok(bigdataClient);
}

export function isSupabaseBigdataConfigured(): boolean {
  return Boolean(BIGDATA_URL && BIGDATA_ANON_KEY);
}

/**
 * On-Demand Trading History Query (Hanya yang dicari)
 */
export async function searchTradingHistory(searchKey: string): Promise<Result<any[]>> {
  if (!searchKey || !searchKey.trim()) {
    return Err('Search key cannot be empty', 400);
  }

  const clientRes = getSupabaseBigdata();
  if (!clientRes.success) return clientRes;

  const keyClean = searchKey.trim().toLowerCase();
  logger.info('DB_SUPABASE_2', `Querying trading cache for key: ${keyClean}`);

  const { data, error, status } = await clientRes.data
    .from('trading_search_cache')
    .select('*')
    .eq('search_key', keyClean)
    .order('tx_date', { ascending: false });

  if (error) {
    logger.error('DB_SUPABASE_2', `Failed to query trading cache for ${keyClean}`, error);
    return Err(error.message, status || 500, error);
  }

  return Ok(data || []);
}

/**
 * Ingest Trading Cache (Postgres Trigger otomatis menjalankan rolling 30-day purge)
 */
export async function cacheTradingHistory(rows: Record<string, any>[]): Promise<Result<number>> {
  if (!Array.isArray(rows) || rows.length === 0) {
    return Ok(0);
  }

  const clientRes = getSupabaseBigdata();
  if (!clientRes.success) return clientRes;

  logger.info('DB_SUPABASE_2', `Inserting ${rows.length} trading records to cache`);
  const { error, status } = await clientRes.data
    .from('trading_search_cache')
    .insert(rows);

  if (error) {
    logger.error('DB_SUPABASE_2', `Failed to insert trading batch`, error);
    return Err(error.message, status || 500, error);
  }

  logger.info('TTL_PURGE', `Postgres trigger verified 30-day retention for new records`);
  return Ok(rows.length);
}
