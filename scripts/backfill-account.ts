import 'dotenv/config';
import { Err, Ok, Result } from '../src/core/result';
import { logger } from '../src/core/logger';
import { validateHex24, validateIntegerInRange } from '../src/core/validators';
import {
  insertRowsIgnoreDuplicates,
  readSupabaseConfig,
  type SupabaseConfig,
} from './_shared/supabase';
import { callWarera } from './_shared/warera';
import { runScript } from './_shared/run';

const TAG = 'BACKFILL_ACCOUNT' as const;
const PAGE_SIZE = 100;
const FLUSH_SIZE = 300;

interface BackfillConfig {
  readonly userId: string;
  readonly maxPages: number;
  readonly cursor: string | null;
}

interface AccountPage {
  readonly items: unknown[];
  readonly nextCursor: string | null;
}

interface BackfillSummary {
  readonly scanned: number;
  readonly newRows: number;
  readonly done: boolean;
  readonly nextCursor: string | null;
}

function readConfig(): Result<BackfillConfig> {
  const userId = validateHex24(process.argv[2], 'userId');
  if (!userId.success) {
    return Err('Usage: npx tsx scripts/backfill-account.ts <userId> [pages] [cursor]', 400, userId.details);
  }

  return Ok({
    userId: userId.data,
    maxPages: validateIntegerInRange(process.argv[3], 1, 10000, 100),
    cursor: process.argv[4] || null,
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function extractTransactionPage(payload: unknown): AccountPage {
  const record = isRecord(payload) ? payload : {};
  if (Array.isArray(record.result)) {
    return { items: record.result, nextCursor: null };
  }

  const result = isRecord(record.result) ? record.result : record;
  const data = result.data;

  if (Array.isArray(data)) {
    return { items: data, nextCursor: null };
  }
  if (!isRecord(data)) {
    return { items: [], nextCursor: null };
  }

  return {
    items: Array.isArray(data.items) ? data.items : [],
    nextCursor: typeof data.nextCursor === 'string' ? data.nextCursor : null,
  };
}

async function fetchAccountPage(config: BackfillConfig, cursor: string | null): Promise<Result<AccountPage>> {
  const input: Record<string, unknown> = { userId: config.userId, limit: PAGE_SIZE };
  if (cursor) input.cursor = cursor;

  const response = await callWarera('transaction.getPaginatedTransactions', input, { timeoutMs: 15000 });
  if (!response.success) return Err(response.error, response.code, response.details);

  return Ok(extractTransactionPage(response.data));
}

function toAccountTxRow(
  raw: unknown,
  userId: string,
  insertedAt: string
): Record<string, unknown> | null {
  if (!isRecord(raw)) return null;

  const txId = String(raw._id ?? raw.id ?? '');
  if (!txId) return null;

  const createdAt = new Date(String(raw.createdAt ?? raw.offerCreatedAt ?? '')).getTime();
  if (!Number.isFinite(createdAt)) return null;

  const money = toNumber(raw.money ?? raw.amount ?? raw.price);
  const quantity = toNumber(raw.quantity);

  return {
    tx_id: txId,
    user_id: userId,
    transaction_type: String(raw.transactionType ?? ''),
    item_code: String(raw.itemCode ?? ''),
    money,
    quantity,
    unit_price: quantity > 0 ? money / quantity : 0,
    buyer_id: String(raw.buyerId ?? ''),
    seller_id: String(raw.sellerId ?? ''),
    buyer_country_id: String(raw.buyerCountryId ?? ''),
    seller_country_id: String(raw.sellerCountryId ?? ''),
    created_at: new Date(createdAt).toISOString(),
    inserted_at: insertedAt,
  };
}

async function flushRows(
  config: SupabaseConfig,
  rows: Record<string, unknown>[]
): Promise<Result<number>> {
  return insertRowsIgnoreDuplicates(config, 'account_tx', rows, 'tx_id', 'upsert account_tx batch');
}

async function runBackfill(): Promise<Result<BackfillSummary>> {
  const config = readConfig();
  if (!config.success) return Err(config.error, config.code, config.details);

  const supabase = readSupabaseConfig(process.env, 'account_tx');
  if (!supabase.success) return Err(supabase.error, supabase.code, supabase.details);

  const insertedAt = new Date().toISOString();
  let cursor = config.data.cursor;
  let scanned = 0;
  let newRows = 0;
  let done = false;
  let buffer: Record<string, unknown>[] = [];

  for (let page = 0; page < config.data.maxPages; page += 1) {
    const result = await fetchAccountPage(config.data, cursor);
    if (!result.success) {
      return Err(result.error, result.code, { cursor, scanned, newRows, details: result.details });
    }

    const { items, nextCursor } = result.data;
    if (items.length === 0) {
      if (!nextCursor) {
        done = true;
        break;
      }
      cursor = nextCursor;
      continue;
    }

    for (const item of items) {
      const row = toAccountTxRow(item, config.data.userId, insertedAt);
      if (!row) continue;
      scanned += 1;
      buffer.push(row);

      if (buffer.length >= FLUSH_SIZE) {
        const flushed = await flushRows(supabase.data, buffer);
        if (!flushed.success) {
          return Err(flushed.error, flushed.code, { cursor, scanned, newRows, details: flushed.details });
        }
        newRows += flushed.data;
        buffer = [];
      }
    }

    cursor = nextCursor;
    if ((page + 1) % 10 === 0) {
      logger.info(TAG, `page ${page + 1}`, { scanned, newRows, cursor: cursor ? `${cursor.slice(0, 12)}...` : '-' });
    }
    if (!cursor) {
      done = true;
      break;
    }
  }

  if (buffer.length > 0) {
    const flushed = await flushRows(supabase.data, buffer);
    if (!flushed.success) {
      return Err(flushed.error, flushed.code, { cursor, scanned, newRows, details: flushed.details });
    }
    newRows += flushed.data;
  }

  return Ok({ scanned, newRows, done, nextCursor: cursor });
}

runScript(TAG, runBackfill);
