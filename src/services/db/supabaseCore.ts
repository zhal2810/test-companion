// src/services/db/supabaseCore.ts
/**
 * Tahap 2: Klien Supabase Akun 1 (Core & Kas Negara)
 * Memenuhi 5 Aturan Arsitektur & Clean Code.
 */

import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { Result, Ok, Err } from '../../core/result';
import { logger } from '../../core/logger';
import { validateHex24 } from '../../core/validators';

const CORE_URL = 
  (import.meta as any).env?.VITE_SUPABASE_CORE_URL || 
  (typeof process !== 'undefined' ? process.env?.VITE_SUPABASE_CORE_URL || process.env?.SUPABASE_CORE_URL : '') || '';

const CORE_ANON_KEY = 
  (import.meta as any).env?.VITE_SUPABASE_CORE_ANON_KEY || 
  (typeof process !== 'undefined' ? process.env?.VITE_SUPABASE_CORE_ANON_KEY || process.env?.SUPABASE_CORE_ANON_KEY : '') || '';

let coreClient: SupabaseClient | null = null;

export function getSupabaseCore(): Result<SupabaseClient> {
  if (coreClient) return Ok(coreClient);
  if (!CORE_URL || !CORE_ANON_KEY) {
    logger.warn('AUTH_REFUSED', 'Supabase Core credentials not configured in environment');
    return Err('Supabase Core credentials missing', 503);
  }
  coreClient = createClient(CORE_URL, CORE_ANON_KEY);
  return Ok(coreClient);
}

export function isSupabaseCoreConfigured(): boolean {
  return Boolean(CORE_URL && CORE_ANON_KEY);
}

/**
 * Mengambil profil negara berdasarkan countryId (HEX24)
 */
export async function getCountryProfile(countryId: string): Promise<Result<any>> {
  const validId = validateHex24(countryId, 'CountryId');
  if (!validId.success) return validId;

  const clientRes = getSupabaseCore();
  if (!clientRes.success) return clientRes;

  logger.info('DB_SUPABASE_1', `Fetching profile for country: ${validId.data}`);
  const { data, error, status } = await clientRes.data
    .from('countries')
    .select('*')
    .eq('country_id', validId.data)
    .single();

  if (error) {
    logger.error('DB_SUPABASE_1', `Query countries failed for ${validId.data}`, error);
    return Err(error.message, status || 500, error);
  }

  return Ok(data);
}
