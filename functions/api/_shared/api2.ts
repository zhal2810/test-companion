// functions/api/_shared/api2.ts
// Panggilan langsung ke API game (api2.warera.io, tRPC) — TANPA perantara komunitas.
// Single call: POST /trpc/{procedure} body = input mentah.
// Respons dinormalisasi ke bentuk community ({ result: { data } }) agar
// downstream (json?.result?.data) jalan tanpa perubahan.
// Key: X-API-Key user (prioritas) atau OWNER_API_TOKEN server (fallback).
// Gagal -> null (pemanggil fallback ke community proxy).

const API2 = 'https://api2.warera.io';

export async function callApi2(
  procedure: string,
  input: unknown,
  key?: string | null,
  timeoutMs = 8000,
): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
    if (key) headers['X-API-Key'] = key;
    const response = await fetch(`${API2}/trpc/${procedure}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(input ?? {}),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!response.ok) return null;
    const json: any = await response.json();
    if (json && json.result) return { result: json.result };
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Ambil owner token dari env (CF Pages env / process.env). TIDAK PERNAH
// dikirim ke browser — hanya ditempel server-side ke header X-API-Key.
export function getOwnerToken(env: Record<string, any> | undefined | null): string | null {
  const t =
    env?.OWNER_API_TOKEN ||
    (typeof process !== 'undefined' ? process.env?.OWNER_API_TOKEN : '');
  return t ? String(t) : null;
}
