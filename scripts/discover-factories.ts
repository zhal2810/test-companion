import 'dotenv/config';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { Err, Ok, Result } from '../src/core/result';
import { logger } from '../src/core/logger';
import { validateHex24, validateIntegerInRange } from '../src/core/validators';
import {
  insertRowsIgnoreDuplicates,
  readSupabaseConfig,
  selectRows,
  type SupabaseConfig,
} from './_shared/supabase';
import { callOfficial } from './_shared/warera';
import { runScript } from './_shared/run';

const TAG = 'DISCOVER_FACTORIES' as const;
const CURSOR_FILE = 'discover-cursor.txt';
const API_CHUNK_SIZE = 200;
const INSERT_CHUNK_SIZE = 500;

interface CompanyPage {
  readonly items: string[];
  readonly nextCursor: string | null;
}

interface DiscoverySummary {
  readonly pages: number;
  readonly scanned: number;
  readonly unique: number;
  readonly inserted: number;
  readonly complete: boolean;
  readonly nextCursor: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readCursorFile(): string | null {
  if (!existsSync(CURSOR_FILE)) return null;

  try {
    return readFileSync(CURSOR_FILE, 'utf8').trim() || null;
  } catch (error) {
    logger.warn(TAG, 'failed reading cursor file', error);
    return null;
  }
}

function writeCursorFile(cursor: string): void {
  try {
    writeFileSync(CURSOR_FILE, cursor);
  } catch (error) {
    logger.error(TAG, 'failed writing cursor file', error);
  }
}

function removeCursorFile(): void {
  try {
    if (existsSync(CURSOR_FILE)) rmSync(CURSOR_FILE);
  } catch (error) {
    logger.warn(TAG, 'failed removing cursor file', error);
  }
}

function extractCompanyPage(payload: unknown): { page: CompanyPage; invalid: number } {
  const record = isRecord(payload) ? payload : {};
  const result = isRecord(record.result) ? record.result : record;
  const data = isRecord(result.data) ? result.data : result;
  const rawItems = Array.isArray(data.items) ? data.items : [];

  const items: string[] = [];
  let invalid = 0;

  for (const raw of rawItems) {
    const candidate = typeof raw === 'string' ? raw : isRecord(raw) ? raw._id ?? raw.id : null;
    const id = validateHex24(candidate, 'factory_id');
    if (!id.success) {
      invalid += 1;
      continue;
    }
    items.push(id.data);
  }

  return {
    page: {
      items,
      nextCursor: typeof data.nextCursor === 'string' ? data.nextCursor : null,
    },
    invalid,
  };
}

async function fetchCompanyPage(cursor: string | null): Promise<Result<CompanyPage>> {
  const input: Record<string, unknown> = {};
  if (cursor) input.cursor = cursor;

  let lastStatus = 502;
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const response = await callOfficial('company.getCompanies', input, { timeoutMs: 12000 });
    if (response.success) {
      const extracted = extractCompanyPage(response.data);
      if (extracted.invalid > 0) {
        logger.warn(TAG, `skipped ${extracted.invalid} invalid company id(s)`);
      }
      return Ok(extracted.page);
    }

    lastStatus = response.code;
    lastError = response.details;
    if (attempt < 3) await delay(2000 * attempt);
  }

  return Err(`Failed to fetch company page after 3 attempts`, lastStatus, lastError);
}

async function findExistingIds(config: SupabaseConfig, ids: string[]): Promise<Result<Set<string>>> {
  const existing = new Set<string>();

  for (let index = 0; index < ids.length; index += API_CHUNK_SIZE) {
    const chunk = ids.slice(index, index + API_CHUNK_SIZE);
    const rows = await selectRows<Record<string, unknown>>(
      config,
      'factories',
      `select=factory_id&factory_id=in.(${chunk.join(',')})`,
      'check existing factories'
    );
    if (!rows.success) return Err(rows.error, rows.code, rows.details);

    for (const row of rows.data) {
      existing.add(String(row.factory_id));
    }
  }

  return Ok(existing);
}

async function insertFactories(
  config: SupabaseConfig,
  ids: string[],
  snapshotDate: string
): Promise<Result<number>> {
  const updatedAt = new Date().toISOString();
  const rows = ids.map((factoryId) => ({
    factory_id: factoryId,
    owner_id: '',
    snapshot_date: snapshotDate,
    updated_at: updatedAt,
  }));

  let inserted = 0;

  for (let index = 0; index < rows.length; index += INSERT_CHUNK_SIZE) {
    const batch = rows.slice(index, index + INSERT_CHUNK_SIZE);
    const result = await insertRowsIgnoreDuplicates(
      config,
      'factories',
      batch,
      'factory_id',
      'insert discovered factories'
    );
    if (!result.success) {
      return Err(result.error, result.code, { inserted, details: result.details });
    }
    inserted += result.data;
  }

  return Ok(inserted);
}

async function runDiscovery(): Promise<Result<DiscoverySummary>> {
  const config = readSupabaseConfig(process.env, 'factories');
  if (!config.success) return Err(config.error, config.code, config.details);

  const maxPages = validateIntegerInRange(process.argv[2], 1, 200000, 20000);
  const delayMs = validateIntegerInRange(process.argv[3], 0, 5000, 120);
  let cursor: string | null = process.argv[4] || readCursorFile();
  let pages = 0;
  let scanned = 0;
  let complete = false;
  const found: string[] = [];

  if (cursor) logger.info(TAG, 'resuming from stored cursor');

  while (pages < maxPages) {
    const page = await fetchCompanyPage(cursor);
    if (!page.success) {
      if (cursor) writeCursorFile(cursor);
      return Err(page.error, page.code, { pages, scanned, cursor, details: page.details });
    }

    pages += 1;
    scanned += page.data.items.length;
    found.push(...page.data.items);

    if (page.data.items.length === 0 && !page.data.nextCursor) {
      complete = true;
      break;
    }

    cursor = page.data.nextCursor;
    if (pages % 25 === 0) {
      logger.info(TAG, `page ${pages}`, { scanned });
      if (cursor) writeCursorFile(cursor);
    }
    if (!cursor) {
      complete = true;
      break;
    }

    await delay(delayMs);
  }

  if (!complete) {
    return Ok({
      pages,
      scanned,
      unique: new Set(found).size,
      inserted: 0,
      complete: false,
      nextCursor: cursor,
    });
  }

  removeCursorFile();
  const uniqueIds = [...new Set(found)];
  logger.info(TAG, `scan complete: pages=${pages} unique=${uniqueIds.length}`);

  const existing = await findExistingIds(config.data, uniqueIds);
  if (!existing.success) return Err(existing.error, existing.code, existing.details);

  const newIds = uniqueIds.filter((id) => !existing.data.has(id));
  logger.info(TAG, `new factories: ${newIds.length}`);

  const inserted = await insertFactories(config.data, newIds, new Date().toISOString().slice(0, 10));
  if (!inserted.success) return Err(inserted.error, inserted.code, inserted.details);

  return Ok({
    pages,
    scanned,
    unique: uniqueIds.length,
    inserted: inserted.data,
    complete: true,
    nextCursor: null,
  });
}

runScript(TAG, runDiscovery);
