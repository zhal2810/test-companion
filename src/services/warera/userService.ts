/**
 * Service domain untuk user/profil.
 * Komponen cukup memanggil fungsi di sini; detail transport ada di client.ts.
 */
import { wareraClient } from './client';
import type { WareraResult } from './types';

export interface WareraUser {
  _id?: string;
  id?: string;
  username?: string;
  name?: string;
  country?: string;
  countryId?: string;
  avatarUrl?: string;
  avatar?: string;
  mu?: string;
  party?: string;
  isActive?: boolean;
  militaryRank?: number;
  createdAt?: string;
  congressMemberOf?: string;
  leveling?: Record<string, any>;
  stats?: Record<string, any>;
  rankings?: Record<string, any>;
  dates?: Record<string, any>;
  infos?: Record<string, any>;
  skills?: Record<string, any>;
  [key: string]: any;
}

export interface WareraUserSearch {
  userIds?: string[];
  muIds?: string[];
  companyIds?: string[];
  [key: string]: any;
}

export function getUserById(
  userId: string,
  token: string | null = null,
): Promise<WareraResult<WareraUser>> {
  return wareraClient.query<WareraUser>('user.getUserById', { userId }, token);
}

export function getUserLite(
  userId: string,
  token: string | null = null,
): Promise<WareraResult<WareraUser>> {
  return wareraClient.query<WareraUser>('user.getUserLite', { userId }, token);
}

export function getCurrentEquipment(
  userId: string,
  token: string | null = null,
): Promise<WareraResult<Record<string, any>>> {
  return wareraClient.query<Record<string, any>>(
    'inventory.fetchCurrentEquipment',
    { userId },
    token,
  );
}

export function searchUsers(
  searchText: string,
  token: string | null = null,
): Promise<WareraResult<WareraUserSearch>> {
  return wareraClient.query<WareraUserSearch>(
    'search.searchAnything',
    { searchText },
    token,
  );
}

/**
 * Contoh pemakaian batch: profil + equipment dalam satu "tick".
 * Di backend sekarang jalan paralel; setelah pindah tRPC jadi satu request.
 */
export async function getUserBundle(
  userId: string,
  token: string | null = null,
): Promise<WareraResult<{ profile: WareraUser | null; equipment: Record<string, any> | null }>> {
  const res = await wareraClient.batch<[WareraUser | null, Record<string, any> | null]>(
    [
      { procedure: 'user.getUserLite', input: { userId } },
      { procedure: 'inventory.fetchCurrentEquipment', input: { userId } },
    ],
    token,
  );
  if (!res.success || !res.data) return { success: false, error: res.error, data: null };
  return {
    success: true,
    error: null,
    data: { profile: res.data[0], equipment: res.data[1] },
  };
}
