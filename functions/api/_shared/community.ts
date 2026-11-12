// functions/api/_shared/community.ts
// DIALIHKAN TOTAL KE API RESMI (api2.warera.io)
// Seluruh ketergantungan ke domain komunitas (realmarijn.nl) telah dilepas.

import { callApi2 } from './api2';

export async function callCommunity(
  procedure: string,
  input: unknown,
  timeoutMs = 8000,
): Promise<any | null> {
  // Langsung panggil API resmi api2.warera.io
  return callApi2(procedure, input, null, timeoutMs);
}
