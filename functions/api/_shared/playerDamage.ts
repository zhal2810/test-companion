// functions/api/_shared/playerDamage.ts
// Scan damage user hari ini langsung dari API WarEra:
// battle.getBattles -> filter battle yang melibatkan negara/MU user
// -> battleRanking.getRanking per sisi (attacker/defender) -> jumlahkan damage user.
//
// Tidak memakai SPYWarera/UNIKHORNE.
//
// Catatan performa: limit anonim api2 dihitung per HTTP request (100/menit),
// jadi semua panggilan ranking dikirim lewat tRPC batch (?batch=1) agar satu
// putaran paginasi = satu request. Paginasi tetap murni lewat nextCursor.

const API2 = 'https://api2.warera.io/trpc';
const CACHE_TTL_MS = 90_000;
const MAX_CACHE_ENTRIES = 200;
// ~600 baris teratas per sisi (30 halaman x 20 baris). Paginasi tetap via
// nextCursor, jadi tiap putaran = 1 HTTP request (di-batch). Pemain dengan
// damage kecil bisa ada di rank ratusan, jadi batas ini tidak terlalu dangkal.
const MAX_RANKING_PAGES = 30;
const BATCH_SIZE = 40;
// Cloudflare membatasi ±50 subrequest per invocation. 19 battle x 2 sisi = 38
// panggilan ranking per putaran → tetap 1 request per putaran (di bawah batch 40),
// menyisakan anggaran untuk daftar battle + user + negara + retry.
const MAX_CANDIDATES = 19;

export interface PlayerDamageBattle {
  battleId: string;
  side: 'attacker' | 'defender';
  damage: number;
  rank: number;
  totalParticipants: number;
  isActive: boolean;
  endedAt: string;
  ownCountryId: string;
  ownCountryName: string;
  ownCountryCode: string;
  opponentCountryId: string;
  opponentCountryName: string;
  opponentCountryCode: string;
}

export interface PlayerDamageToday {
  userId: string;
  date: string;
  scannedAt: string;
  candidateCount: number;
  totalDamage: number;
  battles: PlayerDamageBattle[];
  against: Array<{
    countryId: string;
    name: string;
    code: string;
    damage: number;
    battles: number;
  }>;
}

interface CountryMeta {
  name: string;
  code: string;
}

interface RankingHit {
  damage: number;
  rank: number;
  total: number;
}

interface BatchCall {
  procedure: string;
  input: Record<string, any>;
}

interface ScanAuth {
  apiKey?: string;
}

interface RankingTrack {
  cursor: string;
  seen: Set<string>;
  done: boolean;
  hit: RankingHit | null;
}

interface BattleState {
  battle: any;
  attacker: RankingTrack;
  defender: RankingTrack;
  side: 'attacker' | 'defender' | null;
  sideHit: RankingHit | null;
}

const cache = new Map<string, { at: number; data: PlayerDamageToday }>();
const inFlight = new Map<string, Promise<PlayerDamageToday>>();
let countryMetaCache: { at: number; map: Record<string, CountryMeta> } | null = null;

function num(value: any): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function trpcBatch(calls: BatchCall[], auth: ScanAuth = {}, attempt = 0): Promise<Array<any>> {
  if (calls.length === 0) return [];
  if (calls.length > BATCH_SIZE) {
    const out: any[] = [];
    for (let i = 0; i < calls.length; i += BATCH_SIZE) {
      out.push(...(await trpcBatch(calls.slice(i, i + BATCH_SIZE), auth, attempt)));
    }
    return out;
  }
  const proc = calls.map((c) => c.procedure).join(',');
  const body: Record<string, any> = {};
  calls.forEach((c, i) => {
    body[String(i)] = c.input;
  });

  const res = await fetch(`${API2}/${proc}?batch=1`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': 'Mozilla/5.0 (compatible; WarEraCompanion/1.0)',
      ...(auth.apiKey ? { 'X-API-Key': auth.apiKey } : {}),
    },
    body: JSON.stringify(body),
  });

  if (res.status === 429 && attempt < 3) {
    await sleep(600 * (attempt + 1));
    return trpcBatch(calls, auth, attempt + 1);
  }
  if (!res.ok) throw new Error(`batch tRPC gagal (${res.status})`);

  const json: any = await res.json();
  if (!Array.isArray(json)) throw new Error('batch tRPC tanpa array hasil');
  return json.map((entry: any) => entry?.result?.data ?? null);
}

