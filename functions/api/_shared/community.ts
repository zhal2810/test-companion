// functions/api/_shared/community.ts
// Sumber data tRPC WarEra: api2.warera.io LANGSUNG dulu, fallback ke API
// komunitas warera.realmarijn.nl bila gagal.
// - api2 single call: POST /trpc/{procedure} body = objek parameter langsung.
// - Respons dinormalisasi ke bentuk { result: { data } } agar downstream
//   (json?.result?.data) jalan tanpa perubahan.
// - Tanpa key: prosedur publik lolos, yang butuh key (401) otomatis jatuh
//   ke community. Key owner (bila ada) ditempel oleh pemanggil via api2.ts.

const COMMUNITY_API_BASE = 'https://warera.realmarijn.nl';
const API2_BASE = 'https://api2.warera.io';

// Upaya api2 langsung TANPA key (prosedur publik). Gagal -> null.
async function tryApi2Keyless(procedure: string, input: unknown, timeoutMs: number): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${API2_BASE}/trpc/${procedure}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(input ?? {}),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!response.ok) {
      console.log(`[community] ${procedure} api2-keyless -> HTTP ${response.status}`);
      return null;
    }
    const json: any = await response.json();
    if (json && json.result) return { result: json.result };
    console.log(`[community] ${procedure} api2-keyless -> 200 tanpa result`);
    return null;
  } catch (e: any) {
    console.log(`[community] ${procedure} api2-keyless -> ERR ${e?.message || e}`);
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
    if (!response.ok) {
      console.log(`[community] ${procedure} proxy -> HTTP ${response.status}`);
      return null;
    }
    const json: any = await response.json();
    if (json?.ok && json?.data) return json.data;
    console.log(`[community] ${procedure} proxy -> shape tak dikenal: ${JSON.stringify(json).slice(0, 200)}`);
    return null;
  } catch (e: any) {
    console.log(`[community] ${procedure} proxy -> ERR ${e?.message || e}`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
