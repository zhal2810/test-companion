// supabase/functions/_shared/contractBaseline.ts
// Versi Deno untuk Supabase Edge Function. Logikanya identik dengan
// functions/api/_shared/contractBaseline.ts (dipakai Pages Function & server.ts).
// - worker menulis baseline untuk SEMUA battle aktif
// - frontend tinggal membaca baseline tersebut
// Aturan utama: damage sebelum kontrak `won` tidak boleh dipakai sebagai progres.

export interface BatchCall {
  procedure: string;
  input: unknown;
}

export type BattleSide = 'attacker' | 'defender';

export const CONTRACT_BASELINE_TABLE = 'contract_baseline';
export const CONTRACT_CHAIN_TABLE = 'contract_baseline_chain';
export const CONTRACT_META_TABLE = 'contract_baseline_meta';

export interface AuctionLike {
  id: string;
  side: BattleSide;
  winnerMu: string;
  minimumDamage: number;
  status: string;
  createdAt: string;
  expiresAt: string;
}

export interface BaselineRecord {
  battle_id: string;
  round_id: string;
  auction_id: string;
  side: BattleSide;
  mu_id: string;
  baseline_value: number;
  source: 'poll' | 'chain';
  captured_at: string;
}

export interface ChainRecord {
  battle_id: string;
  round_id: string;
  side: BattleSide;
  mu_id: string;
  value: number;
  captured_at: string;
}

export interface MetaRecord {
  battle_id: string;
  first_seen_at: string;
  last_seen_at: string;
  worker_run_at: string;
}

export interface BaselineSnapshot {
  baselines: Record<string, BaselineRecord>;
  chains: Record<string, ChainRecord>;
  meta: Record<string, MetaRecord>;
}

export interface ContractStore {
  select(table: string, query: string): Promise<any[]>;
  upsert(table: string, rows: Record<string, any>[], onConflict: string): Promise<any>;
  remove(table: string, query: string): Promise<any>;
}

export interface WorkerDeps {
  batch(calls: BatchCall[]): Promise<any[]>;
  store: ContractStore;
  nowIso(): string;
}

export interface WorkerOptions {
  maxBattlePages?: number;
  maxAuctionPages?: number;
  skipRecentMs?: number;
}

export interface WorkerResult {
  success: boolean;
  skipped?: boolean;
  battles: number;
  baselines: number;
  chains: number;
  meta: number;
  cleaned: number;
}

export function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export function dataOf(entry: any): any {
  if (!entry) return null;
  if (entry?.result?.data !== undefined) return entry.result.data;
  if (entry?.result !== undefined) return entry.result;
  if (Array.isArray(entry?.items)) return entry;
  return null;
}

export function toAuction(a: any): AuctionLike | null {
  const id = String(a?._id || a?.id || '');
  const side = String(a?.forCountrySide || '');
  if (!id || (side !== 'attacker' && side !== 'defender')) return null;
  return {
    id,
    side,
    winnerMu: String(a?.currentWinner || a?.bids?.[0]?.mu || ''),
    minimumDamage: num(a?.minimumDamage),
    status: String(a?.status || ''),
    createdAt: String(a?.createdAt || ''),
    expiresAt: String(a?.expiresAt || a?.expiredAt || ''),
  };
}

export function baselineKey(battleId: string, roundId: string, auctionId: string): string {
  return `${battleId}|${roundId}|${auctionId}`;
}

export function chainKey(battleId: string, roundId: string, side: BattleSide, muId: string): string {
  return `${battleId}|${roundId}|${side}:${muId}`;
}

