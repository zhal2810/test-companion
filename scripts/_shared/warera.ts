import { Err, Ok, Result } from '../../src/core/result';
import { logger } from '../../src/core/logger';
import { readResponseJson, readResponseText } from './supabase';

const TAG = 'SCRIPT_API' as const;
const API_BASES = ['https://api2.warera.io', 'https://api4.warera.io'];
const COMMUNITY_BASE = 'https://warera.realmarijn.nl';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

export interface WareraCallOptions {
  readonly bases?: string[];
  readonly timeoutMs?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getOwnerToken(): string {
  return process.env.OWNER_API_TOKEN || '';
}

function buildHeaders(includeApiKey: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'User-Agent': USER_AGENT,
  };
  const token = getOwnerToken();
  if (includeApiKey && token) headers['X-API-Key'] = token;
  return headers;
}

export async function callCommunity(
  procedure: string,
  input: unknown,
  timeoutMs: number = 30000
): Promise<Result<unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let response: Response;
    try {
      response = await fetch(`${COMMUNITY_BASE}/api/proxy/${procedure}`, {
        method: 'POST',
        headers: buildHeaders(false),
        body: JSON.stringify(input ?? {}),
        signal: controller.signal,
      });
    } catch (error) {
      logger.error(TAG, `${procedure}: community network error`, error);
      return Err(`Community network error during ${procedure}`, 502, error);
    }

    if (!response.ok) {
      const body = await readResponseText(response);
      logger.error(TAG, `${procedure}: community HTTP ${response.status}`, body.slice(0, 300));
      return Err(
        `${procedure} failed with community HTTP ${response.status}`,
        response.status,
        body.slice(0, 300)
      );
    }

    const payload = await readResponseJson(response, `${procedure} community`);
    if (!payload.success) return Err(payload.error, payload.code, payload.details);
    if (!isRecord(payload.data) || payload.data.ok !== true || !('data' in payload.data)) {
      logger.warn(TAG, `${procedure}: unexpected community response schema`, payload.data);
      return Err(`Unexpected community response schema from ${procedure}`, 502, payload.data);
    }

    const body = payload.data.data;
    return Ok(isRecord(body) && 'result' in body ? body : { result: body });
  } finally {
    clearTimeout(timer);
  }
}

export async function callOfficial(
  procedure: string,
  input: unknown,
  options: WareraCallOptions = {}
): Promise<Result<unknown>> {
  const bases = options.bases ?? API_BASES;
  const timeoutMs = options.timeoutMs ?? 12000;
  let lastStatus = 0;
  let lastError: unknown = null;

  for (const base of bases) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(`${base}/trpc/${procedure}`, {
        method: 'POST',
        headers: buildHeaders(true),
        body: JSON.stringify(input ?? {}),
        signal: controller.signal,
      });

      if (response.status === 429) {
        lastStatus = 429;
        lastError = 'rate limited';
        continue;
      }

      if (!response.ok) {
        lastStatus = response.status;
        lastError = await readResponseText(response);
        continue;
      }

      const payload = await readResponseJson(response, `${procedure} official`);
      if (!payload.success) {
        lastStatus = payload.code;
        lastError = payload.details;
        continue;
      }
      if (!isRecord(payload.data) || !('result' in payload.data)) {
        logger.warn(TAG, `${procedure}: unexpected official response schema`, payload.data);
        return Err(`Unexpected official response schema from ${procedure}`, 502, payload.data);
      }

      return Ok(payload.data);
    } catch (error) {
      lastStatus = 502;
      lastError = error;
    } finally {
      clearTimeout(timer);
    }
  }

  logger.error(TAG, `${procedure}: all official bases failed`, lastError);
  return Err(`${procedure} failed (status ${lastStatus || 502})`, lastStatus || 502, lastError);
}

export async function callWarera(
  procedure: string,
  input: unknown,
  options: WareraCallOptions = {}
): Promise<Result<unknown>> {
  const official = await callOfficial(procedure, input, options);
  if (official.success) return official;

  logger.warn(TAG, `${procedure}: official failed, trying community`, official.error);
  return callCommunity(procedure, input, options.timeoutMs ?? 15000);
}
