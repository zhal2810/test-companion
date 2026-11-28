/**
 * Service domain untuk Party.
 * Nama + avatar di-cache di memori supaya profil yang dibuka berulang
 * tidak memanggil party.getById terus-menerus.
 */
import { wareraClient } from './client';
import type { WareraResult } from './types';

export interface WareraParty {
  _id?: string;
  partyId?: string;
  name?: string;
  avatarUrl?: string;
  avatar?: string;
  [key: string]: any;
}

const partyCache = new Map<string, WareraParty>();
const inflight = new Map<string, Promise<WareraResult<WareraParty>>>();

export function getPartyById(
  partyId: string,
  token: string | null = null,
): Promise<WareraResult<WareraParty>> {
  const cached = partyCache.get(partyId);
  if (cached) {
    return Promise.resolve({ success: true, error: null, data: cached });
  }

  const pending = inflight.get(partyId);
  if (pending) return pending;

  const request = wareraClient
    .query<WareraParty>('party.getById', { partyId }, token)
    .then((res) => {
      if (res.success && res.data?._id) partyCache.set(partyId, res.data);
      return res;
    })
    .finally(() => {
      inflight.delete(partyId);
    });

  inflight.set(partyId, request);
  return request;
}
