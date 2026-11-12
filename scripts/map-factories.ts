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
import { callOfficial } from './_shared/warera';
import { runScript } from './_shared/run';

const TAG = 'MAP_FACTORIES' as const;
const BATCH_SIZE = 500;
const DEFAULT_DELAY_MS = 120;

interface DelayState {
  ms: number;
}

interface MapSummary {
  readonly mapped: number;
  readonly deleted: number;
  readonly failed: number;
  readonly rounds: number;
}

type MapOutcome = 'mapped' | 'deleted' | 'skipped';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function loadRegionMap(config: SupabaseConfig): Promise<Result<Map<string, string>>> {
  const rows = await selectRows<Record<string, unknown>>(
    config,
    'regions',
    'select=region_id,country_id',
    'load region map'
  );
  if (!rows.success) return Err(rows.error, rows.code, rows.details);

  const regionToCountry = new Map<string, string>();
  for (const row of rows.data) {
    regionToCountry.set(String(row.region_id), String(row.country_id));
  }

  return Ok(regionToCountry);
}

async function loadUnmappedFactories(config: SupabaseConfig): Promise<Result<string[]>> {
  const rows = await selectRows<Record<string, unknown>>(
    config,
    'factories',
    `region_id=eq.&select=factory_id&order=factory_id.desc&limit=${BATCH_SIZE}`,
    'load unmapped factories'
  );
  if (!rows.success) return Err(rows.error, rows.code, rows.details);

  const ids: string[] = [];
  for (const row of rows.data) {
    const id = validateHex24(row.factory_id, 'factory_id');
    if (id.success) ids.push(id.data);
  }

  return Ok(ids);
}

function extractCompany(payload: unknown): Record<string, unknown> | null {
  const record = isRecord(payload) ? payload : {};
  const result = isRecord(record.result) ? record.result : record;
  const company = isRecord(result.data) ? result.data : result;
  return isRecord(company) ? company : null;
}

async function patchFactory(
  config: SupabaseConfig,
  factoryId: string,
  company: Record<string, unknown>,
  regionToCountry: Map<string, string>
): Promise<Result<null>> {
  const regionId = validateHex24(company.region, 'region_id');
  if (!regionId.success) {
    logger.warn(TAG, `skip factory ${factoryId}: invalid region`, company.region);
    return Ok(null);
  }

  const response = await requestSupabase(
    config,
    `factories?factory_id=eq.${factoryId}`,
    {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        region_id: regionId.data,
        country_id: regionToCountry.get(regionId.data) || '',
        owner_id: company.user || '',
        item_code: company.itemCode || '',
        name: company.name || '',
        worker_count: company.workerCount || 0,
        production: company.production || 0,
        concrete_invested: company.concreteInvested || 0,
        is_full: !!company.isFull,
        updated_at: new Date().toISOString(),
      }),
    },
    `patch factory ${factoryId}`
  );
  if (!response.success) return Err(response.error, response.code, response.details);

  return Ok(null);
}

async function deleteFactory(config: SupabaseConfig, factoryId: string): Promise<Result<null>> {
  const response = await requestSupabase(
    config,
    `factories?factory_id=eq.${factoryId}`,
    { method: 'DELETE', headers: { Prefer: 'return=minimal' } },
    `delete factory ${factoryId}`
  );
  if (!response.success) return Err(response.error, response.code, response.details);

  return Ok(null);
}

async function mapFactory(
  config: SupabaseConfig,
  factoryId: string,
  regionToCountry: Map<string, string>,
  delayState: DelayState
): Promise<Result<MapOutcome>> {
  const response = await callOfficial('company.getById', { companyId: factoryId }, { timeoutMs: 8000 });

  if (!response.success) {
    if (response.code === 404) {
      const deleted = await deleteFactory(config, factoryId);
      if (!deleted.success) return Err(deleted.error, deleted.code, deleted.details);
      return Ok('deleted');
    }

    if (response.code === 429) {
      delayState.ms = Math.min(1000, delayState.ms + 100);
    }

    logger.warn(TAG, `factory ${factoryId}: transient failure`, response.error);
    return Ok('skipped');
  }

  const company = extractCompany(response.data);
  if (!company || !company.region) {
    return Ok('skipped');
  }

  const patched = await patchFactory(config, factoryId, company, regionToCountry);
  if (!patched.success) return Err(patched.error, patched.code, patched.details);

  return Ok('mapped');
}

async function runRound(
  config: SupabaseConfig,
  factoryIds: string[],
  concurrency: number,
  regionToCountry: Map<string, string>,
  delayState: DelayState
): Promise<{ mapped: number; deleted: number; failed: number }> {
  let index = 0;
  let mapped = 0;
  let deleted = 0;
  let failed = 0;

  const worker = async (): Promise<void> => {
    while (index < factoryIds.length) {
      const factoryId = factoryIds[index];
      index += 1;

      const result = await mapFactory(config, factoryId, regionToCountry, delayState);
      if (!result.success) {
        failed += 1;
        logger.error(TAG, `factory failed: ${factoryId}`, result.details);
      } else if (result.data === 'mapped') {
        mapped += 1;
      } else if (result.data === 'deleted') {
        deleted += 1;
      }

      await delay(delayState.ms);
    }
  };

  const workerCount = Math.min(concurrency, factoryIds.length);
  await Promise.all(Array.from({ length: workerCount }, worker));

  return { mapped, deleted, failed };
}

async function runMapping(): Promise<Result<MapSummary>> {
  const config = readSupabaseConfig(process.env, 'factories');
  if (!config.success) return Err(config.error, config.code, config.details);

  const concurrency = validateIntegerInRange(process.argv[2], 1, 20, 5);
  const maxRounds = validateIntegerInRange(process.argv[3], 1, 10000, 2000);

  const regions = await loadRegionMap(config.data);
  if (!regions.success) return Err(regions.error, regions.code, regions.details);

  let mapped = 0;
  let deleted = 0;
  let failed = 0;
  let rounds = 0;
  const delayState: DelayState = { ms: DEFAULT_DELAY_MS };

  while (rounds < maxRounds) {
    const factories = await loadUnmappedFactories(config.data);
    if (!factories.success) return Err(factories.error, factories.code, factories.details);
    if (factories.data.length === 0) break;

    rounds += 1;
    const beforeMapped = mapped;
    const beforeDeleted = deleted;
    const round = await runRound(
      config.data,
      factories.data,
      concurrency,
      regions.data,
      delayState
    );

    mapped += round.mapped;
    deleted += round.deleted;
    failed += round.failed;

    logger.info(TAG, `round ${rounds}`, {
      mapped,
      deleted,
      failed,
      batch: factories.data.length,
      delayMs: delayState.ms,
    });

    if (mapped === beforeMapped && deleted === beforeDeleted) {
      logger.warn(TAG, `no progress in round ${rounds}; stopping`);
      break;
    }
  }

  return Ok({ mapped, deleted, failed, rounds });
}

runScript(TAG, runMapping);
