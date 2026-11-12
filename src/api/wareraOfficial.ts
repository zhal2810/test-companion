// src/api/wareraOfficial.ts
import { createAPIClient } from '@wareraprojects/api';
import { Result, Ok, Err } from '../core/result';
import { logger } from '../core/logger';
import { requestJson } from './httpClient';

const BATCH_BASES = ['https://api2.warera.io'];

const clientCache = new Map<string, any>();

/**
 * 1. Resolusi Token Aktif
 */
export function resolveActiveToken(_token?: string | null): string {
  return '';
}

/**
 * 2. Factory Instance Client (Cached by Token)
 */
export function getWareraClient(token?: string | null): any {
  const activeToken = resolveActiveToken(token);
  const cacheKey = activeToken || '__public__';

  if (!clientCache.has(cacheKey)) {
    const client = createAPIClient({
      apiKey: activeToken || undefined,
    });
    clientCache.set(cacheKey, client);
  }

  return clientCache.get(cacheKey);
}

/**
 * 3. Eksekusi Prosedur Resmi dengan Explicit Error Handling & Logging
 */
export async function executeOfficialProcedure<T = any>(
  router: string,
  method: string,
  input?: unknown,
  token?: string | null
): Promise<Result<T>> {
  const startTime = Date.now();
  const procedure = `${router}.${method}`;
  logger.info('API_REQUEST', `Executing official tRPC procedure: ${procedure}`);

  try {
    const client = getWareraClient(token);
    if (!client[router] || typeof client[router][method] !== 'function') {
      logger.error('SYS_ERROR', `Procedure ${procedure} not found on official client`);
      return Err(`Procedure ${procedure} is not registered`, 404);
    }

    const data: T = await client[router][method](input);
    const duration = Date.now() - startTime;
    logger.info('API_RESPONSE', `${procedure} succeeded in ${duration}ms`);
    return Ok(data, { durationMs: duration });
  } catch (err: any) {
    const duration = Date.now() - startTime;
    return handleProcedureError(procedure, err, duration);
  }
}

/**
 * 4. Error Handler Spesifik untuk tRPC WarEra
 */
function handleProcedureError(procedure: string, err: any, duration: number): Result<never> {
  const msg = err?.message || 'Unknown upstream error';

  if (msg.includes('401') || msg.includes('UNAUTHORIZED') || msg.includes('Unauthorized')) {
    logger.warn('AUTH_REFUSED', `${procedure} rejected: Unauthorized (token missing or invalid)`);
    return Err('Authentication required. Please check your API token.', 401, { procedure });
  }

  if (msg.includes('429') || msg.includes('TOO_MANY_REQUESTS')) {
    logger.error('RATE_LIMIT_HIT', `${procedure} throttled by game server (429) after ${duration}ms`);
    return Err('Rate limit exceeded. Please slow down requests.', 429, { procedure });
  }

  logger.error('SYS_ERROR', `${procedure} failed in ${duration}ms: ${msg}`);
  return Err(msg, 502, { procedure, raw: err });
}

export interface WareraBatchCall {
  readonly procedure: string;
  readonly input: unknown;
}

export async function executeOfficialBatch(
  calls: WareraBatchCall[],
  timeoutMs = 15000
): Promise<Result<unknown[]>> {
  if (calls.length === 0) return Ok([]);

  const procedures = calls.map((call) => call.procedure).join(',');
  const body: Record<string, unknown> = {};
  calls.forEach((call, index) => {
    body[String(index)] = call.input ?? {};
  });

  let lastStatus = 502;
  let lastError: unknown = null;

  for (const base of BATCH_BASES) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await requestJson<unknown>(`${base}/trpc/${procedures}?batch=1`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
        context: `batch ${procedures}`,
      });

      if (response.success) {
        if (!Array.isArray(response.data)) {
          return Err(`Batch response for ${procedures} must be an array`, 502, response.data);
        }
        return Ok(response.data);
      }

      lastStatus = response.code;
      lastError = response.details;
    } finally {
      clearTimeout(timer);
    }
  }

  logger.error('SYS_ERROR', `batch ${procedures}: all bases failed`, lastError);
  return Err(`Batch ${procedures} failed (status ${lastStatus || 502})`, lastStatus || 502, lastError);
}
