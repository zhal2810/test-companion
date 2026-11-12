import 'dotenv/config';
import { Err, Ok, Result } from '../src/core/result';
import { logger } from '../src/core/logger';
import { validateHex24, validateIntegerInRange } from '../src/core/validators';
import { readSupabaseConfig, selectRows, upsertRows, type SupabaseConfig } from './_shared/supabase';
import { callCommunity } from './_shared/warera';
import { runScript } from './_shared/run';

const TAG = 'WORK_STATS_INGEST' as const;
const WINDOW_FROM = '2026-10-01';
const PAGE_SIZE = 1000;
const MAX_OWNERS = 500000;
const ISO_DAY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const CONCURRENCY = validateIntegerInRange(process.argv[2], 1, 10, 3);
const DELAY_MS = validateIntegerInRange(process.argv[3], 0, 5000, 250);

type WorkStatsRow = {
  company_id: string;
  daily_date: string;
  total: number;
  wage: number;
  employee_prod: number;
  self_work: number;
  automated_engine: number;
};

interface OwnerIngestResult {
  readonly companies: number;
  readonly rows: number;
  readonly skipped: boolean;
}

interface IngestSummary {
  readonly owners: number;
  readonly companies: number;
  readonly rows: number;
  readonly skipped: number;
  readonly failed: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function toIsoDay(value: unknown): string | null {
  const text = String(value ?? '').slice(0, 10);
  return ISO_DAY_REGEX.test(text) ? text : null;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractList(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (!isRecord(payload)) return [];

  for (const key of ['data', 'result', 'items']) {
    const value = payload[key];
    if (Array.isArray(value)) return value;
    const nested = extractList(value);
    if (nested.length > 0) return nested;
  }

  return [];
}

async function hasRecentWork(ownerId: string): Promise<Result<boolean>> {
  const response = await callCommunity('work.getStatsByUserId', { userId: ownerId });
  if (!response.success) return Err(response.error, response.code, response.details);

  const stats = extractList(response.data);
  const active = stats.some((entry) => {
    if (!isRecord(entry)) return false;
    const day = toIsoDay(entry.dailyDate ?? entry.date);
    return toNumber(entry.wage) > 0 && day !== null && day >= WINDOW_FROM;
  });

  return Ok(active);
}

function toWorkStatsRow(companyId: string, raw: unknown): WorkStatsRow | null {
  if (!isRecord(raw)) return null;

  const day = toIsoDay(raw.dailyDate ?? raw.date);
  if (!day || day < WINDOW_FROM) return null;

  return {
    company_id: companyId,
    daily_date: day,
    total: toNumber(raw.total),
    wage: toNumber(raw.wage),
    employee_prod: toNumber(raw.employeeProd),
    self_work: toNumber(raw.selfWork),
    automated_engine: toNumber(raw.automatedEngine),
  };
}

async function loadCompanyStats(companyId: string): Promise<Result<unknown[]>> {
  const response = await callCommunity('work.getStatsByCompany', { companyId, days: 31 });
  if (!response.success) return Err(response.error, response.code, response.details);
  return Ok(extractList(response.data));
}

async function ingestFactory(config: SupabaseConfig, companyId: string): Promise<Result<number>> {
  const stats = await loadCompanyStats(companyId);
  if (!stats.success) return Err(stats.error, stats.code, stats.details);

  const rows = stats.data
    .map((raw) => toWorkStatsRow(companyId, raw))
    .filter((row): row is WorkStatsRow => row !== null);
  if (rows.length === 0) return Ok(0);

  const saved = await upsertRows(
    config,
    'work_daily',
    rows.map((row) => ({ ...row })),
    'company_id,daily_date',
    `upsert work_daily ${companyId}`
  );
  if (!saved.success) return Err(saved.error, saved.code, saved.details);

  return Ok(saved.data);
}

async function ingestOwner(
  config: SupabaseConfig,
  ownerId: string,
  factoryIds: string[]
): Promise<Result<OwnerIngestResult>> {
  const active = await hasRecentWork(ownerId);
  if (!active.success) return Err(active.error, active.code, active.details);
  if (!active.data) return Ok({ companies: 0, rows: 0, skipped: true });

  let companies = 0;
  let rows = 0;

  for (const factoryId of factoryIds) {
    const result = await ingestFactory(config, factoryId);
    if (!result.success) {
      return Err(result.error, result.code, { ownerId, factoryId, companies, rows, details: result.details });
    }

    companies += 1;
    rows += result.data;
    await delay(DELAY_MS);
  }

  return Ok({ companies, rows, skipped: false });
}

async function loadOwners(config: SupabaseConfig): Promise<Result<Map<string, string[]>>> {
  const owners = new Map<string, string[]>();
  let invalidRows = 0;

  for (let offset = 0; offset < MAX_OWNERS; offset += PAGE_SIZE) {
    const rows = await selectRows<Record<string, unknown>>(
      config,
      'factories',
      `select=owner_id,factory_id&country_id=neq.&order=owner_id.asc&limit=${PAGE_SIZE}&offset=${offset}`,
      'load factory owners'
    );
    if (!rows.success) return Err(rows.error, rows.code, rows.details);

    for (const row of rows.data) {
      const ownerId = validateHex24(row.owner_id, 'owner_id');
      const factoryId = validateHex24(row.factory_id, 'factory_id');
      if (!ownerId.success || !factoryId.success) {
        invalidRows += 1;
        continue;
      }

      const factoryIds = owners.get(ownerId.data) ?? [];
      factoryIds.push(factoryId.data);
      owners.set(ownerId.data, factoryIds);
    }

    if (rows.data.length < PAGE_SIZE) break;
  }

  if (invalidRows > 0) {
    logger.warn(TAG, `skipped ${invalidRows} factory row(s) with invalid owner/factory id`);
  }

  return Ok(owners);
}

async function runWorkers(
  config: SupabaseConfig,
  entries: Array<[string, string[]]>
): Promise<IngestSummary> {
  let done = 0;
  let companies = 0;
  let rows = 0;
  let skipped = 0;
  let failed = 0;
  let index = 0;

  const worker = async (): Promise<void> => {
    while (index < entries.length) {
      const [ownerId, factoryIds] = entries[index];
      index += 1;
      done += 1;

      const result = await ingestOwner(config, ownerId, factoryIds);
      if (!result.success) {
        failed += 1;
        logger.error(TAG, `owner failed: ${ownerId}`, result.details);
      } else {
        companies += result.data.companies;
        rows += result.data.rows;
        skipped += result.data.skipped ? 1 : 0;
      }

      if (done % 50 === 0) {
        logger.info(TAG, `progress ${done}/${entries.length}`, { companies, rows, skipped, failed });
      }
    }
  };

  const workerCount = Math.min(CONCURRENCY, entries.length);
  await Promise.all(Array.from({ length: workerCount }, worker));

  return { owners: done, companies, rows, skipped, failed };
}

async function runWorkStatsIngest(): Promise<Result<IngestSummary>> {
  const config = readSupabaseConfig(process.env, 'work_daily');
  if (!config.success) return Err(config.error, config.code, config.details);

  logger.info(TAG, 'loading factory owners');
  const owners = await loadOwners(config.data);
  if (!owners.success) return Err(owners.error, owners.code, owners.details);
  logger.info(TAG, `owners loaded: ${owners.data.size}`);

  const entries = [...owners.data.entries()];
  if (entries.length === 0) {
    return Ok({ owners: 0, companies: 0, rows: 0, skipped: 0, failed: 0 });
  }

  return Ok(await runWorkers(config.data, entries));
}

runScript(TAG, runWorkStatsIngest);
