// Loot per battle (WarEra). Sumber: api2 `battleLootSummary.getByBattleAndUser`
// (battleId + userId) — satu call per battle. dipakai untuk menampilkan item
// per battle di profil, tidak menulis apa pun ke DB.
//
// Strategi:
// - Hanya dipanggil untuk battle yang sudah ada di daftar damage hari ini
//   (tidak membuat request baru untuk battle lain).
// - Di-batch (~20 call per request) via `/api/players/battleLootSummary.getByBattleAndUser,...`
//   supaya 1 putaran network untuk banyak battle (bUKAN tRPC batch true —
//   proxy POST dengan body index->input).
// - Cache 5 menit; user bisa force dengan refresh=1.
// - Failure per battle: looting kosong untuk battle itu, bukan error total.

import { fetchWareraBatch } from './apiClient';

export interface LootItem {
  itemCode: string;
  itemName: string;
  qty: number;
  side: 'attacker' | 'defender';
}

export interface BattleLoot {
  battleId: string;
  items: LootItem[];
}

const CACHE_TTL_MS = 5 * 60_000;
const BATCH_SIZE = 20;
const MAX_IDS = 100;
const cache = new Map<string, { at: number; data: Record<string, BattleLoot> }>();
const inFlight = new Map<string, Promise<Record<string, BattleLoot>>>();
const LOOT_GAP_MS = 200;

interface BatchInput {
  battleId: string;
  userId: string;
}

function parseLoot(payload: any): LootItem[] {
  const out: LootItem[] = [];
  const items = Array.isArray(payload) ? payload : Array.isArray(payload?.items) ? payload.items : [];
  for (const row of items) {
    if (!row) continue;
    const qty = Number(row.qty ?? row.quantity ?? 0);
    const code = String(row.itemCode || row.item?.code || '');
    if (!code) continue;
    out.push({
      itemCode: code,
      itemName: String(row.itemName || row.item?.name || ''),
      qty: Number.isFinite(qty) ? qty : 0,
      side: row.side === 'defender' ? 'defender' : 'attacker',
    });
  }
  return out;
}

async function fetchBatch(ids: string[], userId: string): Promise<Record<string, BattleLoot>> {
  const calls = ids.slice(0, BATCH_SIZE).map((battleId) => ({
    procedure: 'battleLootSummary.getByBattleAndUser',
    input: { battleId, userId } satisfies BatchInput,
  }));
  const res = await fetchWareraBatch(calls);
  if (!res.success || !Array.isArray(res.results)) return {};

  const out: Record<string, BattleLoot> = {};
  ids.slice(0, BATCH_SIZE).forEach((battleId, i) => {
    out[battleId] = { battleId, items: parseLoot(res.results[i]) };
  });
  return out;
}

export async function getBattleLoot(
  battleIds: string[],
  userId: string,
  options: { force?: boolean } = {},
): Promise<Record<string, BattleLoot>> {
  const ids = Array.from(new Set(battleIds.filter((id) => !!id))).slice(0, MAX_IDS);
  if (ids.length === 0 || !userId) return {};

  const cacheKey = `${userId}|${ids.join(',')}`;
  const cached = cache.get(cacheKey);
  if (!options.force && cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.data;

  const running = inFlight.get(cacheKey);
  if (running) return running;

  const job = (async () => {
    try {
      const out: Record<string, BattleLoot> = {};
      for (let i = 0; i < ids.length; i += BATCH_SIZE) {
        Object.assign(out, await fetchBatch(ids.slice(i, i + BATCH_SIZE), userId));
        if (i + BATCH_SIZE < ids.length) await new Promise((r) => setTimeout(r, LOOT_GAP_MS));
      }
      cache.set(cacheKey, { at: Date.now(), data: out });
      if (cache.size > 100) {
        const oldest = Array.from(cache.entries()).sort((a, b) => a[1].at - b[1].at)[0];
        if (oldest) cache.delete(oldest[0]);
      }
      return out;
    } finally {
      inFlight.delete(cacheKey);
    }
  })();

  inFlight.set(cacheKey, job);
  return job;
}