export function parseSnapshot(baselineRows: any[], chainRows: any[], metaRows: any[]): BaselineSnapshot {
  const baselines: Record<string, BaselineRecord> = {};
  const chains: Record<string, ChainRecord> = {};
  const meta: Record<string, MetaRecord> = {};

  for (const r of baselineRows || []) {
    const battleId = String(r?.battle_id || '');
    const roundId = String(r?.round_id || '');
    const auctionId = String(r?.auction_id || '');
    if (!battleId || !roundId || !auctionId) continue;
    const side = String(r?.side || '');
    baselines[baselineKey(battleId, roundId, auctionId)] = {
      battle_id: battleId,
      round_id: roundId,
      auction_id: auctionId,
      side: side === 'attacker' ? 'attacker' : 'defender',
      mu_id: String(r?.mu_id || ''),
      baseline_value: num(r?.baseline_value),
      source: r?.source === 'poll' ? 'poll' : 'chain',
      captured_at: String(r?.captured_at || ''),
    };
  }

  for (const r of chainRows || []) {
    const battleId = String(r?.battle_id || '');
    const roundId = String(r?.round_id || '');
    const muId = String(r?.mu_id || '');
    const side = String(r?.side || '');
    if (!battleId || !roundId || !muId || (side !== 'attacker' && side !== 'defender')) continue;
    chains[chainKey(battleId, roundId, side, muId)] = {
      battle_id: battleId,
      round_id: roundId,
      side,
      mu_id: muId,
      value: num(r?.value),
      captured_at: String(r?.captured_at || ''),
    };
  }

  for (const r of metaRows || []) {
    const battleId = String(r?.battle_id || '');
    if (!battleId) continue;
    meta[battleId] = {
      battle_id: battleId,
      first_seen_at: String(r?.first_seen_at || ''),
      last_seen_at: String(r?.last_seen_at || ''),
      worker_run_at: String(r?.worker_run_at || ''),
    };
  }

  return { baselines, chains, meta };
}

function inFilter(ids: string[]): string {
  return ids.map((id) => `"${id.replace(/"/g, '')}"`).join(',');
}

function collectAuctionPage(payload: any, out: AuctionLike[], battleId: string): string {
  const items = Array.isArray(payload?.items) ? payload.items : [];
  for (const raw of items) {
    if (String(raw?.battle || '') !== battleId && raw?.battle !== undefined) continue;
    const row = toAuction(raw);
    if (!row) continue;
    if (!row.status) row.status = 'active';
    out.push(row);
  }
  const next = payload?.nextCursor || payload?.cursor || '';
  return next && items.length > 0 ? String(next) : '';
}

interface BattleWork {
  battleId: string;
  roundId: string;
  active: AuctionLike[];
  won: AuctionLike[];
  activeCursor: string;
  wonCursor: string;
  ranks: Record<BattleSide, Record<string, number>>;
}

function rankValues(payload: any): Record<string, number> {
  const out: Record<string, number> = {};
  const items = Array.isArray(payload?.items) ? payload.items : [];
  for (const r of items) {
    const mu = String(r?.mu || '');
    if (!mu) continue;
    out[mu] = num(r?.value);
  }
  return out;
}

