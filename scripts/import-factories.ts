import 'dotenv/config';
import { readFileSync, statSync } from 'node:fs';
import { Err, Ok, Result } from '../src/core/result';
import { logger } from '../src/core/logger';
import { validateHex24, validateIntegerInRange } from '../src/core/validators';
import { readSupabaseConfig, upsertRows, type SupabaseConfig } from './_shared/supabase';
import { runScript } from './_shared/run';

const TAG = 'IMPORT_FACTORIES' as const;
const DEFAULT_CSV_PATH = 'test_data/country - Daftar_Pabrik.csv';

interface ImportSummary {
  readonly file: string;
  readonly lines: number;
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

function readSnapshotDate(path: string): string {
  try {
    return new Date(statSync(path).mtimeMs).toISOString().slice(0, 10);
  } catch (error) {
    logger.warn(TAG, `failed reading CSV mtime, using today: ${path}`, error);
    return new Date().toISOString().slice(0, 10);
  }
}

function parseFactoryRows(
  raw: string,
  snapshotDate: string,
  updatedAt: string
): Result<{ rows: Record<string, unknown>[]; lines: number }> {
  const map = new Map<string, Record<string, unknown>>();
  let lines = 0;

  for (const line of raw.split(/\r?\n/)) {
    const text = line.trim();
    if (!text || text.startsWith('owner_id')) continue;

    lines += 1;
    const parts = text.split(',').map((part) => part.trim());
    if (parts.length < 3) continue;

    const [, ownerIdRaw, factoryIdRaw] = parts;
    const ownerId = validateHex24(ownerIdRaw, 'owner_id');
    const factoryId = validateHex24(factoryIdRaw, 'factory_id');
    if (!ownerId.success || !factoryId.success) continue;

    map.set(factoryId.data, {
      factory_id: factoryId.data,
      owner_id: ownerId.data,
      snapshot_date: snapshotDate,
      updated_at: updatedAt,
    });
  }

  return Ok({ rows: [...map.values()], lines });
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
      'factories',
      batch,
      'factory_id',
      `upsert factories batch ${index}`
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
  const config = readSupabaseConfig(process.env, 'factories');
  if (!config.success) return Err(config.error, config.code, config.details);

  const csvPath = process.argv[2] || DEFAULT_CSV_PATH;
  const batchSize = validateIntegerInRange(process.argv[3], 1, 5000, 1000);

  const raw = readCsvFile(csvPath);
  if (!raw.success) return Err(raw.error, raw.code, raw.details);

  const snapshotDate = readSnapshotDate(csvPath);
  const parsed = parseFactoryRows(raw.data, snapshotDate, new Date().toISOString());
  if (!parsed.success) return Err(parsed.error, parsed.code, parsed.details);

  logger.info(TAG, `file=${csvPath} lines=${parsed.data.lines} unique=${parsed.data.rows.length}`);
  const upserted = await upsertBatches(config.data, parsed.data.rows, batchSize);
  if (!upserted.success) return Err(upserted.error, upserted.code, upserted.details);

  return Ok({
    file: csvPath,
    lines: parsed.data.lines,
    unique: parsed.data.rows.length,
    upserted: upserted.data,
  });
}

runScript(TAG, runImport);
