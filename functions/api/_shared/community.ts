// functions/api/_shared/community.ts
// Compatibility alias — all calls go through upstream (DB cache, VPS-only egress).
import { callApi2 } from './api2';

export async function callCommunity(
  procedure: string,
  input: unknown,
  timeoutMs = 8000,
): Promise<any | null> {
  return callApi2(procedure, input, null, timeoutMs);
}