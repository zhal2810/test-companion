import { Err, Ok, Result } from '../core/result';
import { logger, type LogTag } from '../core/logger';

export interface RequestOptions extends RequestInit {
  tag?: LogTag;
  context?: string;
}

interface Envelope<T> {
  success?: boolean;
  data?: T;
  error?: string;
}

type QueryValue = string | number | boolean | null | undefined;

async function readResponseText(response: Response, context: string): Promise<string> {
  try {
    return await response.text();
  } catch (error) {
    logger.warn('SYS_ERROR', `${context}: failed reading response body`, error);
    return '';
  }
}

function parseJson(text: string, context: string): Result<unknown> {
  if (!text) return Ok(null);
  try {
    return Ok(JSON.parse(text));
  } catch (error) {
    logger.error('SYS_ERROR', `${context}: invalid JSON response`, error);
    return Err(`Invalid JSON response from ${context}`, 502, error);
  }
}

export function withQuery(path: string, params: Record<string, QueryValue>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === '') continue;
    search.set(key, String(value));
  }
  const query = search.toString();
  return query ? `${path}?${query}` : path;
}

export async function requestJson<T = unknown>(
  url: string,
  options: RequestOptions = {}
): Promise<Result<T>> {
  const { tag = 'API_REQUEST', context = url, ...init } = options;
  logger.info(tag, `request: ${context}`);

  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    logger.error(tag, `${context}: network error`, error);
    return Err(`Network error during ${context}`, 502, error);
  }

  if (!response.ok) {
    const body = await readResponseText(response, context);
    logger.error(tag, `${context}: HTTP ${response.status}`, body.slice(0, 300));
    return Err(`${context} failed with HTTP ${response.status}`, response.status, body.slice(0, 300));
  }

  const text = await readResponseText(response, context);
  const payload = parseJson(text, context);
  if (!payload.success) return Err(payload.error, payload.code, payload.details);

  return Ok(payload.data as T);
}

export async function requestEnvelope<T>(
  url: string,
  options: RequestOptions = {}
): Promise<Result<T>> {
  const result = await requestJson<Envelope<T>>(url, options);
  if (!result.success) return Err(result.error, result.code, result.details);

  const payload = result.data;
  if (!payload || typeof payload !== 'object') {
    return Err(`Invalid response payload from ${options.context || url}`, 502, payload);
  }
  if (payload.success === false) {
    const message = payload.error || 'API returned success=false';
    logger.error(options.tag || 'API_REQUEST', `${options.context || url}: ${message}`, payload);
    return Err(message, 502, payload);
  }
  if (!('data' in payload)) {
    return Err(`Response missing data from ${options.context || url}`, 502, payload);
  }

  return Ok(payload.data as T);
}

export async function postJson<T = unknown>(
  url: string,
  body: unknown,
  options: RequestOptions = {}
): Promise<Result<T>> {
  return requestJson<T>(url, {
    ...options,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    body: JSON.stringify(body),
  });
}
