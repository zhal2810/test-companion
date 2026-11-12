// src/core/logger.ts
/**
 * ATURAN 3: SEARCHABLE LOGGING LABELS
 * Log standar terstruktur dengan prefix teks unik yang mudah dicari di terminal / Cloudflare Logs.
 */

export type LogTag =
  | 'API_REQUEST'
  | 'API_RESPONSE'
  | 'AUTH_REFUSED'
  | 'VALIDATION_ERR'
  | 'DB_D1'
  | 'DB_SUPABASE_1'
  | 'DB_SUPABASE_2'
  | 'TRPC_PARSER'
  | 'RATE_LIMIT_HIT'
  | 'TTL_PURGE'
  | 'SCRIPT_API'
  | 'SCRIPT_ENV'
  | 'SCRIPT_SUPABASE'
  | 'BACKFILL_ACCOUNT'
  | 'CHECK_FACTORIES'
  | 'DISCOVER_FACTORIES'
  | 'IMPORT_FACTORIES'
  | 'IMPORT_USERIDS'
  | 'IMPORT_USER_PROFILES'
  | 'IMPORT_ROSTER'
  | 'MAP_FACTORIES'
  | 'PROBE_API'
  | 'SNAPSHOT_COUNTRIES'
  | 'WAGE_INGEST'
  | 'WORK_STATS_INGEST'
  | 'SYS_ERROR';

function formatMessage(tag: LogTag, message: string): string {
  const time = new Date().toISOString().slice(11, 19);
  return `[${time}] [${tag}] ${message}`;
}

export const logger = {
  info(tag: LogTag, message: string, meta?: unknown): void {
    const formatted = formatMessage(tag, message);
    if (meta !== undefined) {
      console.log(formatted, meta);
    } else {
      console.log(formatted);
    }
  },

  warn(tag: LogTag, message: string, meta?: unknown): void {
    const formatted = formatMessage(tag, message);
    if (meta !== undefined) {
      console.warn(formatted, meta);
    } else {
      console.warn(formatted);
    }
  },

  error(tag: LogTag, message: string, error?: unknown): void {
    const formatted = formatMessage(tag, message);
    if (error !== undefined) {
      console.error(formatted, error);
    } else {
      console.error(formatted);
    }
  },
};