async function trpcPost(procedure: string, input: Record<string, any>, auth: ScanAuth = {}): Promise<any> {
  const [data] = await trpcBatch([{ procedure, input }], auth);
  return data;
}

async function getCountryMeta(auth: ScanAuth = {}): Promise<Record<string, CountryMeta>> {
  if (countryMetaCache && Date.now() - countryMetaCache.at < 10 * 60_000) {
    return countryMetaCache.map;
  }
  const data = await trpcPost('country.getAllCountries', {}, auth);
  const items = Array.isArray(data) ? data : [];
  const map: Record<string, CountryMeta> = {};
  for (const c of items) {
    if (c?._id) map[String(c._id)] = { name: String(c.name || ''), code: String(c.code || '') };
  }
  countryMetaCache = { at: Date.now(), map };
  return map;
}

function utcToday(): string {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d.toISOString().slice(0, 10);
}

function utcTodayStartMs(): number {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d.getTime();
}

async function collectBattleList(
  isActive: boolean,
  startMs: number,
  maxPages: number,
  auth: ScanAuth = {},
): Promise<any[]> {
  const out: any[] = [];
  let cursor = '';
  for (let page = 0; page < maxPages; page++) {
    const data = await trpcPost('battle.getBattles', {
      isActive,
      limit: 100,
      ...(cursor ? { cursor } : {}),
    }, auth);
    const items = Array.isArray(data?.items) ? data.items : [];
    for (const b of items) {
      if (!b?._id) continue;
      const endedMs = Date.parse(b.endedAt || b.updatedAt || '');
      // Battle aktif selalu masuk. Battle selesai hanya yang selesai hari ini (UTC).
      if (isActive || (Number.isFinite(endedMs) && endedMs >= startMs)) {
        out.push(b);
      }
    }

    const next = typeof data?.nextCursor === 'string' ? data.nextCursor : '';
    if (!next || items.length === 0) break;

    if (!isActive) {
      // Urutan list "ended" tidak selalu rapi per endedAt, jadi pakai waktu
      // terbaru di halaman ini sebagai penentu berhenti.
      const newestMs = items.reduce((max: number, b: any) => {
        const ms = Date.parse(b.endedAt || b.updatedAt || '');
        return Number.isFinite(ms) && ms > max ? ms : max;
      }, 0);
      if (newestMs > 0 && newestMs < startMs) break;
    }
    cursor = next;
  }
  return out;
}

async function collectBattles(auth: ScanAuth = {}): Promise<any[]> {
  const startMs = utcTodayStartMs();
  // Cloudflare membatasi ±50 subrequest per invocation. Daftar battle dibatasi
  // supaya sisa anggaran cukup untuk ranking (bagian yang butuh banyak request).
  const [active, ended] = await Promise.all([
    collectBattleList(true, startMs, 3, auth),
    collectBattleList(false, startMs, 5, auth),
  ]);

  const byId = new Map<string, any>();
  for (const b of [...active, ...ended]) byId.set(String(b._id), b);
  return Array.from(byId.values());
}

function sideOwnsCountry(side: any, countryId: string, muId: string): boolean {
  if (!countryId && !muId) return false;
  const orders: string[] = Array.isArray(side?.countryOrders) ? side.countryOrders.map(String) : [];
  const muOrders: string[] = Array.isArray(side?.muOrders) ? side.muOrders.map(String) : [];
  return (
    (!!countryId && (String(side?.country || '') === countryId || orders.includes(countryId))) ||
    (!!muId && muOrders.includes(muId))
  );
}

function battleMatchesProfile(b: any, countryId: string, muId: string): boolean {
  if (!countryId && !muId) return true;
  return [b?.attacker, b?.defender].some((side: any) => sideOwnsCountry(side, countryId, muId));
}

