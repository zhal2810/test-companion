import 'dotenv/config';
import { Err, Ok, Result } from '../src/core/result';
import { validateHex24 } from '../src/core/validators';
import { callOfficial } from './_shared/warera';
import { runScript } from './_shared/run';

const TAG = 'PROBE_API' as const;
const DEFAULT_COMPANY_ID = '6ad72e016c40525bff76ad37';

interface ProbeResult {
  readonly companyId: string;
  readonly data: unknown;
}

async function probeCompany(): Promise<Result<ProbeResult>> {
  const companyId = validateHex24(process.argv[2] || DEFAULT_COMPANY_ID, 'companyId');
  if (!companyId.success) return Err(companyId.error, companyId.code, companyId.details);

  const response = await callOfficial(
    'company.getById',
    { companyId: companyId.data },
    { timeoutMs: 15000 }
  );
  if (!response.success) return Err(response.error, response.code, response.details);

  return Ok({ companyId: companyId.data, data: response.data });
}

runScript(TAG, probeCompany);