export async function runContractBaselineWorker(
  deps: WorkerDeps,
  options: WorkerOptions = {},
): Promise<WorkerResult> {
  const now = deps.nowIso();
  const maxBattlePages = Math.max(1, options.maxBattlePages ?? 5);
  const maxAuctionPages = Math.max(1, options.maxAuctionPages ?? 4);
  const skipRecentMs = options.skipRecentMs ?? 10_000;

  // 1. Daftar battle aktif (boleh lebih dari 1 halaman).
  const battleItems: any[] = [];
  const battleCursors = new Set<string>();
  let battleCursor = '';
  for (let page = 0; page < maxBattlePages; page++) {
    const res = await deps.batch([
      {
        procedure: 'battle.getBattles',
        input: { isActive: true, limit: 100, ...(battleCursor ? { cursor: battleCursor } : {}) },
      },
    ]);
    const payload = dataOf(res[0]);
    const items = Array.isArray(payload?.items) ? payload.items : [];
    battleItems.push(...items);
    const next = String(payload?.nextCursor || payload?.cursor || '');
    if (!next || !items.length || battleCursors.has(next)) break;
    battleCursors.add(next);
    battleCursor = next;
  }

  const activeBattles: { id: string }[] = [];
  const seenBattle = new Set<string>();
  for (const b of battleItems) {
    const id = String(b?._id || b?.id || '');
    if (!id || seenBattle.has(id) || b?.isActive === false) continue;
    seenBattle.add(id);
    activeBattles.push({ id });
  }

  const metaRows = await deps.store
    .select(CONTRACT_META_TABLE, `select=battle_id,first_seen_at,last_seen_at,worker_run_at&limit=2000`)
    .catch(() => []);
  const nowMs = new Date(now).getTime();
  if (skipRecentMs > 0 && metaRows.some((m) => nowMs - new Date(m?.worker_run_at).getTime() < skipRecentMs)) {
    return { success: true, skipped: true, battles: activeBattles.length, baselines: 0, chains: 0, meta: 0, cleaned: 0 };
  }

  const work = new Map<string, BattleWork>();
  for (const b of activeBattles) {
    work.set(b.id, {
      battleId: b.id,
      roundId: '',
      active: [],
      won: [],
      activeCursor: '',
      wonCursor: '',
      ranks: { attacker: {}, defender: {} },
    });
  }

  // 2. Live round + auctions per battle. 3 prosedur per battle, satu HTTP batch.
  const battleList = activeBattles.map((b) => b.id);
  for (let i = 0; i < battleList.length; i += 16) {
    const chunk = battleList.slice(i, i + 16);
    const calls: BatchCall[] = [];
    for (const battleId of chunk) {
      calls.push(
        { procedure: 'battle.getLiveBattleData', input: { battleId } },
        {
          procedure: 'mercenaryContractAuction.getPaginatedAuctions',
          input: { status: 'active', battleId, limit: 50, sortBy: 'createdAt', sortOrder: 'desc' },
        },
        {
          procedure: 'mercenaryContractAuction.getPaginatedAuctions',
          input: { status: 'won', battleId, limit: 50, sortBy: 'createdAt', sortOrder: 'desc' },
        },
      );
    }
    const res = await deps.batch(calls);
    chunk.forEach((battleId, k) => {
      const w = work.get(battleId);
      if (!w) return;
      const live = dataOf(res[k * 3]);
      w.roundId = String(live?.round?.roundId || '');
      if (!w.roundId) return;
      w.activeCursor = collectAuctionPage(dataOf(res[k * 3 + 1]), w.active, battleId);
      w.wonCursor = collectAuctionPage(dataOf(res[k * 3 + 2]), w.won, battleId);
    });
  }

  // 3. Pagination auction lanjutan.
  for (let page = 1; page < maxAuctionPages; page++) {
    const pending = Array.from(work.values()).filter((w) => w.roundId && (w.activeCursor || w.wonCursor));
    if (!pending.length) break;
    const cursors: { w: BattleWork; active: boolean; won: boolean }[] = [];
    const calls: BatchCall[] = [];
    for (const w of pending) {
      if (w.activeCursor) {
        cursors.push({ w, active: true, won: false });
        calls.push({
          procedure: 'mercenaryContractAuction.getPaginatedAuctions',
          input: {
            status: 'active',
            battleId: w.battleId,
            limit: 50,
            sortBy: 'createdAt',
            sortOrder: 'desc',
            cursor: w.activeCursor,
          },
        });
      }
      if (w.wonCursor) {
        cursors.push({ w, active: false, won: true });
        calls.push({
          procedure: 'mercenaryContractAuction.getPaginatedAuctions',
          input: {
            status: 'won',
            battleId: w.battleId,
            limit: 50,
            sortBy: 'createdAt',
            sortOrder: 'desc',
            cursor: w.wonCursor,
          },
        });
      }
    }
    const res = await deps.batch(calls);
    cursors.forEach((c, k) => {
      if (c.active) c.w.activeCursor = collectAuctionPage(dataOf(res[k]), c.w.active, c.w.battleId);
      if (c.won) c.w.wonCursor = collectAuctionPage(dataOf(res[k]), c.w.won, c.w.battleId);
    });
  }

  // 4. Ranking damage MU per sisi.
  const rankCalls: { w: BattleWork; side: BattleSide }[] = [];
  const calls: BatchCall[] = [];
  for (const w of work.values()) {
    if (!w.roundId) continue;
    for (const side of ['attacker', 'defender'] as BattleSide[]) {
      rankCalls.push({ w, side });
      calls.push({
        procedure: 'battleRanking.getRanking',
        input: { battleId: w.battleId, dataType: 'damage', type: 'mu', side, limit: 100 },
      });
    }
  }
  const rankRes = await deps.batch(calls);
  rankCalls.forEach((c, k) => {
    c.w.ranks[c.side] = rankValues(dataOf(rankRes[k]));
  });

  // 5. State lama dari Supabase.
  const withRound = Array.from(work.values()).filter((w) => w.roundId);
  const ids = Array.from(new Set(withRound.map((w) => w.battleId)));
  const baselineRows = ids.length
    ? await deps.store
        .select(CONTRACT_BASELINE_TABLE, `battle_id=in.(${inFilter(ids)})&select=*&limit=10000`)
        .catch(() => [])
    : [];
  const chainRows = ids.length
    ? await deps.store
        .select(CONTRACT_CHAIN_TABLE, `battle_id=in.(${inFilter(ids)})&select=*&limit=10000`)
        .catch(() => [])
    : [];
  const snapshot = parseSnapshot(baselineRows, chainRows, metaRows);

  const baselineUpdates = new Map<string, BaselineRecord>();
  const chainUpdates = new Map<string, ChainRecord>();
  const metaUpserts: MetaRecord[] = [];

  for (const w of withRound) {
    const activeById = new Map(w.active.map((a) => [a.id, a]));

    for (const a of w.active) {
      if (!a.winnerMu) continue;
      const value = w.ranks[a.side]?.[a.winnerMu];
      if (value === undefined) continue;

      const ck = chainKey(w.battleId, w.roundId, a.side, a.winnerMu);
      const prevChain = chainUpdates.get(ck) || snapshot.chains[ck];
      if (!prevChain || prevChain.value !== value) {
        chainUpdates.set(ck, {
          battle_id: w.battleId,
          round_id: w.roundId,
          side: a.side,
          mu_id: a.winnerMu,
          value,
          captured_at: now,
        });
      }

      const bk = baselineKey(w.battleId, w.roundId, a.id);
      const existing = baselineUpdates.get(bk) || snapshot.baselines[bk];
      if (existing?.source === 'chain') continue; // sudah terkunci saat won
      if (!existing || existing.baseline_value !== value || existing.source !== 'poll') {
        baselineUpdates.set(bk, {
          battle_id: w.battleId,
          round_id: w.roundId,
          auction_id: a.id,
          side: a.side,
          mu_id: a.winnerMu,
          baseline_value: value,
          source: 'poll',
          captured_at: now,
        });
      }
    }

    for (const a of w.won) {
      if (!a.winnerMu || activeById.has(a.id)) continue;
      const bk = baselineKey(w.battleId, w.roundId, a.id);
      const existing = baselineUpdates.get(bk) || snapshot.baselines[bk];
      if (existing?.source === 'chain') continue;

      const ck = chainKey(w.battleId, w.roundId, a.side, a.winnerMu);
      const chain = chainUpdates.get(ck) || snapshot.chains[ck];

      if (existing?.source === 'poll') {
        // Kontrak baru saja active -> won. Kunci baseline ke nilai terakhir
        // sebelum kemenangan, bukan ke nilai ranking sekarang.
        baselineUpdates.set(bk, {
          ...existing,
          baseline_value: chain?.value ?? existing.baseline_value,
          source: 'chain',
          captured_at: now,
        });
        continue;
      }

      if (!chain) continue; // tidak pernah tersnapshot → tetap '?'
      // Rantai hanya boleh dipakai kalau snapshot diambil SEBELUM kontrak ini
      // berakhir. Kalau tidak, itu nilai sesudah kontrak dan akan menyesatkan.
      const expiresMs = new Date(a.expiresAt || a.createdAt).getTime();
      const capturedMs = new Date(chain.captured_at).getTime();
      if (
        Number.isFinite(expiresMs) &&
        Number.isFinite(capturedMs) &&
        capturedMs > expiresMs + 60_000
      ) {
        continue;
      }
      baselineUpdates.set(bk, {
        battle_id: w.battleId,
        round_id: w.roundId,
        auction_id: a.id,
        side: a.side,
        mu_id: a.winnerMu,
        baseline_value: chain.value,
        source: 'chain',
        captured_at: now,
      });
    }

    const prevMeta = snapshot.meta[w.battleId];
    metaUpserts.push({
      battle_id: w.battleId,
      first_seen_at: prevMeta?.first_seen_at || now,
      last_seen_at: now,
      worker_run_at: now,
    });
  }

  // 6. Hapus baseline battle yang sudah tidak aktif (cek ulang dari API).
  const activeIdSet = new Set(activeBattles.map((b) => b.id));
  const staleBattles = Object.values(snapshot.meta).filter(
    (m) => !activeIdSet.has(m.battle_id) && !metaUpserts.some((u) => u.battle_id === m.battle_id),
  );
  const staleIds = staleBattles.map((m) => m.battle_id);
  const confirmedInactive: string[] = [];
  for (let i = 0; i < staleIds.length; i += 50) {
    const chunk = staleIds.slice(i, i + 50);
    const res = await deps.batch(
      chunk.map((battleId) => ({ procedure: 'battle.getById', input: { battleId } })),
    );
    chunk.forEach((battleId, k) => {
      const payload = dataOf(res[k]);
      if (payload && payload.isActive === false) confirmedInactive.push(battleId);
    });
  }

  const baselineValues = Array.from(baselineUpdates.values());
  const chainValues = Array.from(chainUpdates.values());
  if (baselineValues.length) {
    await deps.store.upsert(CONTRACT_BASELINE_TABLE, baselineValues, 'battle_id,round_id,auction_id');
  }
  if (chainValues.length) {
    await deps.store.upsert(CONTRACT_CHAIN_TABLE, chainValues, 'battle_id,round_id,side,mu_id');
  }
  if (metaUpserts.length) {
    await deps.store.upsert(CONTRACT_META_TABLE, metaUpserts, 'battle_id');
  }
  for (const battleId of confirmedInactive) {
    const id = `eq.${encodeURIComponent(battleId)}`;
    await deps.store.remove(CONTRACT_BASELINE_TABLE, `battle_id=${id}`);
    await deps.store.remove(CONTRACT_CHAIN_TABLE, `battle_id=${id}`);
    await deps.store.remove(CONTRACT_META_TABLE, `battle_id=${id}`);
  }

  return {
    success: true,
    battles: withRound.length,
    baselines: baselineValues.length,
    chains: chainValues.length,
    meta: metaUpserts.length,
    cleaned: confirmedInactive.length,
  };
}

export async function cleanupInactiveBaseline(
  battleId: string,
  deps: Pick<WorkerDeps, 'batch' | 'store'>,
): Promise<{ cleaned: boolean; reason?: string }> {
  if (!battleId) return { cleaned: false, reason: 'battleId wajib diisi' };
  const res = await deps.batch([
    { procedure: 'battle.getById', input: { battleId } },
  ]);
  const battle = dataOf(res[0]);
  if (!battle) return { cleaned: false, reason: 'battle tidak ditemukan di API' };
  // Hapus HANYA kalau battle benar-benar tidak aktif. Ronde yang jeda tidak
  // boleh menghapus baseline — battle masih bisa lanjut dengan id yang sama.
  if (battle.isActive !== false) return { cleaned: false, reason: 'battle masih aktif' };
  const id = `eq.${encodeURIComponent(battleId)}`;
  await deps.store.remove(CONTRACT_BASELINE_TABLE, `battle_id=${id}`);
  await deps.store.remove(CONTRACT_CHAIN_TABLE, `battle_id=${id}`);
  await deps.store.remove(CONTRACT_META_TABLE, `battle_id=${id}`);
  return { cleaned: true };
}
