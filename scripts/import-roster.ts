import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { Err, Ok, Result } from '../src/core/result';
import { logger } from '../src/core/logger';
import { validateHex24, validateIntegerInRange } from '../src/core/validators';
import { readSupabaseConfig, upsertRows, type SupabaseConfig } from './_shared/supabase';
import { runScript } from './_shared/run';

const TAG = 'IMPORT_ROSTER' as const;
const DEFAULT_CSV_PATH = 'test_data/roster_pemain_aktif.csv';

interface ImportSummary {
  readonly file: string;
  readonly lines: number;
  readonly invalid: number;
  readonly unique: number;
  readonly upserted: number;
}

/** Parser CSV minimal: dukung field berkutip (nama karyawan bisa mengandung koma). */
function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out.map((part) => part.trim());
}

function readCsvFile(path: string): Result<string> {
  try {
    return Ok(readFileSync(path, 'utf8'));
  } catch (error) {
    logger.error(TAG, `failed reading CSV: ${path}`, error);
    return Err(`Failed to read CSV file: ${path}`, 500, error);
  }
}

function num(value: string | undefined): number {
  const n = Number(String(value ?? '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

function parseRosterRows(
  raw: string,
  updatedAt: string
): Result<{ rows: Record<string, unknown>[]; lines: number; invalid: number }> {
  const map = new Map<string, Record<string, unknown>>();
  let lines = 0;
  let invalid = 0;

  const header = splitCsvLine(raw.split(/\r?\n/, 1)[0] || '');
  const index = (name: string): number => header.indexOf(name);

  const iEmployee = index('employee_id');
  const iCompany = index('company_id');
  const iOwner = index('owner_id');
  const iName = index('employee_name');
  const iAge = index('age');
  const iWage = index('wage');
  const iProd = index('estimated_production');
  const iItem = index('item_code');
  const iRetire = index('retire_in_days');

  if (iEmployee < 0 || iCompany < 0 || iOwner < 0) {
    return Err('CSV header tidak memuat employee_id/company_id/owner_id', 422, header);
  }

  const body = raw.split(/\r?\n/).slice(1);
  for (const line of body) {
    const text = line.trim();
    if (!text) continue;
    lines += 1;

    const parts = splitCsvLine(text);
    const employeeId = validateHex24(parts[iEmployee], 'employee_id');
    const companyId = validateHex24(parts[iCompany], 'company_id');
    const ownerId = validateHex24(parts[iOwner], 'owner_id');
    if (!employeeId.success || !companyId.success || !ownerId.success) {
      invalid += 1;
      continue;
    }

    map.set(employeeId.data, {
      employee_id: employeeId.data,
      company_id: companyId.data,
      owner_id: ownerId.data,
      employee_name: parts[iName] || 'Unknown',
      age: Math.trunc(num(parts[iAge])),
      wage: num(parts[iWage]),
      estimated_production: num(parts[iProd]),
      item_code: iItem >= 0 ? parts[iItem] || '' : '',
      retire_in_days: Math.trunc(num(parts[iRetire])),
      updated_at: updatedAt,
    });
  }

  return Ok({ rows: [...map.values()], lines, invalid });
}

async function upsertBatches(
  config: SupabaseConfig,
  rows: Record<string, unknown>[],
  batchSize: number
): Promise<Result<number>> {
  let upserted = 0;

  for (let index = 0; index < rows.length; index += batchSize) {
    const batch = rows.slice(index, index + batchSize);
    const result = await upsertRows(config, 'active_roster', batch, 'employee_id', `upsert active_roster batch ${index}`);
    if (!result.success) {
      return Err(result.error, result.code, { upserted, details: result.details });
    }

    upserted += result.data;
    logger.info(TAG, `upserted ${upserted}/${rows.length}`);
  }

  return Ok(upserted);
}

async function runImport(): Promise<Result<ImportSummary>> {
  const config = readSupabaseConfig(process.env, 'active_roster');
  if (!config.success) return Err(config.error, config.code, config.details);

  const csvPath = process.argv[2] || DEFAULT_CSV_PATH;
  const batchSize = validateIntegerInRange(process.argv[3], 1, 5000, 500);

  const raw = readCsvFile(csvPath);
  if (!raw.success) return Err(raw.error, raw.code, raw.details);

  const parsed = parseRosterRows(raw.data, new Date().toISOString());
  if (!parsed.success) return Err(parsed.error, parsed.code, parsed.details);

  logger.info(
    TAG,
    `file=${csvPath} lines=${parsed.data.lines} invalid=${parsed.data.invalid} unique=${parsed.data.rows.length}`
  );

  const upserted = await upsertBatches(config.data, parsed.data.rows, batchSize);
  if (!upserted.success) return Err(upserted.error, upserted.code, upserted.details);

  return Ok({
    file: csvPath,
    lines: parsed.data.lines,
    invalid: parsed.data.invalid,
    unique: parsed.data.rows.length,
    upserted: upserted.data,
  });
}

runScript(TAG, runImport);