function newTrack(): RankingTrack {
  return { cursor: '', seen: new Set<string>(), done: false, hit: null };
}

function applyRankingPage(track: RankingTrack, data: any, userId: string): void {
  if (!data) {
    track.done = true;
    return;
  }
  const items: any[] = Array.isArray(data?.items) ? data.items : [];
  const mine = items.find((row) => String(row?.user || '') === userId);
  if (mine) {
    track.hit = {
      damage: num(mine.value),
      rank: num(mine.rank),
      total: num(data?.itemCount) || items.length,
    };
    track.done = true;
    return;
  }

  const next = typeof data?.nextCursor === 'string' ? data.nextCursor : '';
  if (!next || track.seen.has(next) || items.length === 0) {
    track.done = true;
    return;
  }
  track.seen.add(next);
  track.cursor = next;
}

async function resolveRankings(battles: any[], userId: string, auth: ScanAuth = {}): Promise<BattleState[]> {
  const states: BattleState[] = battles.map((battle) => ({
    battle,
    attacker: newTrack(),
    defender: newTrack(),
    side: null,
    sideHit: null,
  }));

  // Cari langsung per sisi (attacker + defender), bukan lewat ranking merged.
  // Rank per sisi bisa jauh lebih baik daripada rank merged; user dengan
  // damage kecil pun tetap ketemu selama masih di batas halaman.
  for (let round = 0; round < MAX_RANKING_PAGES; round++) {
    const pending: Array<{ state: BattleState; side: 'attacker' | 'defender'; track: RankingTrack }> = [];
    for (const state of states) {
      if (state.side) continue;
      if (!state.attacker.done) pending.push({ state, side: 'attacker', track: state.attacker });
      if (!state.defender.done) pending.push({ state, side: 'defender', track: state.defender });
    }
    if (pending.length === 0) break;

    const results = await trpcBatch(
      pending.map(({ state, side, track }) => ({
        procedure: 'battleRanking.getRanking',
        input: {
          battleId: String(state.battle._id),
          dataType: 'damage',
          type: 'user',
          side,
          ...(track.cursor ? { cursor: track.cursor } : {}),
        },
      })),
      auth,
    );

    results.forEach((data, i) => {
      const { state, side, track } = pending[i];
      applyRankingPage(track, data, userId);
      if (track.hit) {
        state.side = side;
        state.sideHit = track.hit;
      }
    });
  }

  return states;
}

