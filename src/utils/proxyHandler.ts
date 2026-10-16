interface ProxyRequest {
  procedure: string;
  method: string;
  headers: Record<string, string>;
  body?: any;
  queryParams?: Record<string, string>;
}

// Handler utama untuk rute tRPC WarEra — api2.warera.io LANGSUNG dulu,
// fallback ke API komunitas warera.realmarijn.nl bila gagal.
const COMMUNITY_API_BASE = 'https://warera.realmarijn.nl';
const API_BASES = ['https://api2.warera.io', 'https://api4.warera.io'];

// Upaya api2/api4 langsung TANPA key (prosedur publik). Gagal -> null.
async function tryApi2Keyless(
  procedure: string,
  input: unknown,
  timeoutMs = 8000,
): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    for (const base of API_BASES) {
      try {
        const response = await fetch(`${base}/trpc/${procedure}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          },
          body: JSON.stringify(input ?? {}),
          signal: controller.signal,
        });
        if (!response.ok) continue;
        const json: any = await response.json();
        if (json && json.result) {
          clearTimeout(timer);
          return { result: json.result };
        }
      } catch {
        // coba base berikut
      }
    }
    clearTimeout(timer);
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function callCommunity(
  procedure: string,
  input: unknown,
  timeoutMs = 8000,
): Promise<any | null> {
  // api2 langsung dulu (lebih cepat, tanpa perantara, limit 500/mnt).
  const direct = await tryApi2Keyless(procedure, input, timeoutMs);
  if (direct) return direct;
  // Fallback: community proxy (cadangan bila api2 gagal / butuh key).
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${COMMUNITY_API_BASE}/api/proxy/${procedure}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      },
      body: JSON.stringify(input ?? {}),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!response.ok) return null;
    const json: any = await response.json();
    if (json?.ok && json?.data) return json.data;
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function handleWareraProxy(req: ProxyRequest) {
  const { procedure, body, queryParams } = req;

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

  const json = await callCommunity(procedure, input);
  if (json) {
    return { status: 200, payload: json };
  }
  return {
    status: 502,
    payload: { success: false, error: `Failed to call WarEra API via community (${procedure})` },
  };
}

// SOLUSI POIN 4: Handler Live Call untuk Market Stats — dari API komunitas.
// itemTrading.getPrices mengembalikan map harga per item; dipetakan ke bentuk
// array { itemCode, price } yang sama seperti warerastats.io/items dulu.
export async function handleLiveMarketStats() {
  try {
    const json = await callCommunity('itemTrading.getPrices', {});
    const map = json?.result?.data;

    if (!map || typeof map !== 'object') {
      throw new Error('Community API returned no price map');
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
      payload: { success: false, error: 'Failed to fetch live market stats from community API' },
    };
  }
}
