// src/core/validators.ts
import { Result, Ok, Err } from './result';
import { logger } from './logger';

const HEX24_REGEX = /^[0-9a-f]{24}$/i;
const ITEM_CODE_REGEX = /^[a-zA-Z0-9_-]{2,32}$/;

/**
 * Validasi MongoDB ObjectId 24-character hexadecimal (UserId, CompanyId, CountryId, dsb)
 */
export function validateHex24(id: unknown, fieldName: string = 'ID'): Result<string> {
  if (typeof id !== 'string') {
    logger.warn('VALIDATION_ERR', `${fieldName} harus berupa string (diterima: ${typeof id})`);
    return Err(`${fieldName} must be a string`, 400);
  }

  const trimmed = id.trim();
  if (!HEX24_REGEX.test(trimmed)) {
    logger.warn('VALIDATION_ERR', `Format ${fieldName} tidak valid: '${trimmed}'`);
    return Err(`${fieldName} must be a 24-character hex string`, 422);
  }

  return Ok(trimmed);
}

/**
 * Validasi Kode Komoditas / Item (misal: 'foodQ5', 'iron', 'steel')
 */
export function validateItemCode(code: unknown): Result<string> {
  if (typeof code !== 'string') {
    logger.warn('VALIDATION_ERR', `ItemCode harus berupa string (diterima: ${typeof code})`);
    return Err('ItemCode must be a string', 400);
  }

  const trimmed = code.trim();
  if (!ITEM_CODE_REGEX.test(trimmed)) {
    logger.warn('VALIDATION_ERR', `Format ItemCode tidak valid: '${trimmed}'`);
    return Err('ItemCode must be 2-32 alphanumeric characters', 422);
  }

  return Ok(trimmed);
}

/**
 * Validasi Limit Paginasi (1 - 100)
 */
export function validatePaginationLimit(limit: unknown, defaultLimit: number = 20): number {
  const n = Number(limit);
  if (!Number.isFinite(n) || n <= 0) {
    return defaultLimit;
  }
  return Math.min(Math.floor(n), 100);
}

/**
 * Validasi Waktu Reset Mingguan ISO (Senin 00:00 UTC)
 */
export function validateIsoDate(dateStr: unknown): Result<Date> {
  if (typeof dateStr !== 'string' || !dateStr.trim()) {
    return Err('Date string cannot be empty', 400);
  }

  const parsed = new Date(dateStr);
  if (isNaN(parsed.getTime())) {
    logger.warn('VALIDATION_ERR', `Format tanggal tidak valid: '${dateStr}'`);
    return Err('Invalid ISO date format', 422);
  }

  return Ok(parsed);
}

/**
 * Validasi string wajib (env var, token, key) yang tidak boleh kosong.
 */
export function validateRequiredString(value: unknown, fieldName: string = 'Value'): Result<string> {
  if (typeof value !== 'string') {
    logger.warn('VALIDATION_ERR', `${fieldName} harus berupa string (diterima: ${typeof value})`);
    return Err(`${fieldName} must be a string`, 400);
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    logger.warn('VALIDATION_ERR', `${fieldName} tidak boleh kosong`);
    return Err(`${fieldName} cannot be empty`, 400);
  }

  return Ok(trimmed);
}

/**
 * Validasi URL HTTP/HTTPS. Trailing slash dihapus agar aman saat digabung path.
 */
export function validateHttpUrl(value: unknown, fieldName: string = 'URL'): Result<string> {
  const raw = validateRequiredString(value, fieldName);
  if (!raw.success) return raw;

  try {
    const parsed = new URL(raw.data);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      logger.warn('VALIDATION_ERR', `${fieldName} bukan HTTP/HTTPS: '${parsed.protocol}'`);
      return Err(`${fieldName} must use http or https`, 422);
    }
    return Ok(raw.data.replace(/\/$/, ''));
  } catch (err) {
    logger.warn('VALIDATION_ERR', `Format ${fieldName} tidak valid`, err);
    return Err(`${fieldName} must be a valid URL`, 422);
  }
}

/**
 * Validasi bilangan bulat dalam rentang. Nilai tidak valid memakai fallback.
 */
export function validateIntegerInRange(
  value: unknown,
  min: number,
  max: number,
  fallback: number
): number {
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n)) {
    return fallback;
  }
  return Math.min(Math.max(n, min), max);
}
