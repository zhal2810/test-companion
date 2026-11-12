import 'dotenv/config';
import { Err, Ok, Result } from '../src/core/result';
import { logger } from '../src/core/logger';
import { validateHex24, validateHttpUrl, validateIntegerInRange } from '../src/core/validators';
import { readResponseJson, readResponseText } from './_shared/supabase';
import { runScript } from './_shared/run';

const TAG = 'WAGE_INGEST' as const;
const DEFAULT_BASE = 'http://localhost:8788';
const DEFAULT_COUNTRY_ID = '6813b6d546e731854c7ac829';

interface WageIngestConfig {
  readonly base: string;
  readonly countryId: string;
  readonly pages: number;
}

interface WagePage {
  readonly done: boolean;
  readonly nextCursor: string | null;
}

interface WageSummary {
  readonly rounds: number;
}

function readConfig(): Result<WageIngestConfig> {
  const base = validateHttpUrl(process.env.INGEST_BASE || DEFAULT_BASE, 'INGEST_BASE');
  if (!base.success) return Err(base.error, base.code, base.details);

  const countryId = validateHex24(process.env.COUNTRY_ID || DEFAULT_COUNTRY_ID, 'COUNTRY_ID');
  if (!countryId.success) return Err(countryId.error, countryId.code, countryId.details);

  return Ok({
    base: base.data,
    countryId: countryId.data,
    pages: validateIntegerInRange(process.argv[2], 1, 500, 40),
  });
}

async function fetchWagePage(
  config: WageIngestConfig,
  cursor: string | null
): Promise<Result<WagePage>> {
  const url = new URL(`${config.base}/api/tracker/wage-ingest`);
  url.searchParams.set('countryId', config.countryId);
  url.searchParams.set('pages', String(config.pages));
  if (cursor) url.searchParams.set('cursor', cursor);

  let response: Response;
  try {
    response = await fetch(url.toString());
  } catch (error) {
    logger.error(TAG, 'fetch wage page: network error', error);
    return Err('Network error fetching wage page', 502, error);
  }

  if (!response.ok) {
    const body = await readResponseText(response);
    logger.error(TAG, `fetch wage page: HTTP ${response.status}`, body.slice(0, 300));
    return Err(`Wage ingest failed with HTTP ${response.status}`, response.status, body.slice(0, 300));
  }

  const payload = await readResponseJson(response, 'fetch wage page');
  if (!payload.success) return Err(payload.error, payload.code, payload.details);
  if (!payload.data || typeof payload.data !== 'object') {
    return Err('Wage ingest response must be an object', 502, payload.data);
  }

  const body = payload.data as Record<string, unknown>;
  if (body.success !== true) {
    const message = typeof body.error === 'string' ? body.error : 'Wage ingest returned success=false';
    return Err(message, response.status || 502, body);
  }
  if (!body.data || typeof body.data !== 'object') {
    return Err('Wage ingest response.data must be an object', 502, body.data);
  }

  const data = body.data as Record<string, unknown>;
  return Ok({
    done: data.done === true,
    nextCursor: typeof data.nextCursor === 'string' ? data.nextCursor : null,
  });
}

async function runWageIngest(): Promise<Result<WageSummary>> {
  const config = readConfig();
  if (!config.success) return Err(config.error, config.code, config.details);

  let cursor: string | null = null;
  let rounds = 0;

  while (true) {
    const startedAt = Date.now();
    const page = await fetchWagePage(config.data, cursor);
    if (!page.success) {
      return Err(page.error, page.code, { rounds, details: page.details });
    }

    rounds += 1;
    logger.info(TAG, `round ${rounds}: done=${page.data.done} cursor=${page.data.nextCursor ? 'yes' : '-'}`, {
      durationMs: Date.now() - startedAt,
    });

    if (page.data.done || !page.data.nextCursor) break;
    cursor = page.data.nextCursor;
  }

  return Ok({ rounds });
}

runScript(TAG, runWageIngest);
