// functions/api/_shared/tradingCache.ts
// Logika bersama endpoint cache riwayat trading on-demand (GET/POST).
// Akses PostgREST lewat functions/api/_shared/db.ts (fetch-based).
import { dbSelect, dbUpsert, getTableCreds, type DbCreds } from './db';

const TABLE = 'trading_search_cache';
const MAX_ROWS = 500;
const MAX_WRITE_ROWS = 1000;

export class TradingCacheUnavailableError extends Error {
  constructor(message = 'Database credentials missing') {
    super(message);
    this.name = 'TradingCacheUnavailableError';
  }
}

function resolveCreds(env?: Record<string, any> | null): DbCreds | null {
  const source = env ?? (typeof process !== 'undefined' ? (process.env as Record<string, any>) : {});
  return getTableCreds(source, TABLE);
}

export function normalizeSearchKey(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

/**
 * Baca cache trading berdasarkan search_key (desc by tx_date).
 * Melempar TradingCacheUnavailableError bila kredensial DB belum diset.
 */
export async function getTradingCache(
  searchKey: string,
  env?: Record<string, any> | null,
): Promise<any[]> {
  const key = normalizeSearchKey(searchKey);
  if (!key) return [];
  const creds = resolveCreds(env);
  if (!creds) throw new TradingCacheUnavailableError();

  const query = `select=*&search_key=eq.${encodeURIComponent(key)}&order=tx_date.desc&limit=${MAX_ROWS}`;
  return dbSelect(creds, TABLE, query);
}

/**
 * Simpan hasil pencarian ke cache. Trigger Postgres menjalankan purge 30 hari.
 * `on_conflict=id`: tabel hanya punya PK `id bigserial` tanpa unique constraint
 * alami, sehingga row tanpa id tetap di-insert seperti semantics `.insert()` lama.
 */
export async function saveTradingCache(
  rows: Record<string, any>[],
  env?: Record<string, any> | null,
): Promise<number> {
  if (!Array.isArray(rows) || rows.length === 0) return 0;
  const creds = resolveCreds(env);
  if (!creds) throw new TradingCacheUnavailableError();

  const clean = rows.slice(0, MAX_WRITE_ROWS).map((row: Record<string, any>) => ({
    search_key: normalizeSearchKey(row?.search_key),
    item_code: String(row?.item_code || 'unknown'),
    buyer_id: String(row?.buyer_id || ''),
    seller_id: String(row?.seller_id || ''),
    quantity: Number(row?.quantity) || 0,
    unit_price: Number(row?.unit_price) || 0,
    total_value: Number(row?.total_value) || 0,
    tx_date: String(row?.tx_date || '').slice(0, 10),
    created_at: row?.created_at || new Date().toISOString(),
  })).filter((row: Record<string, any>) =>
    Boolean(row.search_key) && /^\d{4}-\d{2}-\d{2}$/.test(String(row.tx_date)),
  );

  if (clean.length === 0) return 0;
  await dbUpsert(creds, TABLE, clean, 'id');
  return clean.length;
}
