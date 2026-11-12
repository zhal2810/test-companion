import 'dotenv/config';
import { Err, Ok, Result } from '../src/core/result';
import { logger } from '../src/core/logger';
import { validateHex24, validateIntegerInRange } from '../src/core/validators';
import {
  readSupabaseConfig,
  requestSupabase,
  selectRows,
  type SupabaseConfig,
} from './_shared/supabase';
import { runScript } from './_shared/run';

const TAG = 'SNAPSHOT_COUNTRIES' as const;
const BATCH_SIZE = 200;
const RETENTION_DAYS = validateIntegerInRange(process.env.SNAPSHOT_RETENTION_DAYS, 1, 365, 7);
const COUNTRIES_QUERY =
  'select=country_id,country_wealth,current_population,active_population,average_development,specialized_item,production_bonus&limit=250';

interface SnapshotRow {
  readonly country_id: string;
  readonly captured_at: string;
  readonly wealth: number | null;
  readonly current_population: number | null;
  readonly active_population: number | null;
  readonly average_development: number | null;
  readonly specialized_item: string | null;
  readonly production_bonus: number | null;
}

interface SnapshotSummary {
  readonly capturedAt: string;
  readonly inserted: number;
  readonly pruned: boolean;
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function toNullableString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text.length > 0 ? text : null;
}

function toSnapshotRow(raw: unknown, capturedAt: string): Result<SnapshotRow> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return Err('Country row must be an object', 502, raw);
  }

  const row = raw as Record<string, unknown>;
  const countryId = validateHex24(row.country_id, 'country_id');
  if (!countryId.success) {
    return Err(countryId.error, countryId.code, countryId.details);
  }

  return Ok({
    country_id: countryId.data,
    captured_at: capturedAt,
    wealth: toNullableNumber(row.country_wealth),
    current_population: toNullableNumber(row.current_population),
    active_population: toNullableNumber(row.active_population),
    average_development: toNullableNumber(row.average_development),
    specialized_item: toNullableString(row.specialized_item),
    production_bonus: toNullableNumber(row.production_bonus),
  });
}

function buildSnapshotRows(rawRows: unknown[], capturedAt: string): Result<SnapshotRow[]> {
  const rows: SnapshotRow[] = [];
  let skipped = 0;

  for (const raw of rawRows) {
    const row = toSnapshotRow(raw, capturedAt);
    if (!row.success) {
      skipped += 1;
      logger.warn(TAG, `skip invalid country row: ${row.error}`, row.details);
      continue;
    }
    rows.push(row.data);
  }

  if (skipped > 0) {
    logger.warn(TAG, `skipped ${skipped} invalid country row(s)`);
  }
  if (rows.length === 0) {
    return Err('No valid country rows to snapshot', 422);
  }

  return Ok(rows);
}

async function readCountries(config: SupabaseConfig): Promise<Result<unknown[]>> {
  return selectRows<unknown>(config, 'countries', COUNTRIES_QUERY, 'read countries');
}

async function deleteTodaySnapshots(
  config: SupabaseConfig,
  todayStart: string
): Promise<Result<null>> {
  const path = `country_snapshots?captured_at=gte.${encodeURIComponent(todayStart)}`;
  const response = await requestSupabase(
    config,
    path,
    { method: 'DELETE', headers: { Prefer: 'return=minimal' } },
    'delete today snapshots'
  );
  if (!response.success) return Err(response.error, response.code, response.details);

  logger.info(TAG, `today snapshots cleared: ${todayStart}`);
  return Ok(null);
}

async function insertSnapshotBatch(
  config: SupabaseConfig,
  rows: SnapshotRow[]
): Promise<Result<number>> {
  const response = await requestSupabase(
    config,
    'country_snapshots',
    {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify(rows),
    },
    `insert ${rows.length} snapshot row(s)`
  );
  if (!response.success) return Err(response.error, response.code, response.details);

  return Ok(rows.length);
}

async function insertSnapshots(
  config: SupabaseConfig,
  rows: SnapshotRow[]
): Promise<Result<number>> {
  let inserted = 0;

  for (let index = 0; index < rows.length; index += BATCH_SIZE) {
    const batch = rows.slice(index, index + BATCH_SIZE);
    const result = await insertSnapshotBatch(config, batch);
    if (!result.success) {
      return Err(result.error, result.code, { inserted, details: result.details });
    }
    inserted += result.data;
  }

  return Ok(inserted);
}

async function pruneOldSnapshots(
  config: SupabaseConfig,
  retentionDays: number
): Promise<Result<null>> {
  const cutoff = new Date(Date.now() - retentionDays * 86400000).toISOString();
  const path = `country_snapshots?captured_at=lt.${encodeURIComponent(cutoff)}`;
  const response = await requestSupabase(
    config,
    path,
    { method: 'DELETE', headers: { Prefer: 'return=minimal' } },
    'prune old snapshots'
  );
  if (!response.success) return Err(response.error, response.code, response.details);

  logger.info(TAG, `pruned snapshots older than ${retentionDays} day(s)`);
  return Ok(null);
}

async function runSnapshotJob(): Promise<Result<SnapshotSummary>> {
  const config = readSupabaseConfig(process.env, 'countries');
  if (!config.success) return Err(config.error, config.code, config.details);

  const nowIso = new Date().toISOString();
  const todayStart = `${nowIso.slice(0, 10)}T00:00:00.000Z`;

  const countries = await readCountries(config.data);
  if (!countries.success) return Err(countries.error, countries.code, countries.details);
  if (countries.data.length === 0) {
    logger.warn(TAG, 'countries table empty; snapshot cancelled');
    return Ok({ capturedAt: nowIso, inserted: 0, pruned: false });
  }

  const rows = buildSnapshotRows(countries.data, nowIso);
  if (!rows.success) return Err(rows.error, rows.code, rows.details);

  const cleared = await deleteTodaySnapshots(config.data, todayStart);
  if (!cleared.success) return Err(cleared.error, cleared.code, cleared.details);

  const inserted = await insertSnapshots(config.data, rows.data);
  if (!inserted.success) return Err(inserted.error, inserted.code, inserted.details);

  const pruned = await pruneOldSnapshots(config.data, RETENTION_DAYS);
  if (!pruned.success) {
    return Err(pruned.error, pruned.code, { inserted: inserted.data, details: pruned.details });
  }

  return Ok({ capturedAt: nowIso, inserted: inserted.data, pruned: true });
}

runScript(TAG, runSnapshotJob);
