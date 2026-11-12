/**
 * Service domain untuk Military Unit (MU).
 * Nama MU di-cache di memori supaya profil yang dibuka berulang tidak
 * memanggil API terus-menerus.
 */
import { wareraClient } from './client';
import type { WareraResult } from './types';

export interface WareraMu {
  _id?: string;
  muId?: string;
  name?: string;
  region?: string;
  country?: string;
  members?: string[];
  [key: string]: any;
}

const muCache = new Map<string, WareraMu>();
const inflight = new Map<string, Promise<WareraResult<WareraMu>>>();

export function getMuById(
  muId: string,
  token: string | null = null,
): Promise<WareraResult<WareraMu>> {
  const cached = muCache.get(muId);
  if (cached) {
    return Promise.resolve({ success: true, error: null, data: cached });
  }

  const pending = inflight.get(muId);
  if (pending) return pending;

  const request = wareraClient
    .query<WareraMu>('mu.getById', { muId }, token)
    .then((res) => {
      if (res.success && res.data?._id) muCache.set(muId, res.data);
      return res;
    })
    .finally(() => {
      inflight.delete(muId);
    });

  inflight.set(muId, request);
  return request;
}