async function scan(userId: string, auth: ScanAuth = {}): Promise<PlayerDamageToday> {
  const [user, countryMeta, allBattles] = await Promise.all([
    trpcPost('user.getUserById', { userId }, auth),
    getCountryMeta(auth),
    collectBattles(auth),
  ]);

  const countryId = String(user?.country || '');
  const muId = String(user?.mu || '');
  const matches = (b: any) => battleMatchesProfile(b, countryId, muId);
  const sideHasCountry = (b: any) =>
    String(b?.attacker?.country || '') === countryId || String(b?.defender?.country || '') === countryId;

  // Prioritas kandidat (Cloudflare ±50 subrequest / invocation):
  // 1. battle aktif yang cocok (order negara/MU) — baris LIVE.
  // 2. battle selesai hari ini yang negara user ada di salah satu sisi.
  // 3. battle selesai di perang yang sama dengan battle aktif.
  // 4. sisa battle selesai, urut damage terbesar (kemungkinan user ikut).
  const activeMatches = allBattles.filter((b) => b.isActive !== false && matches(b));
  const endedBattles = allBattles.filter((b) => b.isActive === false).sort((a, b) => {
    const da = num(a?.attacker?.damages) + num(a?.defender?.damages);
    const db = num(b?.attacker?.damages) + num(b?.defender?.damages);
    return db - da;
  });

  const picked: any[] = [];
  const pickedIds = new Set<string>();
  const take = (list: any[]) => {
    for (const b of list) {
      if (picked.length >= MAX_CANDIDATES) return;
      const id = String(b._id);
      if (pickedIds.has(id)) continue;
      pickedIds.add(id);
      picked.push(b);
    }
  };

  take(activeMatches);
  const directWarIds = new Set(activeMatches.map((b) => String(b.war || '')).filter(Boolean));
  take(endedBattles.filter(sideHasCountry));
  take(endedBattles.filter((b) => directWarIds.has(String(b.war || ''))));
  take(endedBattles);

  const candidates = picked;
  if (candidates.length === 0) {
    return {
      userId,
      date: utcToday(),
      scannedAt: new Date().toISOString(),
      candidateCount: 0,
      totalDamage: 0,
      battles: [],
      against: [],
    };
  }

  const states = await resolveRankings(candidates, userId, auth);
  const battles: PlayerDamageBattle[] = [];

  for (const state of states) {
    const hit = state.sideHit;
    if (!hit || hit.damage <= 0) continue;

    const ownAttacker = sideOwnsCountry(state.battle.attacker, countryId, muId);
    const ownDefender = sideOwnsCountry(state.battle.defender, countryId, muId);
    const side: 'attacker' | 'defender' =
      state.side || (ownAttacker ? 'attacker' : ownDefender ? 'defender' : 'attacker');
    const ownSide = side === 'attacker' ? state.battle.attacker : state.battle.defender;
    const enemySide = side === 'attacker' ? state.battle.defender : state.battle.attacker;
    const ownCountryId = String(ownSide?.country || '');
    const opponentCountryId = String(enemySide?.country || '');
    const own = countryMeta[ownCountryId] || { name: '', code: '' };
    const opponent = countryMeta[opponentCountryId] || { name: '', code: '' };

    battles.push({
      battleId: String(state.battle._id),
      side,
      damage: hit.damage,
      rank: hit.rank,
      totalParticipants: hit.total,
      isActive: state.battle.isActive !== false,
      endedAt: String(state.battle.endedAt || ''),
      ownCountryId,
      ownCountryName: own.name,
      ownCountryCode: own.code,
      opponentCountryId,
      opponentCountryName: opponent.name,
      opponentCountryCode: opponent.code,
    });
  }

  battles.sort((a, b) => b.damage - a.damage);

  const againstMap = new Map<string, { countryId: string; name: string; code: string; damage: number; battles: number }>();
  for (const row of battles) {
    const key = row.opponentCountryId || row.opponentCountryCode || row.opponentCountryName;
    const current = againstMap.get(key) || {
      countryId: row.opponentCountryId,
      name: row.opponentCountryName,
      code: row.opponentCountryCode,
      damage: 0,
      battles: 0,
    };
    current.damage += row.damage;
    current.battles += 1;
    againstMap.set(key, current);
  }

  return {
    userId,
    date: utcToday(),
    scannedAt: new Date().toISOString(),
    candidateCount: candidates.length,
    totalDamage: battles.reduce((sum, row) => sum + row.damage, 0),
    battles,
    against: Array.from(againstMap.values()).sort((a, b) => b.damage - a.damage),
  };
}

export async function getPlayerDamageToday(
  userId: string,
  options: { force?: boolean; apiKey?: string } = {},
): Promise<PlayerDamageToday> {
  const key = String(userId || '').trim();
  if (!key) throw new Error('userId wajib diisi');
  const auth: ScanAuth = { apiKey: options.apiKey };

  const cached = cache.get(key);
  if (!options.force && cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.data;

  const running = inFlight.get(key);
  if (running) return running;

  const job = (async () => {
    try {
      const data = await scan(key, auth);
      cache.set(key, { at: Date.now(), data });
      if (cache.size > MAX_CACHE_ENTRIES) {
        const oldest = Array.from(cache.entries()).sort((a, b) => a[1].at - b[1].at)[0];
        if (oldest) cache.delete(oldest[0]);
      }
      return data;
    } catch (err) {
      // Rate limit / gangguan API: pakai hasil terakhir bila ada.
      if (cached) return cached.data;
      throw err;
    } finally {
      inFlight.delete(key);
    }
  })();

  inFlight.set(key, job);
  return job;
}
