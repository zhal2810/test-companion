// src/utils/proxyHandler.ts
// Handler tRPC WarEra resmi (api2.warera.io) — 100% OFFICIAL TANPA PROXY KOMUNITAS

interface ProxyRequest {
  procedure: string;
  method: string;
  headers: Record<string, string>;
  body?: any;
  queryParams?: Record<string, string>;
}

const OFFICIAL_API_BASE = 'https://api2.warera.io';

export async function callOfficialProxy(
  procedure: string,
  input: unknown,
  token?: string | null,
  timeoutMs = 8000,
): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    };
    if (token) {
      headers['X-API-Key'] = token;
    }

    const response = await fetch(`${OFFICIAL_API_BASE}/trpc/${procedure}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(input ?? {}),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!response.ok) {
      return null;
    }

    const json: any = await response.json();
    if (json && json.result) {
      return { result: json.result };
    }
    return json;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

// Backward-compat alias untuk callCommunity -> dialihkan ke official
export async function callCommunity(
  procedure: string,
  input: unknown,
  timeoutMs = 8000,
): Promise<any | null> {
  return callOfficialProxy(procedure, input, null, timeoutMs);
}

export async function handleWareraProxy(req: ProxyRequest) {
  const { procedure, body, queryParams, headers } = req;

  const input = {
    ...(queryParams ?? {}),
    ...((body?.input ?? body) || {}),
  };

  for (const key in input) {
    if (typeof input[key] === 'string' && input[key].trim() !== '') {
      const num = Number(input[key]);
      if (!Number.isNaN(num)) input[key] = num;
    }
  }

  const token = headers?.['x-api-key'] || headers?.['X-API-Key'] || null;
  const json = await callOfficialProxy(procedure, input, token);
  if (json) {
    return { status: 200, payload: json };
  }
  return {
    status: 502,
    payload: { success: false, error: `Upstream WarEra official API error (${procedure})` },
  };
}

export async function handleLiveMarketStats() {
  try {
    const json = await callOfficialProxy('itemTrading.getPrices', {});
    const map = json?.result?.data;

    if (!map || typeof map !== 'object') {
      throw new Error('Official API returned no price map');
    }

    const data = Object.entries(map).map(([itemCode, price]) => ({
      itemCode,
      price: Number(price) || 0,
      avg: Number(price) || 0,
    }));

    return {
      status: 200,
      payload: { success: true, data },
    };
  } catch (err: any) {
    return {
      status: 502,
      payload: { success: false, error: 'Failed to fetch live market stats from official WarEra API' },
    };
  }
}
