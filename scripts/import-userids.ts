import 'dotenv/config';
import { readFileSync, statSync } from 'node:fs';
import { Err, Ok, Result } from '../src/core/result';
import { logger } from '../src/core/logger';
import { validateHex24, validateIntegerInRange } from '../src/core/validators';
import { readSupabaseConfig, upsertRows, type SupabaseConfig } from './_shared/supabase';
import { runScript } from './_shared/run';

const TAG = 'IMPORT_USERIDS' as const;
const DEFAULT_CSV_PATH = 'test_data/country-byUser.csv';

interface ImportSummary {
  readonly file: string;
  readonly snapshotDate: string | null;
  readonly lines: number;
  readonly invalid: number;
  readonly unique: number;
  readonly upserted: number;
}

function readCsvFile(path: string): Result<string> {
  try {
    return Ok(readFileSync(path, 'utf8'));
  } catch (error) {
    logger.error(TAG, `failed reading CSV: ${path}`, error);
    return Err(`Failed to read CSV file: ${path}`, 500, error);
  }
}

function readSnapshotDate(path: string): string | null {
  try {
    return new Date(statSync(path).mtimeMs).toISOString().slice(0, 10);
  } catch (error) {
    logger.warn(TAG, `failed reading CSV mtime: ${path}`, error);
    return null;
  }
}

function parsePlayerRows(
  raw: string,
  snapshotDate: string | null,
  updatedAt: string
): Result<{ rows: Record<string, unknown>[]; lines: number; invalid: number }> {
  const map = new Map<string, string>();
  let lines = 0;
  let invalid = 0;

  for (const line of raw.split(/\r?\n/)) {
    const text = line.trim();
    if (!text) continue;

    lines += 1;
    const [countryIdRaw, userIdRaw] = text.split(',').map((part) => part.trim());
    const countryId = validateHex24(countryIdRaw, 'country_id');
    const userId = validateHex24(userIdRaw, 'user_id');
    if (!countryId.success || !userId.success) {
      invalid += 1;
      continue;
    }

    map.set(userId.data, countryId.data);
  }

  const rows = [...map].map(([userId, countryId]) => ({
    user_id: userId,
    country_id: countryId,
    source: 'roster',
    snapshot_date: snapshotDate,
    updated_at: updatedAt,
  }));

  return Ok({ rows, lines, invalid });
}

async function upsertBatches(
  config: SupabaseConfig,
  rows: Record<string, unknown>[],
  batchSize: number
): Promise<Result<number>> {
  let upserted = 0;

  for (let index = 0; index < rows.length; index += batchSize) {
    const batch = rows.slice(index, index + batchSize);
    const result = await upsertRows(
      config,
      'country_players',
      batch,
      'user_id',
      `upsert country_players batch ${index}`
    );
    if (!result.success) {
      return Err(result.error, result.code, { upserted, details: result.details });
    }

    upserted += result.data;
    logger.info(TAG, `upserted ${upserted}/${rows.length}`);
  }

  return Ok(upserted);
}

async function runImport(): Promise<Result<ImportSummary>> {
  const config = readSupabaseConfig(process.env, 'user_profiles');
  if (!config.success) return Err(config.error, config.code, config.details);

  const csvPath = process.argv[2] || DEFAULT_CSV_PATH;
  const batchSize = validateIntegerInRange(process.argv[3], 1, 5000, 1000);

  const raw = readCsvFile(csvPath);
  if (!raw.success) return Err(raw.error, raw.code, raw.details);

  const snapshotDate = readSnapshotDate(csvPath);
  const parsed = parsePlayerRows(raw.data, snapshotDate, new Date().toISOString());
  if (!parsed.success) return Err(parsed.error, parsed.code, parsed.details);

  logger.info(TAG, `file=${csvPath} lines=${parsed.data.lines} invalid=${parsed.data.invalid} unique=${parsed.data.rows.length}`);
  const upserted = await upsertBatches(config.data, parsed.data.rows, batchSize);
  if (!upserted.success) return Err(upserted.error, upserted.code, upserted.details);

  return Ok({
    file: csvPath,
    snapshotDate,
    lines: parsed.data.lines,
    invalid: parsed.data.invalid,
    unique: parsed.data.rows.length,
    upserted: upserted.data,
  });
}

runScript(TAG, runImport);
