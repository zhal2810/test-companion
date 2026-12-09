// src/api/wareraOfficial.ts
// Compatibility wrapper — all calls go through upstream cache (VPS egress only).
import { batchApi2 } from '../../functions/api/_shared/api2.js';

export async function callOfficialBatch(calls: { procedure: string; input: unknown }[]): Promise<any[]> {
  return batchApi2(calls, null, 15000);
}

export async function fetchOfficial(procedure: string, input: unknown): Promise<any | null> {
  const [res] = await batchApi2([{ procedure, input }], null, 8000);
  return res ?? null;
}
