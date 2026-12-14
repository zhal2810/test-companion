import 'dotenv/config';
import { Err, Ok, Result } from '../src/core/result';
import { logger } from '../src/core/logger';
import {
  readResponseJson,
  readDbConfig,
  requestDb,
  type DbConfig,
} from './_shared/db';
import { runScript } from './_shared/run';

const TAG = 'CHECK_FACTORIES' as const;
const VALID_MODES = ['check', 'truncate'] as const;

type CheckMode = (typeof VALID_MODES)[number];

interface CheckSummary {
  readonly mode: CheckMode;
  readonly totalRows: string | null;
  readonly sample: unknown;
}

function readMode(value: string | undefined): Result<CheckMode> {
  const mode = (value || 'check').trim() as CheckMode;
  if (!VALID_MODES.includes(mode)) {
    return Err(`mode must be one of: ${VALID_MODES.join(', ')}`, 400, value);
  }
  return Ok(mode);
}

async function truncateFactories(config: DbConfig): Promise<Result<null>> {
  const response = await requestDb(
    config,
    'factories?owner_id=neq.',
    { method: 'DELETE', headers: { Prefer: 'return=representation' } },
    'truncate factories'
  );
  if (!response.success) return Err(response.error, response.code, response.details);

  logger.warn(TAG, 'factories table truncated');
  return Ok(null);
}

async function readFactorySample(config: DbConfig): Promise<Result<unknown>> {
  const response = await requestDb(
    config,
    'factories?select=owner_id,factory_id&limit=3',
    {},
    'read factory sample'
  );
  if (!response.success) return Err(response.error, response.code, response.details);
  return readResponseJson(response.data, 'read factory sample');
}

async function runCheck(): Promise<Result<CheckSummary>> {
  const config = readDbConfig(process.env, 'factories');
  if (!config.success) return Err(config.error, config.code, config.details);

  const mode = readMode(process.argv[2]);
  if (!mode.success) return Err(mode.error, mode.code, mode.details);

  if (mode.data === 'truncate') {
    const truncated = await truncateFactories(config.data);
    if (!truncated.success) return Err(truncated.error, truncated.code, truncated.details);
  }

  const countResponse = await requestDb(
    config.data,
    'factories?select=owner_id',
    { headers: { Prefer: 'count=exact' } },
    'count factories'
  );
  if (!countResponse.success) {
    return Err(countResponse.error, countResponse.code, countResponse.details);
  }

  const sample = await readFactorySample(config.data);
  if (!sample.success) return Err(sample.error, sample.code, sample.details);

  return Ok({
    mode: mode.data,
    totalRows: countResponse.data.headers.get('content-range'),
    sample: sample.data,
  });
}

runScript(TAG, runCheck);
