import 'dotenv/config';
import { readFileSync, statSync } from 'node:fs';
import { Err, Ok, Result } from '../src/core/result';
import { logger } from '../src/core/logger';
import { validateHex24, validateIntegerInRange } from '../src/core/validators';
import { readSupabaseConfig, upsertRows, type SupabaseConfig } from './_shared/supabase';
import { runScript } from './_shared/run';

const TAG = 'IMPORT_USER_PROFILES' as const;
const DEFAULT_CSV_PATH = 'test_data/user_profile_pilihan.csv';

interface ImportSummary {
  readonly file: string;
  readonly lines: number;
  readonly invalid: number;
  readonly unique: number;
  readonly upserted: number;
}

/** Parser CSV minimal: dukung field berkutip (nama/URL bisa mengandung koma). */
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

function parseProfileRows(
  raw: string,
  updatedAt: string
): Result<{ rows: Record<string, unknown>[]; lines: number; invalid: number }> {
  const map = new Map<string, Record<string, unknown>>();
  let lines = 0;
  let invalid = 0;

  const header = splitCsvLine(raw.split(/\r?\n/, 1)[0] || '');
  const index = (name: string): number => header.indexOf(name);

  const iUser = index('userId');
  const iName = index('username');
  const iCountry = index('countryId');
  const iLevel = index('level');
  const iPrestige = index('prestigeLevel');
  const iRank = index('militaryRank');
  const iDamage = index('damagesCount');
  const iAvatar = index('avatarUrl');

  if (iUser < 0 || iName < 0) {
    return Err('CSV header tidak memuat userId/username', 422, header);
  }

  const body = raw.split(/\r?\n/).slice(1);
  for (const line of body) {
    const text = line.trim();
    if (!text) continue;
    lines += 1;

    const parts = splitCsvLine(text);
    const userId = validateHex24(parts[iUser], 'user_id');
    if (!userId.success) {
      invalid += 1;
      continue;
    }

    const countryRaw = iCountry >= 0 ? parts[iCountry] : '';
    const countryId = validateHex24(countryRaw, 'country_id');

    map.set(userId.data, {
      user_id: userId.data,
      username: parts[iName] || 'Unknown',
      country_id: countryId.success ? countryId.data : '',
      level: Math.trunc(num(parts[iLevel])),
      prestige_level: Math.trunc(num(parts[iPrestige])),
      military_rank: Math.trunc(num(parts[iRank])),
      damages_count: num(parts[iDamage]),
      avatar_url: iAvatar >= 0 ? parts[iAvatar] || '' : '',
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
    const result = await upsertRows(config, 'user_profiles', batch, 'user_id', `upsert user_profiles batch ${index}`);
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
  const batchSize = validateIntegerInRange(process.argv[3], 1, 5000, 500);

  const raw = readCsvFile(csvPath);
  if (!raw.success) return Err(raw.error, raw.code, raw.details);

  const parsed = parseProfileRows(raw.data, new Date().toISOString());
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
