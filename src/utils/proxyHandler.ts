// src/utils/proxyHandler.ts
// Handler tRPC WarEra via upstream cache (VPS egress only)
import { upstream, allowApiEgress, getOwnerTokenEnv } from '../../functions/api/_shared/upstream.js';


interface ProxyRequest {
  procedure: string;
  method: string;
  headers: Record<string, string>;
  body?: any;
  queryParams?: Record<string, string>;
}

export async function callOfficialProxy(
  procedure: string,
  input: unknown,
  token?: string | null,
  timeoutMs = 8000,
): Promise<any | null> {
  const env: any = { ...(process.env as any) };
  if (token) env.OWNER_API_TOKEN = token;
  const egress = allowApiEgress(env);
  const res = await upstream(procedure, input, env, {
    egress,
    timeoutMs,
    useToken: !!token,
    ttlSec: 120,
  });
  if (res.data && res.data.result) return res.data;
  if (res.data) return res.data;
  return null;
}

// Backward-compat alias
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
