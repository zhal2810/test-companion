import 'dotenv/config';
import { Err, Ok, Result } from '../src/core/result';
import { validateHex24 } from '../src/core/validators';
import { callOfficial } from './_shared/warera';
import { runScript } from './_shared/run';

const TAG = 'PROBE_API' as const;
const DEFAULT_COMPANY_ID = '6ad7934893a881f75292c8a7';
const DEFAULT_DELAY_MS = 80;

interface RateProbe {
  readonly companyId: string;
  readonly data: unknown;
}

function readCompanyIds(): Result<string[]> {
  const rawIds = process.argv.slice(2);
  const candidates = rawIds.length > 0 ? rawIds : [DEFAULT_COMPANY_ID];
  const ids: string[] = [];

  for (const candidate of candidates) {
    const id = validateHex24(candidate, 'companyId');
    if (!id.success) return Err(id.error, id.code, id.details);
    ids.push(id.data);
  }

  return Ok(ids);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function probeCompany(companyId: string, index: number): Promise<Result<RateProbe>> {
  await delay(index * DEFAULT_DELAY_MS);

  const response = await callOfficial('company.getById', { companyId }, { timeoutMs: 15000 });
  if (!response.success) return Err(response.error, response.code, response.details);

  return Ok({ companyId, data: response.data });
}

async function probeRates(): Promise<Result<{ probes: RateProbe[] }>> {
  const ids = readCompanyIds();
  if (!ids.success) return Err(ids.error, ids.code, ids.details);

  const settled = await Promise.all(ids.data.map((id, index) => probeCompany(id, index)));
  const probes: RateProbe[] = [];

  for (const result of settled) {
    if (!result.success) return Err(result.error, result.code, result.details);
    probes.push(result.data);
  }

  return Ok({ probes });
}

runScript(TAG, probeRates);
