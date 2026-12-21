// server.ts
import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs/promises';
import dotenv from 'dotenv';
dotenv.config(); // .env lokal (gitignored)
import { handleWareraProxy, handleLiveMarketStats, callCommunity } from './src/utils/proxyHandler';
import { mountDiscord } from './functions/api/express-mount';
import { loadTestData } from './src/utils/testDataLoader';
import { callApi2, batchApi2, callApi2OrCommunity, getOwnerToken } from './functions/api/_shared/api2';
import { BURSA_ITEMS_FALLBACK, bucketStartMs, isValidItemCode, mergeTxIntoRow, tfSpec, type CandleRow, type CandleTF, type CandleTx } from './functions/api/_shared/candles';
import { fetchItemTurnover } from './functions/api/_shared/itemTurnover';
import { getPlayerDamageToday } from './functions/api/_shared/playerDamage';
import {
  CONTRACT_BASELINE_TABLE,
  CONTRACT_CHAIN_TABLE,
  CONTRACT_META_TABLE,
  cleanupInactiveBaseline,
  parseSnapshot,
  runContractBaselineWorker,
  type ContractStore,
} from './functions/api/_shared/contractBaseline';

// ─── Database dual-project (migrasi 2 database) ────────────────────
// Core: negara, kas, pajak, perang, snapshot. Bigdata: pabrik, roster,
// sensus pemain, account_tx, cache bursa, work_daily.
const DB_CORE_URL = (process.env.SUPABASE_CORE_URL || process.env.SUPABASE_URL || '').replace(/\/$/, '');
const DB_CORE_KEY = process.env.SUPABASE_CORE_SERVICE_KEY || process.env.SUPABASE_SERVICE_KEY || '';
const DB_BIGDATA_URL = (process.env.SUPABASE_BIGDATA_URL || DB_CORE_URL).replace(/\/$/, '');
const DB_BIGDATA_KEY = process.env.SUPABASE_BIGDATA_SERVICE_KEY || DB_CORE_KEY;
const SB_BIGDATA_TABLES = new Set([
  'factories',
  'active_roster',
  'user_profiles',
  'country_players',
  'trading_search_cache',
  'account_tx',
  'work_daily',
  'seller_country',
  'market_tx',
  'trading_tx',
  'weekly_tax',
  'ingest_state',
  'battle_orders',
  'law_spend',
  'bursa_candles',
  'bursa_frontier',
  'alliances',
  'alliance_members',
  'market_history',
  'market_prices',
  'regions',
  'dim_company_estimate',
  'item_turnover',
  'item_turnover_users',
  'battle_damage',
  'battle_damage_agg',
  'battles_meta',
  'battle_live_round',
]);

/** Pilih kredensial sesuai nama tabel pada path PostgREST (mis. 'account_tx?...'). */
function sbResolve(pathOrTable: string, sbUrl: string, sbKey: string): { url: string; key: string } {
  const table = String(pathOrTable).split('?')[0].replace(/^\/+/, '').split('/')[0];
  if (SB_BIGDATA_TABLES.has(table)) return { url: DB_BIGDATA_URL, key: DB_BIGDATA_KEY };
  return { url: sbUrl || DB_CORE_URL, key: sbKey || DB_CORE_KEY };
}

// ─── Simple File Cache ─────────────────────────────────────────────
const CACHE_DIR = path.join(process.cwd(), 'cache');
const CACHE_FILE = path.join(CACHE_DIR, 'market_prices.json');
const PLAYER_DAMAGE_CACHE_FILE = path.join(CACHE_DIR, 'player-damage-daily.json');
const CACHE_TTL_MS = 60_000; // 60 detik

// ─── Sumber data: API komunitas api2.warera.io (satu-satunya) ──
// api2.warera.io & gateway.warerastats.io sudah TIDAK dipakai lagi.

// ─── UserLite cache + throttle (hindari 429 Cloudflare) ──
const USER_LITE_TTL_MS = 5 * 60 * 1000; // 5 menit
const USER_LITE_CONCURRENCY = 5;
const USER_LITE_DELAY_MS = 120;
const userLiteCache = new Map<string, { username: string; avatarUrl: string; country: string; fetchedAt: number }>();

async function fetchUserLiteThrottled(userIds: string[]): Promise<Map<string, { username: string; avatarUrl: string; country: string }>> {
  const result = new Map<string, { username: string; avatarUrl: string; country: string }>();
  // isi dari cache dulu
  const toFetch: string[] = [];
  for (const id of userIds) {
    const cached = userLiteCache.get(id);
    if (cached && Date.now() - cached.fetchedAt < USER_LITE_TTL_MS) {
      result.set(id, { username: cached.username, avatarUrl: cached.avatarUrl, country: cached.country || '' });
    } else {
      toFetch.push(id);
    }
  }
  if (toFetch.length === 0) return result;

  // batch 5 concurrent + delay antar batch
  for (let i = 0; i < toFetch.length; i += USER_LITE_CONCURRENCY) {
    const batch = toFetch.slice(i, i + USER_LITE_CONCURRENCY);
    await Promise.all(batch.map(async (userId) => {
      try {
        // retry 429 sekali
        let data: any = await callCommunity('user.getUserLite', { userId }, 4000);
        if (!data) {
          await new Promise(r => setTimeout(r, 800));
          data = await callCommunity('user.getUserLite', { userId }, 4000);
        }
        const user = data?.result?.data;
        const entry = {
          username: user?.username || `${userId.slice(0, 8)}...`,
          avatarUrl: user?.avatarUrl || '',
          country: String(user?.country || ''),
        };
        userLiteCache.set(userId, { ...entry, fetchedAt: Date.now() });
        result.set(userId, entry);
      } catch {
        const fallback = { username: `${userId.slice(0, 8)}...`, avatarUrl: '', country: '' };
        result.set(userId, fallback);
      }
    }));
    if (i + USER_LITE_CONCURRENCY < toFetch.length) {
      await new Promise(r => setTimeout(r, USER_LITE_DELAY_MS));
    }
  }
  return result;
}

interface MarketResponse {
  [key: string]: any;
  _meta?: {
    fetchedAt?: string;
    source?: string;
    cached?: boolean;
    [key: string]: any;
  };
}

interface MarketCache {
  data: any;
  fetchedAt: string;
  source: string;
}

async function getCachedMarketData(): Promise<MarketCache | null> {
  try {
    const raw = await fs.readFile(CACHE_FILE, 'utf-8');
    const cache: MarketCache = JSON.parse(raw);
    const age = Date.now() - new Date(cache.fetchedAt).getTime();
    return age < CACHE_TTL_MS ? cache : null;
  } catch {
    return null;
  }
}

async function setCachedMarketData(data: any, source: string) {
  await fs.mkdir(CACHE_DIR, { recursive: true });
  await fs.writeFile(CACHE_FILE, JSON.stringify({
    data,
    fetchedAt: new Date().toISOString(),
    source,
  }, null, 2));
}

// ─── Cache damage harian (dev) ─────────────────────────────────────
// File cache hanya untuk hasil scan api2 (serverless/dev). Jalur produksi
// utama adalah tabel battle_damage via readPlayerDamageDb (lihat /api/tracker/player-damage).
const PLAYER_DAMAGE_FRESH_MS = 5 * 60_000;

async function readPlayerDamageCache(userId: string): Promise<{ data: any; ageMs: number } | null> {
  try {
    const raw = await fs.readFile(PLAYER_DAMAGE_CACHE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, { at: number; data: any }>;
    const entry = parsed?.[userId];
    if (!entry?.data) return null;
    return { data: entry.data, ageMs: Date.now() - Number(entry.at || 0) };
  } catch {
    return null;
  }
}

async function writePlayerDamageCache(userId: string, data: any): Promise<void> {
  try {
    await fs.mkdir(CACHE_DIR, { recursive: true });
    let all: Record<string, { at: number; data: any }> = {};
    try {
      all = JSON.parse(await fs.readFile(PLAYER_DAMAGE_CACHE_FILE, 'utf8'));
    } catch {
      all = {};
    }
    all[userId] = { at: Date.now(), data };
    await fs.writeFile(PLAYER_DAMAGE_CACHE_FILE, JSON.stringify(all));
  } catch (err) {
    console.log('[Player Damage] gagal simpan cache:', (err as any)?.message || err);
  }
}

// ─── Damage Hari Ini: baca DB (battle_damage) sebelum scan api2 ─────────
const PLAYER_DAMAGE_DB_TTL_MS = 15 * 60_000;

interface PlayerDamageDbResult {
  totalDamage: number;
  battles: number;
  lastCapturedAt: string | null;
}

// Maksimal baris per page select (attacker+defender; 1000 = ~500 battle/hari).
const PLAYER_DAMAGE_DB_MAX_ROWS = 5000;

// SQL RPC `player_damage_daily` (migration/era_top_damage_rpc.sql) kalau ada.
async function readPlayerDamageDbRpc(
  userId: string,
  date: string,
  creds: { url: string; key: string },
): Promise<PlayerDamageDbResult | null> {
  try {
    const res = await fetch(`${creds.url}/rest/v1/rpc/player_damage_daily`, {
      method: 'POST',
      headers: {
        apikey: creds.key,
        Authorization: `Bearer ${creds.key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ p_user_id: userId, p_date: date }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const rows: any[] = await res.json();
    const r = Array.isArray(rows) ? rows[0] : null;
    if (!r) return null;
    return {
      totalDamage: Number(r.total_damage) || 0,
      battles: Number(r.battles) || 0,
      lastCapturedAt: r.last_captured_at ? String(r.last_captured_at) : null,
    };
  } catch {
    return null;
  }
}

// Fallback: langsung select battle_damage (RPC belum ada di DB lama).
async function readPlayerDamageDbPages(
  userId: string,
  date: string,
  creds: { url: string; key: string },
  maxRows: number = PLAYER_DAMAGE_DB_MAX_ROWS,
  fromDate: string = '',
): Promise<any[]> {
  const base = `battle_damage?user_id=eq.${encodeURIComponent(userId)}&${date ? `battle_date=eq.${date}` : `battle_date=gte.${fromDate}`}&select=battle_id,side,damage,captured_at,battle_date&order=battle_id.asc&limit=1000`;
  const rows: any[] = [];
  for (let offset = 0; offset < maxRows; offset += 1000) {
    const pageRows = (await fetch(
      `${creds.url}/rest/v1/${base}&offset=${offset}`,
      {
        method: 'GET',
        headers: {
          apikey: creds.key,
          Authorization: `Bearer ${creds.key}`,
        },
      },
    ).then((r) => r.json()).catch(() => [])) as any[];
    if (!Array.isArray(pageRows) || pageRows.length === 0) break;
    rows.push(...pageRows);
    if (pageRows.length < 1000) break;
  }
  return rows;
}

// Riwayat harian dari DB (battle_damage) — dipakai UI untuk rincian "sasaran".
async function readPlayerDamageDbUserAll(
  userId: string,
  days: number,
  sbDev: (url: string, key: string, path: string) => Promise<any[]>,
): Promise<any[] | null> {
  const creds = { url: DB_BIGDATA_URL, key: DB_BIGDATA_KEY };
  const rpc = await readPlayerDamageDbUserAllRpc(userId, days, creds);
  if (rpc) return rpc;
  try {
    const from = new Date(Date.now() - (days - 1) * 86400_000).toISOString().slice(0, 10);
    const rows = await readPlayerDamageDbPages(userId, '', creds, PLAYER_DAMAGE_DB_MAX_ROWS, from);
    if (rows.length === 0) return null;
    const byDay = new Map<string, { totalDamage: number; battles: Set<string> }>();
    for (const r of rows) {
      const date = String(r?.battle_date || '');
      if (!date) continue;
      const e = byDay.get(date) || { totalDamage: 0, battles: new Set<string>() };
      e.totalDamage += Number(r?.damage) || 0;
      if (r?.battle_id) e.battles.add(String(r.battle_id));
      byDay.set(date, e);
    }
    return [...byDay.entries()]
      .map(([date, v]) => ({
        date,
        totalDamage: v.totalDamage,
        battles: v.battles.size,
        lastCapturedAt: null,
      }))
      .sort((a, b) => a.date.localeCompare(b.date));
  } catch {
    return null;
  }
}

async function readPlayerDamageDbUserAllRpc(
  userId: string,
  days: number,
  creds: { url: string; key: string },
): Promise<any[] | null> {
  try {
    const res = await fetch(`${creds.url}/rest/v1/rpc/player_damage_daily_range`, {
      method: 'POST',
      headers: {
        apikey: creds.key,
        Authorization: `Bearer ${creds.key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ p_user_id: userId, p_days: days }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const rows: any[] = await res.json();
    return Array.isArray(rows) ? rows : null;
  } catch {
    return null;
  }
}

async function readPlayerDamageDb(
  userId: string,
  date: string,
  sbDev: (url: string, key: string, path: string) => Promise<any[]>,
): Promise<PlayerDamageDbResult | null> {
  const creds = { url: DB_BIGDATA_URL, key: DB_BIGDATA_KEY };
  const rpc = await readPlayerDamageDbRpc(userId, date, creds);
  if (rpc) return rpc;
  try {
    const rows = await readPlayerDamageDbPages(userId, date, creds);
    if (rows.length === 0) return null;
    let total = 0;
    let battles = new Set<string>();
    let lastCapturedAt: string | null = null;
    for (const r of rows) {
      total += Number(r?.damage) || 0;
      if (r?.battle_id) battles.add(String(r.battle_id));
      const cap = r?.captured_at ? new Date(String(r.captured_at)).getTime() : 0;
      if (Number.isFinite(cap) && (!lastCapturedAt || cap > new Date(lastCapturedAt).getTime())) {
        lastCapturedAt = String(r.captured_at);
      }
    }
    return { totalDamage: total, battles: battles.size, lastCapturedAt };
  } catch {
    return null;
  }
}

async function readPlayerDamageBattlesDb(
  userId: string,
  date: string,
): Promise<any[] | null> {
  try {
    const creds = { url: DB_BIGDATA_URL, key: DB_BIGDATA_KEY };
    const res = await fetch(
      `${creds.url}/rest/v1/battle_damage?` +
      `user_id=eq.${encodeURIComponent(userId)}&` +
      `battle_date=eq.${encodeURIComponent(date)}&` +
      `select=battle_id,user_id,side,damage,battle_date,captured_at,loot_summary&` +
      `order=damage.desc&limit=1000`,
      {
        headers: {
          apikey: creds.key,
          Authorization: `Bearer ${creds.key}`,
        },
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!res.ok) return null;
    const rows = await res.json();
    return Array.isArray(rows) ? rows : null;
  } catch (e) {
    console.error('[readPlayerDamageBattlesDb]', e);
    return null;
  }
}

// ─── Server ────────────────────────────────────────────────────────
async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT || 3000);

  // ✅ FIX #1: CORS yang aman (jangan wildcard + credentials)
  const allowedOrigins = (process.env.ALLOWED_ORIGINS || 'http://localhost:5173,http://localhost:3000').split(',');
  app.use(cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error('Not allowed by CORS'));
      }
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-API-Key',
      'X-Signature-Ed25519',
      'X-Signature-Timestamp',
      'X-Cron-Secret',
      'X-Ingest-Token',
    ],
    credentials: true,
  }));

  // Discord: raw body untuk verifikasi signature, jadi harus sebelum express.json().
  mountDiscord(app);

  app.use(express.json());

  // Ingest internal (X-Ingest-Token gate): refresh api2 -> DB cache.
  app.post('/api/ingest/run', async (req, res) => {
    try {
      const mod = await import('./functions/api/ingest/run.js');
      await mod.default(req as any, res as any);
    } catch (e: any) {
      res.status(500).json({ error: String(e?.message || e) });
    }
  });

  // 1. Health
  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', message: 'WarEra Companion Proxy Server is running.' });
  });

  // 2.0 Ringkasan damage hari ini per user (DB-first, dipakai profil).
  // Uji cepat: curl 'http://localhost:3000/api/tracker/player-damage?userId=<id>'
  // → response `source: db|scan|cache` + `fromDb`.

  // 2. Players Proxy
  app.all('/api/players/:procedure', async (req, res) => {
    const { procedure } = req.params;

    let rawInput: Record<string, any> = {};
    if (req.method === 'GET') {
      rawInput = req.query as Record<string, any>;
    } else {
      rawInput = req.body?.input ?? req.body ?? {};
    }

    const input: Record<string, any> = { ...rawInput };
    for (const key in input) {
      if (typeof input[key] === 'string' && input[key].trim() !== '') {
        const raw = input[key].trim();
        // Batch GET mengirim input per prosedur sebagai JSON pada key "0", "1", ...
        if (/^\d+$/.test(key) && (raw.startsWith('{') || raw.startsWith('['))) {
          try {
            input[key] = JSON.parse(raw);
            continue;
          } catch {
            // Biarkan sebagai string bila bukan JSON valid.
          }
        }
        const v = raw.toLowerCase();
        if (v === 'true' || v === 'false') {
          input[key] = v === 'true';
        } else {
          const num = Number(raw);
          if (raw !== '' && !Number.isNaN(num)) input[key] = num;
        }
      }
    }

    try {
      const callerKey = String(req.headers['x-api-key'] || '');
      const activeKey = callerKey || getOwnerToken(null);
      const privateProc = (name: string) =>
        name.startsWith('transaction.') ||
        name.startsWith('inventoryAccount.') ||
        name.startsWith('userAccount.');
      if (!activeKey && procedure.split(',').some(privateProc)) {
        return res.status(401).json({ error: 'X-API-Key required for private procedures' });
      }

      if (procedure.includes(',')) {
        const names = procedure.split(',');
        const calls = names.map((name, i) => ({
          procedure: name,
          input: (input[String(i)] && typeof input[String(i)] === 'object'
            ? input[String(i)]
            : {}) as Record<string, any>,
        }));
        const results = await batchApi2(calls, activeKey || null, 15000);
        return res.status(200).json({ success: true, results });
      }

      const json = await callApi2(procedure, input, activeKey);
      if (!json) {
        return res.status(502).json({ error: `Upstream API unavailable (${procedure})` });
      }
      res.status(200).json(json);
    } catch (err: any) {
      console.error(`[Proxy Error] Failed to fetch procedure ${procedure}:`, err);
      // ✅ FIX #2: Jangan kirim detail error ke client
      res.status(502).json({ error: 'Upstream API unavailable' });
    }
  });


  // 2.4 Oil Maintenance — konsumsi Oil (Bunker + Pacification Center) per region
  const OIL_MAINT_CACHE_FILE = path.join(CACHE_DIR, 'oil_maintenance.json');
  const OIL_MAINT_TTL_MS = 120_000; // 2 menit

  app.get('/api/tracker/oil-maintenance', async (req, res) => {
    const countryId = String(req.query.countryId || '6813b6d546e731854c7ac829');
    try {
      // Cache file sederhana (mirip market prices)
      try {
        const raw = await fs.readFile(OIL_MAINT_CACHE_FILE, 'utf-8');
        const c = JSON.parse(raw);
        const age = Date.now() - new Date(c.fetchedAt).getTime();
        if (age < OIL_MAINT_TTL_MS && c.countryId === countryId) {
          return res.json(c.payload);
        }
      } catch { /* cache miss */ }

      const BUNKER_SCALE: Record<number, number> = { 1: 0.04, 2: 0.08, 3: 0.16, 4: 0.32, 5: 0.64 };
      const BUNKER_MIN: Record<number, number> = { 1: 1, 2: 2, 3: 5, 4: 10, 5: 25 };
      const PC_SCALE: Record<number, number> = { 1: 0.05, 2: 0.1, 3: 0.2, 4: 0.4, 5: 0.8 };
      const PC_MIN: Record<number, number> = { 1: 1, 2: 2, 3: 5, 4: 10, 5: 25 };

      const regionJson = await callCommunity('region.getAll', {});
      const regionsAll = Array.isArray(regionJson?.result?.data) ? regionJson.result.data : [];
      const countryRegions = regionsAll.filter((r: any) => r?.country === countryId);

      const countryJson = await callCommunity('country.getCountryById', { countryId });
      const averageDevelopment = Number(countryJson?.result?.data?.averageDevelopment) || 0;

      const pricesJson = await callCommunity('itemTrading.getPrices', {});
      const prices: Record<string, any> = pricesJson?.result?.data ?? {};
      const oilPrice = Number(prices?.oil) || Number(prices?.Oil) || 0;

      const fetchUpgrade = async (upgradeType: string, regionId: string, attempts = 3) => {
        for (let i = 0; i < attempts; i++) {
          try {
            const j = await callCommunity('upgrade.getUpgradeByTypeAndEntity', { upgradeType, regionId });
            if (j?.result?.data) return j.result.data;
          } catch { /* retry */ }
          if (i < attempts - 1) await new Promise((r) => setTimeout(r, 300));
        }
        return null;
      };

      const round = (v: number, d: number) => {
        const f = Math.pow(10, d);
        return Math.round(v * f) / f;
      };

      const regions = [];
      for (const r of countryRegions) {
        const [bunker, pc] = await Promise.all([
          fetchUpgrade('bunker', r._id),
          fetchUpgrade('pacificationCenter', r._id),
        ]);
        const bunkerLevel = Number(bunker?.level) || 0;
        const bunkerStatus = bunker?.status === 'active' ? 'active' : bunker?.status === 'pending' ? 'activating' : 'off';
        const pcLevel = Number(pc?.level) || 0;
        const pcStatus = pc?.status === 'active' ? 'active' : pc?.status === 'pending' ? 'activating' : 'off';
        const bunkerOil = bunkerStatus === 'active' && bunkerLevel > 0
          ? Math.max(BUNKER_MIN[bunkerLevel] ?? 0, (BUNKER_SCALE[bunkerLevel] ?? 0) * averageDevelopment)
          : 0;
        const pcOil = pcStatus === 'active' && pcLevel > 0
          ? Math.max(PC_MIN[pcLevel] ?? 0, (PC_SCALE[pcLevel] ?? 0) * Number(r.development))
          : 0;
        const oilPerHour = bunkerOil + pcOil;
        regions.push({
          regionId: r._id,
          code: r.code || '',
          name: r.name || r.code || '',
          development: Number(r.development) || 0,
          bunkerLevel,
          bunkerStatus,
          pacificationCenterLevel: pcLevel,
          pacificationCenterStatus: pcStatus,
          oilPerHour: round(oilPerHour, 1),
          goldPerHour: round(oilPerHour * oilPrice, 2),
        });
      }

      const counts = { active: 0, activating: 0, off: 0 };
      let totalOilPerHour = 0;
      let totalGoldPerHour = 0;
      for (const r of regions) {
        counts.active += r.bunkerStatus === 'active' ? 1 : 0;
        counts.active += r.pacificationCenterStatus === 'active' ? 1 : 0;
        counts.activating += r.bunkerStatus === 'activating' ? 1 : 0;
        counts.activating += r.pacificationCenterStatus === 'activating' ? 1 : 0;
        counts.off += r.bunkerStatus === 'off' ? 1 : 0;
        counts.off += r.pacificationCenterStatus === 'off' ? 1 : 0;
        totalOilPerHour += r.oilPerHour;
        totalGoldPerHour += r.goldPerHour;
      }

      const payload = {
        success: true,
        data: {
          countryId,
          oilPrice: round(oilPrice, 4),
          averageDevelopment: round(averageDevelopment, 2),
          fetchedAt: new Date().toISOString(),
          regions: regions.sort((a: any, b: any) => {
            const rank = (s: string) => (s === 'active' ? 0 : s === 'activating' ? 1 : 2);
            return rank(a.bunkerStatus) - rank(b.bunkerStatus) || a.name.localeCompare(b.name);
          }),
          counts,
          totalOilPerHour: round(totalOilPerHour, 1),
          totalGoldPerHour: round(totalGoldPerHour, 2),
        },
      };

      await fs.mkdir(CACHE_DIR, { recursive: true });
      await fs.writeFile(OIL_MAINT_CACHE_FILE, JSON.stringify({ countryId, fetchedAt: new Date().toISOString(), payload }, null, 2));
      res.set('Cache-Control', 'public, max-age=60');
      return res.json(payload);
    } catch (err: any) {
      console.error('[Oil Maintenance Error]', err);
      return res.status(502).json({ success: false, error: 'Gagal mengambil data maintenance oil' });
    }
  });

  // 2.4.1 Tracker Transactions — riwayat transaksi per negara
  app.get('/api/tracker/transactions', async (req, res) => {
    const countryId = String(req.query.countryId || '6813b6d546e731854c7ac829');
    const transactionType = String(req.query.transactionType || '') || undefined;
    try {
      const all: any[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < 200; page++) {
        const input: Record<string, any> = { countryId, limit: 100 };
        if (transactionType) input.transactionType = transactionType;
        if (cursor) input.cursor = cursor;

        const json = await callApi2OrCommunity('transaction.getPaginatedTransactions', input, null);
        const data = json?.result?.data;
        const items = Array.isArray(data?.items) ? data.items : [];
        all.push(...items);
        cursor = data?.nextCursor || null;
        if (!cursor) break;
      }

      const toNum = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

      const transactions = all.map((t: any) => ({
        _id: t?._id || '',
        itemCode: t?.itemCode || '',
        money: toNum(t?.money),
        quantity: toNum(t?.quantity),
        unitPrice: toNum(t?.quantity) > 0 ? toNum(t?.money) / toNum(t?.quantity) : 0,
        sellerId: t?.sellerId || '',
        buyerId: t?.buyerId || '',
        sellerName: '',
        buyerName: '',
        sellerCountryId: t?.sellerCountryId || '',
        buyerCountryId: t?.buyerCountryId || '',
        transactionType: t?.transactionType || '',
        createdAt: t?.createdAt || t?.offerCreatedAt || '',
      }));

      res.json({
        success: true,
        data: { countryId, fetchedAt: new Date().toISOString(), total: transactions.length, transactions },
      });
    } catch (err: any) {
      console.error('[Tracker Transactions] Error:', err);
      res.status(502).json({ success: false, error: 'Gagal mengambil data transaksi negara' });
    }
  });

  // ─── Helper tracker mingguan (Senin 00:00 UTC) + Database REST (dev) ──
  function mondayDev(input: string | Date): string {
    const d = new Date(input);
    const diff = (d.getUTCDay() + 6) % 7;
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diff)).toISOString().slice(0, 10);
  }
  // ─── In-Memory Storage for DB-backed tables (fallback when SUPABASE_URL not configured) ──
  const inMemoryStore = new Map<string, any[]>();

  // Snapshot CSV test_data hanya untuk dev lokal. Production selalu memakai
  // PostgreSQL/PostgREST lokal; CSV tidak boleh ikut terbaca di production.
  const useTestData =
    process.env.USE_TEST_DATA === 'true' || process.env.NODE_ENV !== 'production';

  if (useTestData) {
    const seedResult = loadTestData();
    if (seedResult.success && seedResult.data) {
      inMemoryStore.set('countries', seedResult.data.countries);
      inMemoryStore.set('country_players', seedResult.data.country_players);
      inMemoryStore.set('market_prices', seedResult.data.market_prices);
      inMemoryStore.set('market_history', seedResult.data.market_history);
      inMemoryStore.set('alliances', seedResult.data.alliances);
      inMemoryStore.set('alliance_members', seedResult.data.alliance_members);
      inMemoryStore.set('regions', seedResult.data.regions);
      console.log(
        `[TEST_DATA] loaded ${seedResult.data.countries.length} countries, ` +
          `${seedResult.data.country_players.length} players, ` +
          `${seedResult.data.market_prices.length} prices, ` +
          `${seedResult.data.market_history.length} history rows, ` +
          `${seedResult.data.alliances.length} alliances, ` +
          `${seedResult.data.alliance_members.length} alliance members, ` +
          `${seedResult.data.regions.length} regions`
      );
    } else {
      console.warn(`[TEST_DATA] skipped: ${seedResult.error || 'no data'}`);
    }
  } else {
    console.log('[DATA] production: test_data nonaktif, sumber = PostgreSQL/PostgREST lokal');
  }

  function queryInMemoryTable(table: string, queryStr: string): any[] {
    const rows = inMemoryStore.get(table) || [];
    if (!queryStr) return [...rows];

    const decoded = decodeURIComponent(queryStr);
    const params = new URLSearchParams(decoded);
    let filtered = [...rows];

    for (const [key, rawVal] of params.entries()) {
      if (key === 'select' || key === 'order' || key === 'limit' || key === 'offset') continue;
      const val = rawVal.trim();
      if (val.startsWith('eq.')) {
        const target = val.slice(3);
        filtered = filtered.filter((r) => String(r[key] ?? '') === target);
      } else if (val.startsWith('in.(') && val.endsWith(')')) {
        const targetSet = new Set(val.slice(4, -1).split(',').map((s) => s.trim()));
        filtered = filtered.filter((r) => targetSet.has(String(r[key] ?? '')));
      } else if (val.startsWith('gte.')) {
        const target = val.slice(4);
        filtered = filtered.filter((r) => String(r[key] ?? '') >= target);
      } else if (val.startsWith('lte.')) {
        const target = val.slice(4);
        filtered = filtered.filter((r) => String(r[key] ?? '') <= target);
      } else if (val.startsWith('gt.')) {
        const target = val.slice(3);
        filtered = filtered.filter((r) => String(r[key] ?? '') > target);
      } else if (val.startsWith('lt.')) {
        const target = val.slice(3);
        filtered = filtered.filter((r) => String(r[key] ?? '') < target);
      }
    }

    const order = params.get('order');
    if (order) {
      const [field, dir] = order.split('.');
      const isDesc = dir === 'desc';
      filtered.sort((a, b) => {
        const va = a[field] ?? '';
        const vb = b[field] ?? '';
        if (typeof va === 'number' && typeof vb === 'number') {
          return isDesc ? vb - va : va - vb;
        }
        const sa = String(va);
        const sb = String(vb);
        if (sa < sb) return isDesc ? 1 : -1;
        if (sa > sb) return isDesc ? -1 : 1;
        return 0;
      });
    }

    const offset = params.get('offset');
    if (offset) {
      const off = Number(offset);
      if (Number.isFinite(off) && off > 0) {
        filtered = filtered.slice(off);
      }
    }

    const limit = params.get('limit');
    if (limit) {
      const lim = Number(limit);
      if (Number.isFinite(lim) && lim > 0) {
        filtered = filtered.slice(0, lim);
      }
    }

    return filtered;
  }

  function upsertInMemoryTable(table: string, rows: Record<string, any>[], onConflict: string, merge: boolean): any[] {
    if (!rows || rows.length === 0) return [];
    let existing = inMemoryStore.get(table) || [];
    const keys = onConflict ? onConflict.split(',').map((s) => s.trim()) : ['id'];
    const getKey = (r: any) => keys.map((k) => String(r[k] ?? '')).join('|');

    const indexMap = new Map<string, number>();
    existing.forEach((r, idx) => indexMap.set(getKey(r), idx));

    const insertedOrMerged: any[] = [];
    for (const row of rows) {
      const k = getKey(row);
      if (indexMap.has(k)) {
        const idx = indexMap.get(k)!;
        if (merge) {
          existing[idx] = { ...existing[idx], ...row };
          insertedOrMerged.push(existing[idx]);
        }
      } else {
        existing.push({ ...row });
        indexMap.set(k, existing.length - 1);
        insertedOrMerged.push(row);
      }
    }
    inMemoryStore.set(table, existing);
    return insertedOrMerged;
  }

  function updateInMemoryTable(table: string, patch: Record<string, any>, queryStr: string): any[] {
    const existing = inMemoryStore.get(table) || [];
    const decoded = decodeURIComponent(queryStr);
    const params = new URLSearchParams(decoded);
    const updated: any[] = [];

    for (let i = 0; i < existing.length; i++) {
      const r = existing[i];
      let match = true;
      for (const [key, rawVal] of params.entries()) {
        if (key === 'select' || key === 'order' || key === 'limit' || key === 'offset') continue;
        const val = rawVal.trim();
        if (val.startsWith('eq.')) {
          if (String(r[key] ?? '') !== val.slice(3)) match = false;
        } else if (val.startsWith('in.(') && val.endsWith(')')) {
          const targetSet = new Set(val.slice(4, -1).split(',').map((s) => s.trim()));
          if (!targetSet.has(String(r[key] ?? ''))) match = false;
        }
        if (!match) break;
      }
      if (match) {
        existing[i] = { ...existing[i], ...patch };
        updated.push(existing[i]);
      }
    }
    inMemoryStore.set(table, existing);
    return updated;
  }

  async function sbDev(sbUrl: string, sbKey: string, path: string): Promise<any[]> {
    const [table, q] = path.split('?');
    const creds = sbResolve(table, sbUrl, sbKey);

    // Mode dev: boleh pakai CSV test_data lebih dulu bila tabel sudah di-seed.
    // Production: selalu PostgREST lokal (USE_TEST_DATA harus 'true' untuk override).
    const isProduction = process.env.NODE_ENV === 'production';
    const preferLocal =
      inMemoryStore.has(table) &&
      (isProduction ? process.env.USE_TEST_DATA === 'true' : process.env.USE_TEST_DATA !== 'false');
    if (preferLocal) {
      return queryInMemoryTable(table, q || '');
    }

    if (!creds.url || !creds.key) {
      return queryInMemoryTable(table, q || '');
    }
    try {
      const r = await fetch(`${creds.url}/rest/v1/${path}`, {
        headers: { apikey: creds.key, Authorization: `Bearer ${creds.key}` },
        signal: AbortSignal.timeout(5000),
      });
      if (!r.ok) throw new Error(`DB ${r.status}`);
      const t = await r.text();
      return t ? JSON.parse(t) : [];
    } catch (e: any) {
      if (isProduction) {
        console.warn(`[DATA] PostgREST gagal (${table}): ${e?.message || e}`);
      }
      return queryInMemoryTable(table, q || '');
    }
  }

  async function sbCount(sbUrl: string, sbKey: string, path: string): Promise<number> {
    const [table] = path.split('?');
    const creds = sbResolve(table, sbUrl, sbKey);
    if (!creds.url || !creds.key) return 0;
    try {
      const suffix = path.includes('?') ? '&select=*&limit=1' : '?select=*&limit=1';
      const r = await fetch(`${creds.url}/rest/v1/${path}${suffix}`, {
        headers: {
          apikey: creds.key,
          Authorization: `Bearer ${creds.key}`,
          Prefer: 'count=exact',
          Range: '0-0',
        },
        signal: AbortSignal.timeout(5000),
      });
      if (!r.ok) return 0;
      const range = r.headers.get('content-range') || '';
      const total = Number(range.split('/')[1]);
      return Number.isFinite(total) ? total : 0;
    } catch {
      return 0;
    }
  }

  // Harga acuan dari tabel market_prices di PostgreSQL/PostgREST lokal.
  async function readMarketPricesFallback(): Promise<Record<string, number>> {
    const sbUrl = DB_CORE_URL;
    const sbKey = DB_CORE_KEY;
    const rows = await sbDev(sbUrl, sbKey, 'market_prices?select=item_code,price&limit=500').catch(() => []);
    const prices: Record<string, number> = {};
    for (const row of Array.isArray(rows) ? rows : []) {
      const code = String((row as any)?.item_code || '').trim();
      const price = Number((row as any)?.price);
      if (!code || !Number.isFinite(price) || price <= 0) continue;
      prices[code] = price;
    }
    return prices;
  }

  interface HistoryOverview {
    price: number;
    change24h: number | null;
    change7d: number | null;
    volume24h: number; // omzet (money), bukan quantity
    spark: number[];
  }

  async function readMarketHistoryOverview(): Promise<Map<string, HistoryOverview>> {
    const sbUrl = DB_CORE_URL;
    const sbKey = DB_CORE_KEY;
    const rows = await sbDev(
      sbUrl,
      sbKey,
      'market_history?select=item_code,day_index,total_quantity,avg_value&limit=10000'
    ).catch(() => []);

    const grouped = new Map<string, { day: number; avg: number; qty: number }[]>();
    for (const row of Array.isArray(rows) ? rows : []) {
      const code = String((row as any)?.item_code || '').trim();
      const day = Number((row as any)?.day_index);
      const avg = Number((row as any)?.avg_value);
      const qty = Number((row as any)?.total_quantity) || 0;
      if (!code || !Number.isFinite(day) || !Number.isFinite(avg) || avg <= 0) continue;
      const list = grouped.get(code);
      if (list) list.push({ day, avg, qty });
      else grouped.set(code, [{ day, avg, qty }]);
    }

    const result = new Map<string, HistoryOverview>();
    for (const [code, points] of grouped) {
      points.sort((a, b) => a.day - b.day);
      const last = points[points.length - 1];
      const prev = points.length > 1 ? points[points.length - 2] : null;
      const targetDay = last.day - 7;
      const base7 = [...points].reverse().find((point) => point.day <= targetDay) || points[0];
      const change = (base: number): number | null => {
        if (!(base > 0) || base === last.avg) return null;
        return ((last.avg - base) / base) * 100;
      };
      result.set(code, {
        price: last.avg,
        change24h: prev ? change(prev.avg) : null,
        change7d: change(base7.avg),
        volume24h: last.qty * last.avg, // samakan dengan candle: omzet (money), bukan quantity
        spark: points.slice(-24).map((point) => point.avg),
      });
    }
    return result;
  }

  async function sbDevUpsert(sbUrl: string, sbKey: string, table: string, rows: Record<string, any>[], onConflict: string, merge: boolean): Promise<any[]> {
    if (rows.length === 0) return [];
    const creds = sbResolve(table, sbUrl, sbKey);
    if (!creds.url || !creds.key) {
      return upsertInMemoryTable(table, rows, onConflict, merge);
    }
    try {
      const r = await fetch(`${creds.url}/rest/v1/${table}?on_conflict=${onConflict}`, {
        method: 'POST',
        headers: { apikey: creds.key, Authorization: `Bearer ${creds.key}`, 'Content-Type': 'application/json', Prefer: `${merge ? 'resolution=merge-duplicates' : 'resolution=ignore-duplicates'},return=representation` },
        body: JSON.stringify(rows),
      });
      if (!r.ok) throw new Error(`DB upsert ${r.status}`);
      const t = await r.text();
      return t ? JSON.parse(t) : [];
    } catch {
      return upsertInMemoryTable(table, rows, onConflict, merge);
    }
  }

  async function sbDevUpdateReturn(sbUrl: string, sbKey: string, table: string, patch: Record<string, any>, query: string): Promise<any[]> {
    const creds = sbResolve(table, sbUrl, sbKey);
    if (!creds.url || !creds.key) {
      return updateInMemoryTable(table, patch, query);
    }
    try {
      const r = await fetch(`${creds.url}/rest/v1/${table}?${query}`, {
        method: 'PATCH',
        headers: { apikey: creds.key, Authorization: `Bearer ${creds.key}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
        body: JSON.stringify(patch),
      });
      if (!r.ok) throw new Error(`DB update ${r.status}`);
      const t = await r.text();
      return t ? JSON.parse(t) : [];
    } catch {
      return updateInMemoryTable(table, patch, query);
    }
  }
  async function sbDevDelete(sbUrl: string, sbKey: string, table: string, query: string): Promise<any[]> {
    const creds = sbResolve(table, sbUrl, sbKey);
    if (!creds.url || !creds.key) return [];
    try {
      const r = await fetch(`${creds.url}/rest/v1/${table}?${query}`, {
        method: 'DELETE',
        headers: { apikey: creds.key, Authorization: `Bearer ${creds.key}`, 'Content-Type': 'application/json' },
      });
      if (!r.ok) throw new Error(`DB delete ${r.status}`);
      const t = await r.text();
      return t ? JSON.parse(t) : [];
    } catch {
      return [];
    }
  }

  const devContractStore = (): ContractStore => ({
    select: (table, query) => sbDev(DB_CORE_URL, DB_CORE_KEY, `${table}?${query}`),
    upsert: (table, rows, onConflict) => sbDevUpsert(DB_CORE_URL, DB_CORE_KEY, table, rows, onConflict, true),
    remove: (table, query) => sbDevDelete(DB_CORE_URL, DB_CORE_KEY, table, query),
  });

  async function resolveSellersDev(sellerIds: string[], budget: number): Promise<Map<string, { country: string; username: string }>> {
    const queue = sellerIds.slice(0, Math.max(0, budget));
    const userMap = await fetchUserLiteThrottled(queue);
    const resolved = new Map<string, { country: string; username: string }>();
    for (const [id, u] of userMap.entries()) {
      resolved.set(id, { country: u.country, username: u.username });
    }
    return resolved;
  }

  // 2.4.2 Tracker Donations — reads from Database, background ingests new donations.
  const donationsCache = new Map<string, { ts: number; payload: any }>();
  const DONATIONS_TTL_MS = 4 * 60 * 1000;
  app.get('/api/tracker/donations', async (req, res) => {
    const countryId = String(req.query.countryId || '6813b6d546e731854c7ac829');
    const weekStart = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.weekStart || '')) ? String(req.query.weekStart) : mondayDev(new Date());
    const cacheKey = `${countryId}|${weekStart}`;
    const hit = donationsCache.get(cacheKey);
    if (hit && Date.now() - hit.ts < DONATIONS_TTL_MS) {
      return res.json(hit.payload);
    }
    const sbUrl = DB_CORE_URL;
    const sbKey = DB_CORE_KEY;
    try {
      const ws = new Date(`${weekStart}T00:00:00.000Z`).getTime();
      const we = ws + 7 * 86400000;
      const wDate = new Date(ws);
      const monthStart = Date.UTC(wDate.getUTCFullYear(), wDate.getUTCMonth(), 1);
      // Query database for this week + month range
      const monthStartIso = new Date(monthStart).toISOString();
      const weekEndIso = new Date(we).toISOString();
      let resDb = await sbDev(sbUrl, sbKey,
        `donation_tx?country_id=eq.${countryId}&created_at=gte.${monthStartIso}&created_at=lt.${weekEndIso}&select=tx_id,donor_id,money,created_at&order=created_at.desc&limit=10000`
      );
      if (resDb.length === 0) {
        await ingestDonations(countryId, sbUrl, sbKey, ws, 3).catch(e => console.error('[Donations Ingest] Error:', e));
        resDb = await sbDev(sbUrl, sbKey,
          `donation_tx?country_id=eq.${countryId}&created_at=gte.${monthStartIso}&created_at=lt.${weekEndIso}&select=tx_id,donor_id,money,created_at&order=created_at.desc&limit=10000`
        );
      }
      const events: { money: number; time: number; donorId: string; txId: string }[] = [];
      for (const r of resDb) {
        const t = new Date(r.created_at).getTime();
        if (!Number.isFinite(t)) continue;
        const money = Number(r.money) || 0;
        if (!(money > 0)) continue;
        events.push({ money, time: t, donorId: String(r.donor_id), txId: String(r.tx_id) });
      }
      // Aggregation
      const daily = Array.from({ length: 7 }, (_, i) => ({ date: new Date(ws + i * 86400000).toISOString().slice(0, 10), total: 0, count: 0 }));
      let weekTotal = 0, weekCount = 0, monthTotal = 0, monthCount = 0;
      const donorMap = new Map<string, { total: number; count: number; lastAt: number }>();
      for (const e of events) {
        const d = new Date(e.time);
        if (d.getUTCFullYear() === wDate.getUTCFullYear() && d.getUTCMonth() === wDate.getUTCMonth()) { monthTotal += e.money; monthCount++; }
        if (e.time < ws || e.time >= we) continue;
        weekTotal += e.money; weekCount++;
        const idx = Math.floor((e.time - ws) / 86400000);
        if (idx >= 0 && idx < 7) { daily[idx].total += e.money; daily[idx].count++; }
        if (e.donorId) {
          let en = donorMap.get(e.donorId);
          if (!en) { en = { total: 0, count: 0, lastAt: 0 }; donorMap.set(e.donorId, en); }
          en.total += e.money; en.count++; en.lastAt = Math.max(en.lastAt, e.time);
        }
      }
      const ranked = [...donorMap.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, 50);
      const payload = {
        success: true,
        data: {
          countryId, weekStart, fetchedAt: new Date().toISOString(), pagesUsed: 0,
          week: { total: weekTotal, count: weekCount, donors: donorMap.size, daily },
          month: { month: `${wDate.getUTCFullYear()}-${String(wDate.getUTCMonth() + 1).padStart(2, '0')}`, total: monthTotal, count: monthCount },
          topDonors: ranked.map(([userId, e]) => ({ userId, username: '', avatarUrl: '', total: e.total, count: e.count, lastAt: new Date(e.lastAt).toISOString() })),
          recent: events.filter((e) => e.time >= ws && e.time < we).sort((a, b) => b.time - a.time).slice(0, 30)
            .map((e) => ({ donorId: e.donorId, donorName: '', donorAvatar: '', money: e.money, at: new Date(e.time).toISOString() })),
        },
      };
      // Background ingest new donations (non-blocking)
      const forceRefresh = ('_' in (req.query as any));
      if (!forceRefresh) {
        ingestDonations(countryId, sbUrl, sbKey, ws).catch(e => console.error('[Donations Ingest] Error:', e));
      }
      donationsCache.set(cacheKey, { ts: Date.now(), payload });
      res.json(payload);
    } catch (err: any) {
      console.error('[Tracker Donations] Error:', err);
      res.status(502).json({ success: false, error: 'Gagal mengambil data donasi' });
    }
  });

  // Background ingest function
  async function ingestDonations(countryId: string, sbUrl: string, sbKey: string, weekStartMs: number, maxPages = 20) {
    // Check ingest state
    let istate: any = null;
    try {
      const srows: any[] = await sbDev(sbUrl, sbKey, `donation_ingest_state?country_id=eq.${countryId}&select=last_cursor,newest_seen_at,updated_at`);
      istate = srows[0] || null;
    } catch { istate = null; }
    const stateFresh = istate && istate.updated_at && (Date.now() - new Date(istate.updated_at).getTime() < 900000);
    const isPastWeek = (weekStartMs + 7 * 86400000) <= Date.now();
    // For current week, always ingest; for past weeks, skip if done & fresh
    if (stateFresh && isPastWeek) return;
    let cursor = istate?.last_cursor || null;
    let newestSeenMs = istate?.newest_seen_at ? new Date(istate.newest_seen_at).getTime() : 0;
    const stopNewest = !isPastWeek && newestSeenMs ? newestSeenMs - 60000 : 0;
    const newRows: any[] = [];
    for (let page = 0; page < maxPages; page++) {
      const input: Record<string, any> = { countryId, transactionType: 'donation', limit: 100 };
      if (cursor) input.cursor = cursor;
      let json: any = null;
      try { json = await callApi2OrCommunity('transaction.getPaginatedTransactions', input, null, 8000); } catch { json = null; }
      if (!json) break;
      const items = Array.isArray(json?.result?.data?.items) ? json.result.data.items : [];
      if (items.length === 0) break;
      let stopChunk = false;
      for (const tx of items) {
        const created = String(tx?.createdAt || '');
        const t = new Date(created).getTime();
        if (!Number.isFinite(t)) continue;
        if (t > newestSeenMs) newestSeenMs = t;
        if (!isPastWeek && stopNewest && t <= stopNewest) { stopChunk = true; break; }
        const money = Number(tx?.money) || 0;
        if (!(money > 0)) continue;
        const txId = String(tx?.buyerId || '') + '_' + t; // composite ID
        newRows.push({
          tx_id: txId,
          country_id: countryId,
          donor_id: String(tx?.buyerId || tx?.sellerId || ''),
          money,
          created_at: created
        });
      }
      if (stopChunk) break;
      cursor = json?.result?.data?.nextCursor || null;
      if (!cursor) break;
    }
    if (newRows.length > 0) {
      // Upsert into donation_tx
      await sbDevUpsert(sbUrl, sbKey, 'donation_tx', newRows, 'tx_id', true);
    }
    // Update ingest state
    const done = !cursor;
    await sbDevUpsert(sbUrl, sbKey, 'donation_ingest_state', [{
      country_id: countryId,
      last_cursor: cursor || '',
      newest_seen_at: newestSeenMs ? new Date(newestSeenMs).toISOString() : new Date().toISOString(),
      updated_at: new Date().toISOString()
    }], 'country_id', true);
  }

  // 2.4.3 Tracker Market Tax (dev mirror of functions/api/tracker/market-tax.ts)
  app.get('/api/tracker/market-tax', async (req, res) => {
    const countryId = String(req.query.countryId || '6813b6d546e731854c7ac829');
    const weekStart = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.weekStart || '')) ? String(req.query.weekStart) : mondayDev(new Date());
    let cursor: string | null = (req.query.cursor as string) || null;
    const pages = Math.max(1, Math.min(40, Number(req.query.pages) || 25));
    const forceRefresh = ('_' in (req.query as any));
    const sbUrl = DB_CORE_URL;
    const sbKey = DB_CORE_KEY;
    try {
      const nowIso = new Date().toISOString();
      const weekStartMs = new Date(`${weekStart}T00:00:00.000Z`).getTime();
      const weekEndMs = weekStartMs + 7 * 86400000;
      const isPastWeek = weekEndMs <= Date.now();
      let istate: any = null;
      try {
        const srows: any[] = await sbDev(sbUrl, sbKey, `ingest_state?country_id=eq.${countryId}&week_start=eq.${weekStart}&select=newest_seen_at,oldest_covered_at,done,updated_at`);
        istate = srows[0] || null;
      } catch { istate = null; }
      const stateFresh = istate && istate.updated_at && (Date.now() - new Date(istate.updated_at).getTime() < 900000);
      const skipIngest = !!(istate && istate.done) && (isPastWeek || stateFresh) && !forceRefresh;
      // Peta seller milik sendiri (seller_country). Tanpa spywarera.
      const mapRows: any[] = await sbDev(sbUrl, sbKey, `seller_country?country_id=eq.${countryId}&select=seller_id,username`).catch(() => []);
      const citizenNames = new Map<string, string>();
      for (const r of mapRows) citizenNames.set(String(r.seller_id), String(r.username || ''));
      const citizenStale = false;
      let rate = 1;
      try {
        const cj = await callCommunity('country.getCountryById', { countryId }, 6000);
        const t = Number(cj?.result?.data?.taxes?.market);
        if (Number.isFinite(t) && t > 0) rate = t;
      } catch { /* default */ }
      const raw: { tx: any; t: number; money: number; sid: string }[] = [];
      const seenSellers = new Set<string>();
      const matched: Record<string, any>[] = [];
      const unattributed: Record<string, any>[] = [];
      let done = !!(istate && istate.done);
      let scanned = 0;
      let newRowsTotal = 0;
      let oldestSeen: string | null = (istate && istate.oldest_covered_at) || null;
      let runMaxT = 0, runMinT = 0;
      let inserted: any[] = [];
      if (!skipIngest) {
      const backfill = !(istate && istate.done);
      const stopNewest = !backfill && istate && istate.newest_seen_at ? new Date(istate.newest_seen_at).getTime() - 60000 : 0;
      for (let page = 0; page < pages; page++) {
        const input: Record<string, any> = { transactionType: 'itemMarket', limit: 100 };
        if (cursor) input.cursor = cursor;
        let json: any = null;
        try {
          json = await callApi2OrCommunity('transaction.getPaginatedTransactions', input, null, 8000);
        } catch { json = null; }
        if (!json) {
          try {
            await new Promise((r) => setTimeout(r, 500));
            json = await callApi2OrCommunity('transaction.getPaginatedTransactions', input, null, 8000);
          } catch { json = null; }
          if (!json) break; // gagal fetch — jangan tandai done, poll berikutnya lanjutkan
        }
        const items = Array.isArray(json?.result?.data?.items) ? json.result.data.items : [];
        if (items.length === 0) {
          const next = json?.result?.data?.nextCursor || null;
          if (!next) { if (backfill) done = true; break; }
          cursor = next; // halaman kosong sesaat — lanjut, bukan selesai
          continue;
        }
        let stopChunk = false;
        for (const tx of items) {
          const created = String(tx?.createdAt || '');
          const t = new Date(created).getTime();
          if (!Number.isFinite(t)) continue;
          if (!oldestSeen || t < new Date(oldestSeen).getTime()) oldestSeen = created;
          if (!runMaxT || t > runMaxT) runMaxT = t;
          if (!runMinT || t < runMinT) runMinT = t;
          if (backfill && t < weekStartMs) { done = true; stopChunk = true; break; }
          if (!backfill && stopNewest && t <= stopNewest) { stopChunk = true; break; }
          scanned++;
          const sid = String(tx?.sellerId || '');
          if (!sid) continue;
          const money = Number(tx?.money) || 0;
          if (!(money > 0)) continue;
          seenSellers.add(sid);
          raw.push({ tx, t, money, sid });
        }
        if (stopChunk) break;
        cursor = json?.result?.data?.nextCursor || null;
        if (!cursor) { if (backfill) done = true; break; }
      }
      // Seller belum dikenal -> cek mapping, resolve sisanya (budget dev longgar).
      const unknownIds = [...seenSellers].filter((sid) => !citizenNames.has(sid));
      const knownForeign = new Set<string>();
      if (unknownIds.length > 0) {
        for (let i = 0; i < unknownIds.length; i += 100) {
          const erows: any[] = await sbDev(sbUrl, sbKey, `seller_country?seller_id=in.(${unknownIds.slice(i, i + 100).join(',')})&select=seller_id,country_id,username`).catch(() => []);
          for (const r of erows) {
            if (String(r.country_id) === countryId && !citizenNames.has(String(r.seller_id))) citizenNames.set(String(r.seller_id), String(r.username || ''));
            else if (String(r.country_id) !== countryId) knownForeign.add(String(r.seller_id));
          }
        }
        const trulyUnknown = unknownIds.filter((sid) => !citizenNames.has(sid) && !knownForeign.has(sid));
        if (trulyUnknown.length > 0) {
          const resolved = await resolveSellersDev(trulyUnknown, 40);
          const ups: Record<string, any>[] = [];
          for (const [sid, info] of resolved) {
            ups.push({ seller_id: sid, country_id: info.country, username: info.username, source: 'api', verified_at: nowIso, updated_at: nowIso });
            if (info.country === countryId) citizenNames.set(sid, info.username);
            else knownForeign.add(sid);
          }
          if (ups.length > 0) await sbDevUpsert(sbUrl, sbKey, 'seller_country', ups, 'seller_id', true).catch(() => null);
        }
      }
      const stillUnknown = new Set([...seenSellers].filter((sid) => !citizenNames.has(sid) && !knownForeign.has(sid)));
      const mkRow = (r: { tx: any; t: number; money: number; sid: string }, cc: string) => {
        const d = new Date(r.t);
        const ws = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7))).toISOString().slice(0, 10);
        return { tx_id: String(r.tx?._id || ''), country_id: cc, item_code: String(r.tx?.itemCode || ''), money: r.money, tax: r.money * (rate / 100), seller_id: r.sid, seller_name: cc === countryId ? citizenNames.get(r.sid) || '' : '', buyer_id: String(r.tx?.buyerId || ''), sold_at: new Date(r.t).toISOString(), week_start: ws, inserted_at: nowIso };
      };
      for (const r of raw) {
        if (citizenNames.has(r.sid)) matched.push(mkRow(r, countryId));
        else if (stillUnknown.has(r.sid)) unattributed.push(mkRow(r, '_pending'));
      }
      inserted = await sbDevUpsert(sbUrl, sbKey, 'market_tx', [...matched, ...unattributed], 'tx_id', false).catch(() => []) || [];
      const freshOwn = inserted.filter((r: any) => String(r.country_id) === countryId);
      newRowsTotal = freshOwn.length;
      // Rekonsiliasi unattributed lama yang seller-nya kini dikenal.
      const extra: any[] = [];
      try {
        const pend: any[] = await sbDev(sbUrl, sbKey, `market_tx?country_id=eq._pending&select=tx_id,seller_id,money&limit=200`).catch(() => []);
        const pendRows = Array.isArray(pend) ? pend : [];
        if (pendRows.length > 0) {
          const pSellers = [...new Set(pendRows.map((p: any) => String(p.seller_id)))];
          const pmap = new Map<string, string>();
          for (let i = 0; i < pSellers.length; i += 100) {
            const erows: any[] = await sbDev(sbUrl, sbKey, `seller_country?seller_id=in.(${pSellers.slice(i, i + 100).join(',')})&select=seller_id,country_id`).catch(() => []);
            for (const er of erows) pmap.set(String(er.seller_id), String(er.country_id));
          }
          const bySeller = new Map<string, string[]>();
          for (const p of pendRows) {
            const cc = pmap.get(String(p.seller_id));
            if (!cc) continue;
            const arr = bySeller.get(cc) || [];
            arr.push(String(p.tx_id));
            bySeller.set(cc, arr);
          }
          for (const [cc, ids] of bySeller) {
            for (let i = 0; i < ids.length; i += 100) {
              const chunk = ids.slice(i, i + 100);
              if (cc === countryId) {
                const moved: any[] = await sbDevUpdateReturn(sbUrl, sbKey, 'market_tx', { country_id: countryId }, `tx_id=in.(${chunk.join(',')})&select=week_start,money,tax,seller_id`).catch(() => []);
                for (const m of moved) extra.push({ ...m, seller_name: citizenNames.get(String(m.seller_id)) || '' });
              } else {
                await sbDevUpsert(sbUrl, sbKey, 'market_tx', chunk.map((id) => ({ tx_id: id, country_id: cc })), 'tx_id', true).catch(() => null);
              }
            }
          }
        }
      } catch { /* rekonsiliasi opsional */ }
      // Rotasi verifikasi ulang seller negara ini yang paling lama diverifikasi.
      try {
        const rot: any[] = await sbDev(sbUrl, sbKey, `seller_country?country_id=eq.${countryId}&select=seller_id&order=verified_at.asc&limit=15`).catch(() => []);
        const rotIds = (Array.isArray(rot) ? rot : []).map((r: any) => String(r.seller_id));
        if (rotIds.length > 0) {
          const resolved = await resolveSellersDev(rotIds, 15);
          const ups: Record<string, any>[] = [];
          for (const [sid, info] of resolved) {
            ups.push({ seller_id: sid, country_id: info.country, username: info.username, source: 'api', verified_at: nowIso, updated_at: nowIso });
            if (info.country === countryId && info.username) citizenNames.set(sid, info.username);
          }
          if (ups.length > 0) await sbDevUpsert(sbUrl, sbKey, 'seller_country', ups, 'seller_id', true).catch(() => null);
        }
      } catch { /* rotasi opsional */ }
      const fresh = [...freshOwn, ...extra];
      const byWeek = new Map<string, { volume: number; tax: number; sellers: Set<string>; count: number }>();
      for (const row of fresh) {
        const w = String(row.week_start);
        let b = byWeek.get(w);
        if (!b) { b = { volume: 0, tax: 0, sellers: new Set(), count: 0 }; byWeek.set(w, b); }
        b.volume += Number(row.money) || 0;
        b.tax += Number(row.tax) || 0;
        b.sellers.add(String(row.seller_id));
        b.count++;
      }
      for (const [w, b] of byWeek) {
        try {
          const existing: any[] = await sbDev(sbUrl, sbKey, `weekly_tax?country_id=eq.${countryId}&week_start=eq.${w}&select=total_tax,total_volume,tx_count`);
          const cur = existing[0] || { total_tax: 0, total_volume: 0, tx_count: 0 };
          const sellerRows: any[] = await sbDev(sbUrl, sbKey, `market_tx?country_id=eq.${countryId}&week_start=eq.${w}&select=seller_id&limit=5000`).catch(() => []);
          await sbDevUpsert(sbUrl, sbKey, 'weekly_tax', [{ country_id: countryId, week_start: w, total_tax: Number(cur.total_tax || 0) + b.tax, total_volume: Number(cur.total_volume || 0) + b.volume, tx_count: Number(cur.tx_count || 0) + b.count, seller_count: new Set(sellerRows.map((r: any) => String(r.seller_id))).size, rate, updated_at: nowIso }], 'country_id,week_start', true);
        } catch { /* lanjut */ }
      }
      try {
        const prevNewest = istate && istate.newest_seen_at ? new Date(istate.newest_seen_at).getTime() : 0;
        const nextNewest = Math.max(prevNewest, runMaxT);
        if (backfill) {
          const prevOldest = istate && istate.oldest_covered_at ? new Date(istate.oldest_covered_at).getTime() : 0;
          const nextOldest = runMinT && (!prevOldest || runMinT < prevOldest) ? runMinT : prevOldest;
          await sbDevUpsert(sbUrl, sbKey, 'ingest_state', [{ country_id: countryId, week_start: weekStart, newest_seen_at: nextNewest ? new Date(nextNewest).toISOString() : nowIso, oldest_covered_at: nextOldest ? new Date(nextOldest).toISOString() : oldestSeen, done, updated_at: nowIso }], 'country_id,week_start', true).catch(() => null);
        } else if (runMaxT > 0) {
          await sbDevUpsert(sbUrl, sbKey, 'ingest_state', [{ country_id: countryId, week_start: weekStart, newest_seen_at: new Date(nextNewest).toISOString(), updated_at: nowIso }], 'country_id,week_start', true).catch(() => null);
        } else {
          await sbDevUpsert(sbUrl, sbKey, 'ingest_state', [{ country_id: countryId, week_start: weekStart, updated_at: nowIso }], 'country_id,week_start', true).catch(() => null);
        }
      } catch { /* state opsional */ }
      } // end if (!skipIngest)
      const aggRows: any[] = await sbDev(sbUrl, sbKey, `weekly_tax?country_id=eq.${countryId}&week_start=eq.${weekStart}&select=total_tax,total_volume,tx_count,seller_count,updated_at`).catch(() => []);
      const agg = aggRows[0] || { total_tax: 0, total_volume: 0, tx_count: 0, seller_count: 0, updated_at: null };
      const weekRows: any[] = await sbDev(sbUrl, sbKey, `market_tx?country_id=eq.${countryId}&week_start=eq.${weekStart}&select=tx_id,item_code,money,tax,seller_id,seller_name,sold_at&order=sold_at.desc&limit=5000`).catch(() => []);
      const sellerMap = new Map<string, { name: string; tx: number; volume: number; tax: number }>();
      for (const r of weekRows) {
        const sid = String(r.seller_id);
        let e = sellerMap.get(sid);
        if (!e) { e = { name: String(r.seller_name || sid.slice(0, 8)), tx: 0, volume: 0, tax: 0 }; sellerMap.set(sid, e); }
        e.tx++; e.volume += Number(r.money) || 0; e.tax += Number(r.tax) || 0;
      }
      const weeks: any[] = await sbDev(sbUrl, sbKey, `weekly_tax?country_id=eq.${countryId}&select=week_start,total_tax,tx_count&order=week_start.desc&limit=26`).catch(() => []);
      const topIds: string[] = [...sellerMap.entries()].sort((a, b) => b[1].tax - a[1].tax).slice(0, 30).map(([sid]) => sid);
      const recentIds: string[] = weekRows.slice(0, 30).map((r: any) => String(r.seller_id));
      const avatarIds = [...new Set<string>([...topIds, ...recentIds])].slice(0, 30);
      const avatarMap = await fetchUserLiteThrottled(avatarIds);
      res.json({
        success: true,
        data: {
          countryId, weekStart, weekEnd: new Date(weekStartMs + 7 * 86400000).toISOString().slice(0, 10),
          rate, citizenCount: citizenNames.size, citizenStale,
          aggregate: { totalTax: Number(agg.total_tax) || 0, totalVolume: Number(agg.total_volume) || 0, txCount: Number(agg.tx_count) || 0, sellerCount: Number(agg.seller_count) || 0, updatedAt: agg.updated_at || null },
          topSellers: [...sellerMap.entries()].map(([sellerId, e]) => ({ sellerId, ...e, avatarUrl: avatarMap.get(sellerId)?.avatarUrl || '' })).sort((a, b) => b.tax - a.tax).slice(0, 15),
          recent: weekRows.slice(0, 30).map((r: any) => ({ txId: r.tx_id, itemCode: r.item_code, money: Number(r.money) || 0, tax: Number(r.tax) || 0, sellerId: r.seller_id, sellerName: r.seller_name, sellerAvatar: avatarMap.get(String(r.seller_id))?.avatarUrl || '', soldAt: r.sold_at })),
          ingest: { done, nextCursor: done ? null : cursor, scanned, newRows: newRowsTotal, oldestSeen, skipped: skipIngest },
          weeks: weeks.map((w: any) => ({ weekStart: w.week_start, totalTax: Number(w.total_tax) || 0, txCount: Number(w.tx_count) || 0 })),
          fetchedAt: nowIso,
        },
      });
    } catch (err: any) {
      console.error('[Tracker MarketTax] Error:', err);
      res.status(502).json({ success: false, error: 'Gagal mengambil data pajak market' });
    }
  });

  // 2.4.4 Bursa Ingest + Candles (dev mirror of tracker/bursa-ingest.ts & candles.ts)
  app.get('/api/tracker/bursa-ingest', async (req, res) => {
    const sbUrl = DB_CORE_URL;
    const sbKey = DB_CORE_KEY;
    // DB fallback: uses inMemoryStore when SUPABASE_URL / SUPABASE_SERVICE_KEY not set
    const itemCode = String(req.query.itemCode || '').trim();
    const pages = Math.max(1, Math.min(30, Number(req.query.pages) || 10));
    try {
      if (!itemCode) {
        let items = BURSA_ITEMS_FALLBACK;
        try {
          const pj = await callCommunity('itemTrading.getPrices', {}, 6000);
          const keys = Object.keys(pj?.result?.data ?? {}).filter(isValidItemCode);
          if (keys.length > 0) items = keys.sort();
        } catch { /* fallback */ }
        return res.json({ success: true, data: { items } });
      }
      if (!isValidItemCode(itemCode)) return res.status(400).json({ success: false, error: 'itemCode tidak valid' });
      const nowIso = new Date().toISOString();
      let frontier: any = null;
      try {
        const rows: any[] = await sbDev(sbUrl, sbKey, `bursa_frontier?item_code=eq.${itemCode}&select=newest_seen_at,updated_at`);
        frontier = rows[0] || null;
      } catch { frontier = null; }
      const stopAt = frontier?.newest_seen_at ? new Date(frontier.newest_seen_at).getTime() : 0;
      // Cursor eksplisit = lanjutan backfill mundur: abaikan frontier.
      // Tanpa cursor = mode delta: berhenti saat menyentuh zona tersimpan.
      // stopBefore (ISO) = lantai waktu fold untuk backfill (dev-only):
      // cegah cursor-mode mengumpulkan tx di bawah jendela backfill yang dihapus.
      const txs: CandleTx[] = [];
      const resumeCursor: string | null = (req.query.cursor as string) || null;
      const stopBeforeMs = Number(new Date(String(req.query.stopBefore || '')).getTime());
      let cursor: string | null = resumeCursor;
      let done = false, scanned = 0;
      let oldestSeen: string | null = null;
      for (let page = 0; page < pages; page++) {
        const input: Record<string, any> = { itemCode, transactionType: 'trading', limit: 100 };
        if (cursor) input.cursor = cursor;
        let json: any = null;
        try { json = await callApi2OrCommunity('transaction.getPaginatedTransactions', input, null, 8000); } catch { json = null; }
        if (!json) break;
        const items = Array.isArray(json?.result?.data?.items) ? json.result.data.items : [];
        if (items.length === 0) {
          if (!json?.result?.data?.nextCursor) done = true;
          else cursor = json.result.data.nextCursor;
          if (done) break;
          continue;
        }
        let stopChunk = false;
        for (const tx of items) {
          const t = new Date(tx?.createdAt || 0).getTime();
          if (!Number.isFinite(t)) continue;
          oldestSeen = oldestSeen && new Date(oldestSeen).getTime() < t ? oldestSeen : new Date(t).toISOString();
          if (!resumeCursor && stopAt && t <= stopAt) { stopChunk = true; break; }
          if (Number.isFinite(stopBeforeMs) && t < stopBeforeMs) { stopChunk = true; break; }
          scanned++;
          const money = Number(tx?.money) || 0;
          const qty = Number(tx?.quantity) || 0;
          if (!(money > 0) || !(qty > 0)) continue;
          txs.push({ t, price: money / qty, money });
        }
        if (stopChunk) break;
        cursor = json?.result?.data?.nextCursor || null;
        if (!cursor) { done = true; break; }
      }
      const tfs: CandleTF[] = ['1h', '12h'];
      let bucketsTouched = 0;
      let writeError: string | null = null;
      if (txs.length > 0) {
        const minT = Math.min(...txs.map((x) => x.t));
        const rangeStart = new Date(Math.min(minT, Date.now() - 32 * 86400000)).toISOString();
        const byKey = new Map<string, CandleRow>();
        for (const tf of tfs) {
          const rows: any[] = await sbDev(sbUrl, sbKey, `bursa_candles?item_code=eq.${itemCode}&tf=eq.${tf}&bucket_start=gte.${encodeURIComponent(rangeStart)}&select=item_code,tf,bucket_start,open,high,low,close,volume,tx_count,open_time,close_time&order=bucket_start.asc&limit=2000`).catch(() => []);
          const byKey = new Map<string, CandleRow>();
        // Normalisasi key seperti CF bursa-ingest (lihat komentar di sana):
        // cegah duplikat instant "ON CONFLICT ... cannot affect row a second time".
        for (const r of rows) byKey.set(`${r.tf}|${new Date(r.bucket_start).toISOString()}`, r as CandleRow);
        }
        for (const tx of txs) {
          for (const tf of tfs) {
            const bStart = new Date(bucketStartMs(tx.t, tf)).toISOString();
            const key = `${tf}|${bStart}`;
            byKey.set(key, mergeTxIntoRow(itemCode, tf, bStart, byKey.get(key) || null, tx, nowIso));
          }
        }
        const touched = [...byKey.values()].filter((r) => new Date(r.bucket_start).getTime() >= bucketStartMs(minT, r.tf as CandleTF));
        if (touched.length > 0) {
          try {
            await sbDevUpsert(sbUrl, sbKey, 'bursa_candles', touched, 'item_code,tf,bucket_start', true);
            bucketsTouched = touched.length;
          } catch (e: any) {
            bucketsTouched = 0;
            writeError = e?.message || String(e);
            console.error('[Bursa Ingest] candle upsert gagal:', writeError);
          }
        }
        const newest = Math.max(...txs.map((x) => x.t));
        await sbDevUpsert(sbUrl, sbKey, 'bursa_frontier', [{ item_code: itemCode, newest_seen_at: new Date(newest).toISOString(), updated_at: nowIso }], 'item_code', true).catch(() => null);
      } else if (done) {
        await sbDevUpsert(sbUrl, sbKey, 'bursa_frontier', [{ item_code: itemCode, newest_seen_at: nowIso, updated_at: nowIso }], 'item_code', true).catch(() => null);
      }
      res.json({ success: true, data: { itemCode, done, nextCursor: done ? null : cursor, scanned, newTx: txs.length, bucketsTouched, oldestSeen, fetchedAt: nowIso, ...(writeError ? { writeError } : {}) } });
    } catch (err: any) {
      console.error('[Bursa Ingest] Error:', err);
      res.status(502).json({ success: false, error: 'Gagal ingest bursa' });
    }
  });

  app.get('/api/tracker/candles', async (req, res) => {
    const sbUrl = DB_CORE_URL;
    const sbKey = DB_CORE_KEY;
    // DB fallback: uses inMemoryStore when SUPABASE_URL / SUPABASE_SERVICE_KEY not set
    const itemCode = String(req.query.itemCode || '').trim();
    const range = String(req.query.tf || 'week').toLowerCase() === 'month' ? 'month' : 'week';
    const { tf, days } = tfSpec(range);
    if (!isValidItemCode(itemCode)) return res.status(400).json({ success: false, error: 'itemCode tidak valid' });
    try {
      const since = new Date(Date.now() - days * 86400000).toISOString();
      const rows: any[] = await sbDev(sbUrl, sbKey, `bursa_candles?item_code=eq.${itemCode}&tf=eq.${tf}&bucket_start=gte.${encodeURIComponent(since)}&select=bucket_start,open,high,low,close,volume,tx_count&order=bucket_start.asc&limit=1000`).catch(() => []);
      const candles = rows
        .map((r: any) => ({ time: Math.floor(new Date(r.bucket_start).getTime() / 1000), open: Number(r.open) || 0, high: Number(r.high) || 0, low: Number(r.low) || 0, close: Number(r.close) || 0, volume: Number(r.volume) || 0 }))
        .filter((c) => c.time > 0 && c.close > 0);
      res.json({ success: candles.length > 0, data: { itemCode, tf: range, count: candles.length, candles } });
    } catch (err: any) {
      console.error('[Tracker Candles] Error:', err);
      res.status(502).json({ success: false, error: 'Gagal mengambil candle' });
    }
  });

  // 2.4.4b Market Overview (dev mirror of tracker/market-overview.ts)
  // 1 request untuk list Market: harga + change + volume + spark semua item.
  app.get('/api/tracker/market-overview', async (req, res) => {
    const sbUrl = DB_CORE_URL;
    const sbKey = DB_CORE_KEY;
    // DB fallback: uses inMemoryStore when SUPABASE_URL / SUPABASE_SERVICE_KEY not set
    try {
      // [prices] via batch 1-call, lalu topOrders PARALEL per item
      // (batch serial 31-call terbukti lambat >30 dtk di production).
      const batchKey = getOwnerToken(null);
      let priceJson = (await batchApi2([{ procedure: 'itemTrading.getPrices', input: {} }], batchKey, 10000))[0];
      if (!priceJson) {
        try {
          priceJson = await callCommunity('itemTrading.getPrices', {}, 8000);
        } catch {
          priceJson = null;
        }
      }
      let priceMap: Record<string, any> = priceJson?.result?.data ?? {};
      const historyOverview = await readMarketHistoryOverview();
      let codes = Array.from(new Set([
        ...Object.keys(priceMap).filter(isValidItemCode),
        ...Array.from(historyOverview.keys()).filter(isValidItemCode),
      ])).sort();
      if (codes.length === 0) {
        priceMap = await readMarketPricesFallback();
        codes = Object.keys(priceMap).filter(isValidItemCode).sort();
      }
      const tops: any[] = await pool(codes, 6, (code) =>
        callApi2OrCommunity('tradingOrder.getTopOrders', { itemCode: code, limit: 50 }, batchKey, 8000).catch(() => null),
      );
      const failedTops = tops.filter((t) => !t).length;
      if (failedTops > 0) console.error(`[Market Overview] topOrders gagal ${failedTops}/${codes.length}`);
      const toNum = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
      const rolling = (sorted: { t: number; close: number }[], win: number): number | null => {
        if (sorted.length < 2) return null;
        const last = sorted[sorted.length - 1];
        if (!(last.close > 0)) return null;
        const cutoff = last.t - win;
        let idx = sorted.findIndex((c) => c.t >= cutoff);
        if (idx === -1) idx = 0;
        if (sorted[idx] && sorted[idx].t === last.t && idx > 0) idx -= 1;
        const base = sorted[idx] ?? sorted[0];
        if (!(base.close > 0) || base.t === last.t) return null;
        return ((last.close - base.close) / base.close) * 100;
      };
      const since = new Date(Date.now() - 7 * 86400000).toISOString();
      const aggLevels = (orders: any[]) => {
        const map = new Map<number, number>();
        for (const o of orders || []) {
          const p = toNum(o?.price);
          const q = toNum(o?.quantity);
          if (!(p > 0) || !Number.isFinite(q)) continue;
          map.set(p, (map.get(p) || 0) + q);
        }
        return [...map.entries()].map(([price, quantity]) => ({ price, quantity })).sort((a, b) => a.price - b.price);
      };
      // Pool concurrency + 1 query candles semua item (hemat subrequest/koneksi).
      async function pool<T, R>(arr: T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
        const out = new Array<R>(arr.length);
        let i = 0;
        const workers = Array.from({ length: Math.max(1, Math.min(size, arr.length)) }, async () => {
          while (i < arr.length) {
            const k = i++;
            try {
              out[k] = await fn(arr[k]);
            } catch {
              out[k] = undefined as unknown as R;
            }
          }
        });
        await Promise.all(workers);
        return out;
      }
      let allRows: any[] = [];
      try {
        allRows = await sbDev(sbUrl, sbKey, `bursa_candles?item_code=in.(${codes.join(',')})&tf=eq.1h&bucket_start=gte.${encodeURIComponent(since)}&select=item_code,bucket_start,close,volume&order=bucket_start.asc&limit=6000`).catch(() => []);
      } catch (e: any) {
        console.error('[Market Overview] candles gagal:', e?.message || e);
        allRows = [];
      }
      const candlesByItem = new Map<string, any[]>();
      for (const r of Array.isArray(allRows) ? allRows : []) {
        const k = String((r as any)?.item_code || '');
        if (!k) continue;
        const arr = candlesByItem.get(k);
        if (arr) arr.push(r);
        else candlesByItem.set(k, [r]);
      }
      const summarizeOrders = (orders: any[]) => {
        let qty = 0;
        let value = 0;
        for (const order of Array.isArray(orders) ? orders : []) {
          const price = toNum(order?.price);
          const quantity = toNum(order?.quantity);
          if (!(price > 0) || !(quantity > 0)) continue;
          qty += quantity;
          value += price * quantity;
        }
        return { count: Array.isArray(orders) ? orders.length : 0, qty, value };
      };
      const items = codes.map((code, idx) => {
        const raw = priceMap[code] ?? priceMap[code.toLowerCase()];
        const livePrice = typeof raw === 'number' ? raw : toNum((raw as any)?.price ?? (raw as any)?.avg ?? (raw as any)?.value);
        const history = historyOverview.get(code) || historyOverview.get(code.toLowerCase()) || null;
        const price = livePrice > 0 ? livePrice : history?.price ?? 0;
        const topJson = tops[idx] || null;
        const empty = (extra = {}) => ({
          itemCode: code, price, change24h: null, change7d: null, volume24h: 0,
          spark: [] as number[], topBuy: null as null | { price: number; qty: number },
          topSell: null as null | { price: number; qty: number },
          bookBuy: [] as { price: number; quantity: number }[],
          bookSell: [] as { price: number; quantity: number }[],
          buyOrderCount: 0, buyQty: 0, buyValue: 0,
          sellOrderCount: 0, sellQty: 0, sellValue: 0,
          ...extra,
        });
        const rows: any[] = candlesByItem.get(code) || candlesByItem.get(code.toLowerCase()) || [];
        const topData = topJson?.result?.data;
        const rawBuy = Array.isArray(topData?.buyOrders) ? topData.buyOrders : [];
        const rawSell = Array.isArray(topData?.sellOrders) ? topData.sellOrders : [];
        const bookBuy = aggLevels(rawBuy);
        const bookSell = aggLevels(rawSell);
        const buySummary = summarizeOrders(rawBuy);
        const sellSummary = summarizeOrders(rawSell);
        const best = (levels: { price: number; quantity: number }[], desc: boolean) => {
          if (levels.length === 0) return null;
          const s = [...levels].sort((a, b) => (desc ? b.price - a.price : a.price - b.price));
          return { price: s[0].price, qty: s[0].quantity };
        };
        const sorted = (Array.isArray(rows) ? rows : [])
          .map((r: any) => ({ t: Math.floor(new Date(r.bucket_start).getTime() / 1000), close: toNum(r.close), volume: toNum(r.volume) }))
          .filter((c: any) => c.t > 0 && c.close > 0);
        const orderExtra = {
          topBuy: best(bookBuy, true),
          topSell: best(bookSell, false),
          bookBuy,
          bookSell,
          buyOrderCount: buySummary.count,
          buyQty: buySummary.qty,
          buyValue: buySummary.value,
          sellOrderCount: sellSummary.count,
          sellQty: sellSummary.qty,
          sellValue: sellSummary.value,
        };
        if (sorted.length === 0) {
          return empty({
            ...orderExtra,
            price,
            change24h: history?.change24h ?? null,
            change7d: history?.change7d ?? null,
            volume24h: history?.volume24h ?? 0,
            spark: history?.spark ?? [],
          });
        }
        const lastT = sorted[sorted.length - 1].t;
        let volume24h = 0;
        for (const c of sorted) if (c.t >= lastT - 24 * 3600) volume24h += c.volume;
        return {
          itemCode: code,
          price,
          change24h: history?.change24h ?? rolling(sorted, 24 * 3600),
          change7d: history?.change7d ?? rolling(sorted, 7 * 24 * 3600),
          volume24h: history?.volume24h ?? volume24h,
          spark: history?.spark?.length ? history.spark : sorted.slice(-24).map((c: any) => c.close),
          ...orderExtra,
        };
      });
      res.set('Cache-Control', 'public, max-age=60');
      res.json({ success: true, data: { count: items.length, items, fetchedAt: new Date().toISOString() } });
    } catch (err: any) {
      console.error('[Market Overview] Error:', err);
      res.status(502).json({ success: false, error: 'Gagal mengambil overview pasar' });
    }
  });

  // 2.4.4c Item Detail (dev mirror of tracker/item-detail.ts)
  // 1 request untuk seluruh isi PriceChartModal: candles + topOrders +
  // orderbook + trades + price + volume24h.
  app.get('/api/tracker/item-detail', async (req, res) => {
    const sbUrl = DB_CORE_URL;
    const sbKey = DB_CORE_KEY;
    // DB fallback: uses inMemoryStore when SUPABASE_URL / SUPABASE_SERVICE_KEY not set
    const itemCode = String(req.query.itemCode || '').trim();
    if (!isValidItemCode(itemCode)) return res.status(400).json({ success: false, error: 'itemCode tidak valid' });
    const tfMonth = String(req.query.tf || 'week').toLowerCase() === 'month';
    const candleTf = '1h';
    const candleDays = tfMonth ? 30 : 7;
    try {
      const toNum = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
      // 1 batch request utk 3 prosedur (ala game client), fallback per-call.
      const batchKey = getOwnerToken(null);
      const [batchRes, candleRows] = await Promise.all([
        batchApi2(
          [
            { procedure: 'itemTrading.getPrices', input: {} },
            { procedure: 'tradingOrder.getTopOrders', input: { itemCode, limit: 100 } },
            { procedure: 'transaction.getPaginatedTransactions', input: { itemCode, limit: 20, transactionType: 'trading' } },
          ],
          batchKey,
          15000,
        ),
        sbDev(sbUrl, sbKey, `bursa_candles?item_code=eq.${itemCode}&tf=eq.${candleTf}&bucket_start=gte.${encodeURIComponent(new Date(Date.now() - candleDays * 86400000).toISOString())}&select=bucket_start,open,high,low,close,volume,tx_count&order=bucket_start.asc&limit=1000`).catch(() => []),
      ]);
      let [priceJson, topJson, txJson] = batchRes as any[];
      if (!priceJson) priceJson = await callCommunity('itemTrading.getPrices', {}, 6000);
      if (!topJson) topJson = await callCommunity('tradingOrder.getTopOrders', { itemCode, limit: 100 }, 6000);
      if (!txJson) {
        txJson = await callApi2OrCommunity('transaction.getPaginatedTransactions', { itemCode, limit: 20, transactionType: 'trading' }, null, 6000);
      }
      const priceMap: Record<string, any> = priceJson?.result?.data ?? {};
      const raw = priceMap[itemCode] ?? priceMap[itemCode.toLowerCase()];
      const price = typeof raw === 'number' ? raw : toNum((raw as any)?.price ?? (raw as any)?.avg);
      const topData = topJson?.result?.data;
      const buyOrders = Array.isArray(topData?.buyOrders) ? topData.buyOrders : [];
      const sellOrders = Array.isArray(topData?.sellOrders) ? topData.sellOrders : [];
      const txItems = Array.isArray(txJson?.result?.data?.items) ? txJson.result.data.items : [];
      const userIds = [...new Set<string>([
        ...buyOrders.slice(0, 15).map((o: any) => String(o?.user || '')).filter(Boolean),
        ...sellOrders.slice(0, 15).map((o: any) => String(o?.user || '')).filter(Boolean),
        ...txItems.flatMap((t: any) => [String(t?.buyerId || ''), String(t?.sellerId || '')]).filter(Boolean),
      ])];
      // Batch api2 dulu (1 request/50 user), sisa via throttle getUserLite.
      try {
        const { batchGetUsers } = await import('./functions/api/_shared/batchUsers');
        const bm = await batchGetUsers(userIds);
        for (const [id, info] of bm) {
          userLiteCache.set(id, { username: info.username, avatarUrl: info.avatarUrl, country: info.country || '', fetchedAt: Date.now() });
        }
      } catch { /* fallback throttle bawah */ }
      const userMap = await fetchUserLiteThrottled(userIds);
      const withUser = (o: any) => {
        const u = userMap.get(String(o?.user || ''));
        return { ...o, username: u?.username || String(o?.user || '').slice(0, 8) || 'Unknown', avatarUrl: u?.avatarUrl || '', traderCountry: u?.country || '' };
      };
      const enrichedBuy = buyOrders.map(withUser);
      const enrichedSell = sellOrders.map(withUser);
      const trades = txItems.map((tx: any) => {
        const buyerId = String(tx?.buyerId || '');
        const sellerId = String(tx?.sellerId || '');
        const money = toNum(tx?.money);
        const quantity = toNum(tx?.quantity);
        return {
          _id: tx?._id || tx?.id, id: tx?._id || tx?.id, itemCode: tx?.itemCode || itemCode,
          quantity, money, price: quantity > 0 ? money / quantity : 0,
          createdAt: tx?.createdAt, transactionType: tx?.transactionType || 'trading', type: 'buy',
          buyerId, sellerId,
          username: userMap.get(buyerId)?.username || 'Unknown', avatarUrl: userMap.get(buyerId)?.avatarUrl || '',
          usernameSeller: userMap.get(sellerId)?.username || '', avatarUrlSeller: userMap.get(sellerId)?.avatarUrl || '',
        };
      });
      const candles = (Array.isArray(candleRows) ? candleRows : [])
        .map((r: any) => ({
          time: Math.floor(new Date(r.bucket_start).getTime() / 1000),
          open: toNum(r.open), high: toNum(r.high), low: toNum(r.low), close: toNum(r.close), volume: toNum(r.volume),
        }))
        .filter((c: any) => c.time > 0 && c.close > 0);
      let volume24h = 0;
      if (candles.length > 0) {
        const lastT = candles[candles.length - 1].time;
        for (const c of candles) if (c.time >= lastT - 24 * 3600) volume24h += c.volume;
      }
      const aggLevels = (orders: any[]) => {
        const map = new Map<number, number>();
        for (const o of orders || []) {
          const p = toNum(o?.price);
          const q = toNum(o?.quantity);
          if (!(p > 0) || !Number.isFinite(q)) continue;
          map.set(p, (map.get(p) || 0) + q);
        }
        return [...map.entries()].map(([p, q]) => ({ price: p, quantity: q })).sort((a, b) => a.price - b.price);
      };
      res.set('Cache-Control', 'public, max-age=15');
      res.json({
        success: true,
        data: {
          itemCode, price, volume24h, candles,
          topOrders: { buyOrders: enrichedBuy, sellOrders: enrichedSell },
          orderbook: { buy: aggLevels(enrichedBuy), sell: aggLevels(enrichedSell) },
          trades, fetchedAt: new Date().toISOString(),
        },
      });
    } catch (err: any) {
      console.error('[Item Detail] Error:', err);
      res.status(502).json({ success: false, error: 'Gagal mengambil detail item' });
    }
  });

  app.get('/api/tracker/user-search', async (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 40);
    const limit = Math.max(1, Math.min(Number(req.query.limit) || 8, 25));
    if (q.length < 2) return res.json({ success: true, data: [] });
    const safe = q.replace(/[(),*"\\%]/g, ' ').trim();
    if (!safe) return res.json({ success: true, data: [] });
    const enc = encodeURIComponent(safe);
    try {
      const rows = await sbDev(
        DB_BIGDATA_URL,
        DB_BIGDATA_KEY,
        `user_profiles?select=user_id,username,avatar_url,country_id,level,prestige_level&or=(username.ilike.*${enc}*,user_id.ilike.${enc}*)&order=username.asc&limit=${limit}`,
      );
      const data = (Array.isArray(rows) ? rows : []).map((row: any) => ({
        userId: String(row.user_id || ''),
        username: String(row.username || ''),
        avatarUrl: String(row.avatar_url || ''),
        countryId: String(row.country_id || ''),
        level: Number(row.level) || 0,
        prestigeLevel: Number(row.prestige_level) || 0,
      }));
      res.set('Cache-Control', 'public, max-age=60');
      res.json({ success: true, data });
    } catch (err: any) {
      console.error('[User Search] Error:', err);
      res.status(502).json({ success: false, error: err?.message || 'Gagal mencari user' });
    }
  });

  app.get('/api/tracker/item-turnover', async (req, res) => {
    const itemCode = String(req.query.itemCode || '').trim();
    if (!isValidItemCode(itemCode)) return res.status(400).json({ success: false, error: 'itemCode tidak valid' });
    const hours = Number(req.query.hours || 24);
    const maxPages = Number(req.query.pages || 30);
    const backfillUsers = String(req.query.backfillUsers || '') === '1';
    const readOnly = String(req.query.mode || '') === 'read' || String(req.query.readOnly || '') === '1';
    try {
      const data = await fetchItemTurnover({
        itemCode,
        hours,
        maxPages,
        backfillUsers,
        readOnly,
        key: getOwnerToken(null),
        creds: sbResolve('item_turnover', DB_BIGDATA_URL, DB_BIGDATA_KEY),
        countryCreds: sbResolve('countries', DB_CORE_URL, DB_CORE_KEY),
      });
      res.set('Cache-Control', 'public, max-age=30');
      res.json({ success: true, data });
    } catch (err: any) {
      console.error('[Item Turnover] Error:', err);
      res.status(502).json({ success: false, error: err?.message || 'Gagal mengambil turnover item' });
    }
  });

  // 2.4.4c Market Activity global (dev mirror of tracker/market-activity.ts)
  // Top buyer/seller lintas item dari agregat item_turnover_users (BIGDATA).
  app.get('/api/tracker/market-activity', async (req, res) => {
    const range = String(req.query.range || '') === '7d' ? '7d' : '24h';
    const hours = range === '7d' ? 168 : 24;
    const sbUrl = DB_BIGDATA_URL;
    const sbKey = DB_BIGDATA_KEY;
    try {
      const fromIso = new Date(Date.now() - hours * 3600 * 1000).toISOString();
      const rows: any[] = await sbDev(
        sbUrl,
        sbKey,
        `item_turnover_users?bucket_start=gte.${encodeURIComponent(fromIso)}&select=user_id,buy_money,buy_quantity,buy_tx_count,sell_money,sell_quantity,sell_tx_count`,
      ).catch(() => []);

      const buyersMap = new Map<string, { userId: string; money: number; qty: number; tx: number }>();
      const sellersMap = new Map<string, { userId: string; money: number; qty: number; tx: number }>();
      let totalMoney = 0;
      let totalQty = 0;
      let totalTx = 0;

      for (const r of rows) {
        const userId = String(r.user_id || '');
        if (!userId) continue;
        const bM = Number(r.buy_money) || 0;
        const bQ = Number(r.buy_quantity) || 0;
        const bT = Number(r.buy_tx_count) || 0;
        const sM = Number(r.sell_money) || 0;
        const sQ = Number(r.sell_quantity) || 0;
        const sT = Number(r.sell_tx_count) || 0;

        totalMoney += bM;
        totalQty += bQ;
        totalTx += bT;

        if (bM > 0 || bQ > 0) {
          const b = buyersMap.get(userId) || { userId, money: 0, qty: 0, tx: 0 };
          b.money += bM; b.qty += bQ; b.tx += bT;
          buyersMap.set(userId, b);
        }
        if (sM > 0 || sQ > 0) {
          const s = sellersMap.get(userId) || { userId, money: 0, qty: 0, tx: 0 };
          s.money += sM; s.qty += sQ; s.tx += sT;
          sellersMap.set(userId, s);
        }
      }

      const topBuyersRaw = [...buyersMap.values()].sort((a, b) => b.money - a.money).slice(0, 10);
      const topSellersRaw = [...sellersMap.values()].sort((a, b) => b.money - a.money).slice(0, 10);
      const userIds = [...new Set([...topBuyersRaw.map((u) => u.userId), ...topSellersRaw.map((u) => u.userId)])];

      let usersInfo = new Map<string, any>();
      if (userIds.length > 0) {
        const { batchGetUsers } = await import('./functions/api/_shared/batchUsers');
        usersInfo = await batchGetUsers(userIds).catch(() => new Map());
      }

      const formatUser = (u: { userId: string; money: number; qty: number; tx: number }) => {
        const info = usersInfo.get(u.userId);
        return {
          userId: u.userId,
          username: info?.username || u.userId.slice(0, 8),
          avatarUrl: info?.avatarUrl || '',
          money: u.money,
          quantity: u.qty,
          txCount: u.tx,
          avgPrice: u.qty > 0 ? u.money / u.qty : 0,
        };
      };

      res.set('Cache-Control', 'public, max-age=60');
      res.json({
        success: true,
        data: {
          range,
          totals: {
            money: totalMoney,
            quantity: totalQty,
            txCount: totalTx,
            uniqueBuyers: buyersMap.size,
            uniqueSellers: sellersMap.size,
          },
          topBuyers: topBuyersRaw.map(formatUser),
          topSellers: topSellersRaw.map(formatUser),
        },
      });
    } catch (err: any) {
      console.error('[Market Activity] Error:', err);
      res.status(502).json({ success: false, error: err?.message || 'Gagal memuat aktivitas pasar' });
    }
  });

  // 2.4.4d Top Damage leaderboard (delegate ke handler functions)
  // Cache proses 60s per (group,date,limit) + forward Cache-Control dari handler,
  // supaya refresh panel tidak memanggil DB/api2 tiap klik.
  const topDamageCache = new Map<string, { at: number; body: string; status: number; headers: Record<string, string> }>();
  const TOP_DAMAGE_CACHE_MS = 60_000;
  app.get('/api/tracker/top-damage', async (req, res) => {
    const key = `${String(req.query.group || 'player')}|${String(req.query.date || '')}|${String(req.query.limit || 10)}`;
    const cached = topDamageCache.get(key);
    if (cached && Date.now() - cached.at < TOP_DAMAGE_CACHE_MS) {
      for (const [k, v] of Object.entries(cached.headers)) res.set(k, v);
      res.status(cached.status).send(cached.body);
      return;
    }
    try {
      const mod = await import('./functions/api/tracker/top-damage.js');
      const request = new Request(`http://127.0.0.1:3000${req.originalUrl}`, { headers: req.headers as any });
      const resp: any = await (mod as any).onRequestGet({ request, env: process.env, params: {} });
      const body = await resp.text();
      const outHeaders: Record<string, string> = {};
      resp.headers?.forEach?.((v: string, k: string) => {
        if (k.toLowerCase() !== 'content-encoding' && k.toLowerCase() !== 'content-length') outHeaders[k] = v;
      });
      res.status(resp.status);
      if (outHeaders['Content-Type']) res.set('Content-Type', outHeaders['Content-Type']);
      if (outHeaders['Cache-Control']) res.set('Cache-Control', outHeaders['Cache-Control']);
      if (outHeaders['Access-Control-Allow-Origin']) res.set('Access-Control-Allow-Origin', outHeaders['Access-Control-Allow-Origin']);
      topDamageCache.set(key, { at: Date.now(), body, status: resp.status, headers: outHeaders });
      res.send(body);
    } catch (err: any) {
      console.error('[Top Damage] Error:', err);
      res.status(502).json({ success: false, error: err?.message || 'Gagal memuat top damage' });
    }
  });

  // 2.4.5 Trading Ingest (dev mirror of tracker/trading-ingest.ts)
  app.get('/api/tracker/trading-ingest', async (req, res) => {
    const countryId = String(req.query.countryId || '6813b6d546e731854c7ac829');
    const fromParam = String(req.query.from || '2026-10-01');
    const fromMs = /^\d{4}-\d{2}-\d{2}$/.test(fromParam) ? new Date(`${fromParam}T00:00:00.000Z`).getTime() : new Date('2026-10-01T00:00:00.000Z').getTime();
    const pages = Math.max(1, Math.min(40, Number(req.query.pages) || 25));
    let cursor: string | null = (req.query.cursor as string) || null;
    const forceFull = ('_' in (req.query as any));
    const sbUrl = DB_CORE_URL;
    const sbKey = DB_CORE_KEY;
    // DB fallback: uses inMemoryStore when SUPABASE_URL / SUPABASE_SERVICE_KEY not set
    try {
      const nowIso = new Date().toISOString();
      let stopMs = fromMs;
      if (!forceFull) {
        try {
          const latest: any[] = await sbDev(sbUrl, sbKey, `trading_tx?country_id=eq.${countryId}&select=created_at&order=created_at.desc&limit=1`);
          const lt = latest[0]?.created_at ? new Date(latest[0].created_at).getTime() : 0;
          if (lt > stopMs) stopMs = lt - 60000;
        } catch { /* backfill penuh */ }
      }
      const mapRows: any[] = await sbDev(sbUrl, sbKey, `seller_country?select=seller_id,country_id,username`).catch(() => []);
      const sellerCountry = new Map<string, string>();
      for (const r of mapRows) sellerCountry.set(String(r.seller_id), String(r.country_id));
      let done = false, scanned = 0;
      const raws: { tx: any; t: number; money: number; qty: number }[] = [];
      for (let page = 0; page < pages; page++) {
        const input: Record<string, any> = { countryId, transactionType: 'trading', limit: 100 };
        if (cursor) input.cursor = cursor;
        let json: any = null;
        try { json = await callApi2OrCommunity('transaction.getPaginatedTransactions', input, null, 8000); } catch { json = null; }
        if (!json) break;
        const items = Array.isArray(json?.result?.data?.items) ? json.result.data.items : [];
        if (items.length === 0) {
          if (!json?.result?.data?.nextCursor) done = true;
          else cursor = json.result.data.nextCursor;
          if (done) break;
          continue;
        }
        let stopChunk = false;
        for (const tx of items) {
          const t = new Date(tx?.createdAt || 0).getTime();
          if (!Number.isFinite(t)) continue;
          if (t < stopMs) { done = true; stopChunk = true; break; }
          scanned++;
          raws.push({ tx, t, money: Number(tx?.money) || 0, qty: Number(tx?.quantity) || 0 });
        }
        if (stopChunk) break;
        cursor = json?.result?.data?.nextCursor || null;
        if (!cursor) { done = true; break; }
      }
      const needResolve = [...new Set(raws.map((r) => String(r.tx?.sellerId || '')).filter((sid) => sid && !sellerCountry.has(sid)))].slice(0, 40);
      if (needResolve.length > 0) {
        const resolved = await resolveSellersDev(needResolve, 40);
        const ups: Record<string, any>[] = [];
        for (const [sid, info] of resolved) {
          ups.push({ seller_id: sid, country_id: info.country, username: info.username, source: 'api', verified_at: nowIso, updated_at: nowIso });
          if (info.country) sellerCountry.set(sid, info.country);
        }
        if (ups.length > 0) await sbDevUpsert(sbUrl, sbKey, 'seller_country', ups, 'seller_id', true).catch(() => null);
      }
      const rows: Record<string, any>[] = [];
      let skipped = 0;
      for (const r of raws) {
        const buyerC = String(r.tx?.buyerCountryId || '');
        const sellerC = String(r.tx?.sellerCountryId || '') || sellerCountry.get(String(r.tx?.sellerId || '')) || '';
        const isBuy = buyerC === countryId;
        const isSell = sellerC === countryId;
        if (!isBuy && !isSell) { skipped++; continue; }
        rows.push({
          tx_id: String(r.tx?._id || ''), country_id: countryId, item_code: String(r.tx?.itemCode || ''),
          money: r.money, quantity: r.qty, unit_price: r.qty > 0 ? r.money / r.qty : 0,
          buyer_id: String(r.tx?.buyerId || ''), seller_id: String(r.tx?.sellerId || ''),
          buyer_country_id: buyerC, seller_country_id: sellerC, is_buy: isBuy, is_sell: isSell,
          created_at: new Date(r.t).toISOString(), inserted_at: nowIso,
        });
      }
      const inserted: any[] = await sbDevUpsert(sbUrl, sbKey, 'trading_tx', rows, 'tx_id', false).catch(() => []) || [];
      res.json({ success: true, data: { countryId, from: fromParam, done, nextCursor: done ? null : cursor, scanned, newRows: inserted.length, skipped, resolved: needResolve.length, fetchedAt: nowIso } });
    } catch (err: any) {
      console.error('[Trading Ingest] Error:', err);
      res.status(502).json({ success: false, error: 'Gagal ingest trading' });
    }
  });

  // 2.4.6 Trading PnL (dev mirror of tracker/trading-pnl.ts)
  app.get('/api/tracker/trading-pnl', async (req, res) => {
    const countryId = String(req.query.countryId || '6813b6d546e731854c7ac829');
    const fromParam = String(req.query.from || '2026-10-01');
    const from = /^\d{4}-\d{2}-\d{2}$/.test(fromParam) ? fromParam : '2026-10-01';
    const sbUrl = DB_CORE_URL;
    const sbKey = DB_CORE_KEY;
    // DB fallback: uses inMemoryStore when SUPABASE_URL / SUPABASE_SERVICE_KEY not set
    try {
      const rows: any[] = [];
      for (let off = 0; off < 50000; off += 1000) {
        const page: any[] = await sbDev(sbUrl, sbKey, `trading_tx?country_id=eq.${countryId}&created_at=gte.${from}T00:00:00.000Z&select=item_code,money,quantity,unit_price,is_buy,is_sell,buyer_id,seller_id,created_at&order=created_at.asc&limit=1000&offset=${off}`).catch(() => []);
        rows.push(...page);
        if (page.length < 1000) break;
      }
      let totalBuy = 0, totalSell = 0, buyCount = 0, sellCount = 0;
      const byItem = new Map<string, { buy: number; sell: number; tx: number }>();
      for (const r of rows) {
        const money = Number(r.money) || 0;
        const code = String(r.item_code || '');
        if (r.is_buy) { totalBuy += money; buyCount++; }
        if (r.is_sell) { totalSell += money; sellCount++; }
        if (code) {
          let e = byItem.get(code);
          if (!e) { e = { buy: 0, sell: 0, tx: 0 }; byItem.set(code, e); }
          if (r.is_buy) e.buy += money;
          if (r.is_sell) e.sell += money;
          e.tx++;
        }
      }
      const recentRows = rows
        .slice()
        .sort((a: any, b: any) => String(b.created_at).localeCompare(String(a.created_at)))
        .slice(0, 30);
      const partyIds = [...new Set(
        recentRows.flatMap((r: any) => [r.is_buy ? String(r.seller_id || '') : String(r.buyer_id || '')]).filter(Boolean),
      )].slice(0, 25);
      const partyMap = await fetchUserLiteThrottled(partyIds);
      res.json({
        success: true,
        data: {
          countryId, from, fetchedAt: new Date().toISOString(),
          totalBuy, buyCount, totalSell, sellCount, net: totalSell - totalBuy,
          txCount: rows.length,
          items: [...byItem.entries()].map(([itemCode, e]) => ({ itemCode, ...e, net: e.sell - e.buy }))
            .sort((a, b) => (b.buy + b.sell) - (a.buy + a.sell)),
          recent: recentRows.map((r: any) => {
            const pid = r.is_buy ? String(r.seller_id || '') : String(r.buyer_id || '');
            return {
              itemCode: r.item_code,
              money: Number(r.money) || 0,
              quantity: Number(r.quantity) || 0,
              unitPrice: Number(r.unit_price) || 0,
              side: r.is_sell && r.is_buy ? 'both' : r.is_sell ? 'sell' : 'buy',
              counterpartyId: pid,
              counterpartyName: partyMap.get(pid)?.username || '',
              at: r.created_at,
            };
          }),
        },
      });
    } catch (err: any) {
      console.error('[Trading PnL] Error:', err);
      res.status(502).json({ success: false, error: 'Gagal mengambil P&L trading' });
    }
  });

  // 2.4.6b Account Ingest + Account TXs (dev mirror of tracker/account-ingest.ts & account-txs.ts)
  // Riwayat per userId (semua tipe) -> tabel account_tx. Delta-stop dari
  // created_at terbaru tersimpan, kecuali force (?_).
  app.get('/api/tracker/account-ingest', async (req, res) => {
    const userId = String(req.query.userId || '').trim();
    if (!userId) return res.status(400).json({ success: false, error: 'userId wajib diisi' });
    const pages = Math.max(1, Math.min(40, Number(req.query.pages) || 25));
    let cursor: string | null = (req.query.cursor as string) || null;
    const forceFull = ('_' in (req.query as any));
    const stopAtParam = Number(req.query.stopAt) || 0;
    const sbUrl = DB_CORE_URL;
    const sbKey = DB_CORE_KEY;
    // DB fallback: uses inMemoryStore when SUPABASE_URL / SUPABASE_SERVICE_KEY not set
    try {
      const nowIso = new Date().toISOString();
      let stopMs = 0;
      if (!forceFull) {
        try {
          const latest: any[] = await sbDev(sbUrl, sbKey, `account_tx?user_id=eq.${encodeURIComponent(userId)}&select=created_at&order=created_at.desc&limit=1`);
          const lt = latest[0]?.created_at ? new Date(latest[0].created_at).getTime() : 0;
          if (lt > 0) stopMs = lt - 60000;
        } catch { /* backfill penuh */ }
      }
      if (stopAtParam > stopMs) stopMs = stopAtParam;
      let done = false, scanned = 0;
      const raws: any[] = [];
      for (let page = 0; page < pages; page++) {
        const input: Record<string, any> = { userId, limit: 100 };
        if (cursor) input.cursor = cursor;
        let json: any = null;
        try { json = await callApi2OrCommunity('transaction.getPaginatedTransactions', input, null, 10000); } catch { json = null; }
        if (!json) break;
        const data = json?.result?.data;
        const items = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
        if (items.length === 0) {
          if (!data?.nextCursor) done = true;
          else cursor = data.nextCursor;
          if (done) break;
          continue;
        }
        let stopChunk = false;
        for (const tx of items) {
          const t = new Date(tx?.createdAt || 0).getTime();
          if (!Number.isFinite(t)) continue;
          if (stopMs && t <= stopMs) { stopChunk = true; break; }
          scanned++;
          raws.push(tx);
        }
        // Menyentuh batas (delta tersimpan / stopAt periode) = selesai ke arah
        // yang lebih tua; tandai done agar client tidak loop halaman yang sama.
        // Maju 1 halaman agar client yang butuh lebih tua (stopAt) bisa lanjut.
        if (stopChunk) { done = true; cursor = data?.nextCursor || null; break; }
        cursor = data?.nextCursor || null;
        if (!cursor) { done = true; break; }
      }
      const toNum = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
      const rows: Record<string, any>[] = [];
      for (const tx of raws) {
        const txId = String(tx?._id || tx?.id || '');
        if (!txId) continue;
        const created = String(tx?.createdAt || tx?.offerCreatedAt || '');
        const t = new Date(created).getTime();
        if (!Number.isFinite(t)) continue;
        const money = toNum(tx?.money ?? tx?.amount ?? tx?.price);
        const qty = toNum(tx?.quantity);
        rows.push({
          tx_id: txId, user_id: userId,
          transaction_type: String(tx?.transactionType || ''),
          item_code: String(tx?.itemCode || ''),
          money, quantity: qty, unit_price: qty > 0 ? money / qty : 0,
          buyer_id: String(tx?.buyerId || ''), seller_id: String(tx?.sellerId || ''),
          buyer_country_id: String(tx?.buyerCountryId || ''),
          seller_country_id: String(tx?.sellerCountryId || ''),
          buyer_mu_id: String(tx?.buyerMuId || ''),
          seller_mu_id: String(tx?.sellerMuId || ''),
          buyer_party_id: String(tx?.buyerPartyId || ''),
          seller_party_id: String(tx?.sellerPartyId || ''),
          created_at: new Date(t).toISOString(), inserted_at: nowIso,
        });
      }
      const inserted: any[] = await sbDevUpsert(sbUrl, sbKey, 'account_tx', rows, 'tx_id', false).catch(() => []) || [];
      res.json({ success: true, data: { userId, done, nextCursor: done ? null : cursor, scanned, newRows: inserted.length, fetchedAt: nowIso } });
    } catch (err: any) {
      console.error('[Account Ingest] Error:', err);
      res.status(502).json({ success: false, error: 'Gagal ingest akun' });
    }
  });

  app.get('/api/tracker/account-txs', async (req, res) => {
    const userId = String(req.query.userId || '').trim();
    if (!userId) return res.status(400).json({ success: false, error: 'userId wajib diisi' });
    const fromParam = String(req.query.from || '2026-10-01');
    const from = /^\d{4}-\d{2}-\d{2}$/.test(fromParam) ? fromParam : '2026-10-01';
    const limit = Math.max(1, Math.min(20000, Number(req.query.limit) || 5000));
    const sbUrl = DB_CORE_URL;
    const sbKey = DB_CORE_KEY;
    // DB fallback: uses inMemoryStore when SUPABASE_URL / SUPABASE_SERVICE_KEY not set
    try {
      const txs: any[] = [];
      for (let off = 0; off < limit; off += 1000) {
        const page: any[] = await sbDev(sbUrl, sbKey, `account_tx?user_id=eq.${encodeURIComponent(userId)}&created_at=gte.${from}T00:00:00.000Z&select=tx_id,transaction_type,item_code,money,quantity,unit_price,buyer_id,seller_id,buyer_country_id,seller_country_id,buyer_mu_id,seller_mu_id,buyer_party_id,seller_party_id,created_at&order=created_at.desc&limit=1000&offset=${off}`).catch(() => []);
        for (const r of page) {
          txs.push({
            _id: String(r.tx_id || ''), transactionType: String(r.transaction_type || ''),
            itemCode: String(r.item_code || ''), money: Number(r.money) || 0,
            quantity: Number(r.quantity) || 0, buyerId: String(r.buyer_id || ''),
            sellerId: String(r.seller_id || ''), buyerCountryId: String(r.buyer_country_id || ''),
            sellerCountryId: String(r.seller_country_id || ''),
            buyerMuId: String(r.buyer_mu_id || ''),
            sellerMuId: String(r.seller_mu_id || ''),
            buyerPartyId: String(r.buyer_party_id || ''),
            sellerPartyId: String(r.seller_party_id || ''),
            createdAt: String(r.created_at || ''),
          });
        }
        if (page.length < 1000) break;
        if (txs.length >= limit) break;
      }
      res.json({ success: true, data: { userId, from, count: txs.length, txs, fetchedAt: new Date().toISOString() } });
    } catch (err: any) {
      console.error('[Account TXs] Error:', err);
      res.status(502).json({ success: false, error: 'Gagal mengambil transaksi akun' });
    }
  });

  // 2.4.6d Mercenary Ingest (dev mirror of tracker/mercenary-ingest.ts)
  app.get('/api/tracker/mercenary-ingest', async (req, res) => {
    const countryId = String(req.query.countryId || '6813b6d546e731854c7ac829');
    const pages = Math.max(1, Math.min(40, Number(req.query.pages) || 10));
    let cursor: string | null = (req.query.cursor as string) || null;
    const sbUrl = DB_CORE_URL;
    const sbKey = DB_CORE_KEY;
    // DB fallback: uses inMemoryStore when SUPABASE_URL / SUPABASE_SERVICE_KEY not set
    try {
      const toNum = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
      const monday = (iso: string): string => {
        const d = new Date(iso);
        const diff = (d.getUTCDay() + 6) % 7;
        return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diff)).toISOString().slice(0, 10);
      };
      const nowIso = new Date().toISOString();
      let done = false, scanned = 0;
      const rows: Record<string, any>[] = [];
      for (let page = 0; page < pages; page++) {
        const input: Record<string, any> = { status: 'won', countryId, limit: 50 };
        if (cursor) input.cursor = cursor;
        let json: any = null;
        try { json = await callApi2OrCommunity('mercenaryContractAuction.getPaginatedAuctions', input, null, 10000); } catch { json = null; }
        if (!json) break;
        const data = json?.result?.data;
        const items = Array.isArray(data?.items) ? data.items : [];
        if (items.length === 0) {
          if (!data?.nextCursor) done = true;
          else cursor = data.nextCursor;
          if (done) break;
          continue;
        }
        for (const a of items) {
          const id = String(a?._id || '');
          if (!id) continue;
          scanned++;
          const when = String(a?.expiredAt || a?.createdAt || '');
          const t = new Date(when).getTime();
          rows.push({
            auction_id: id,
            for_country: String(a?.forCountry || countryId),
            for_side: String(a?.forCountrySide || ''),
            battle_id: String(a?.battle || ''),
            budget: toNum(a?.budget),
            payout: toNum(a?.currentPayout ?? a?.payout),
            per_k: toNum(a?.currentPerK ?? a?.perK),
            winner_mu: String(a?.bids?.[0]?.mu || ''),
            winner_user: String(a?.bids?.[0]?.user || a?.createdBy || ''),
            status: String(a?.status || 'won'),
            created_at: Number.isFinite(t) ? new Date(t).toISOString() : nowIso,
            expired_at: a?.expiredAt ? new Date(a.expiredAt).toISOString() : null,
            inserted_at: nowIso,
          });
        }
        cursor = data?.nextCursor || null;
        if (!cursor) { done = true; break; }
      }
      const inserted: any[] = await sbDevUpsert(sbUrl, sbKey, 'mercenary_contracts', rows, 'auction_id', false).catch(() => []) || [];
      // Agregat mingguan inkremental.
      const byKey = new Map<string, { country_id: string; week_start: string; total: number; tx_count: number }>();
      for (const r of inserted) {
        const k = `${r.for_country}|${monday(r.expired_at || r.created_at)}|mercenary`;
        const e = byKey.get(k) || { country_id: String(r.for_country || countryId), week_start: monday(r.expired_at || r.created_at), total: 0, tx_count: 0 };
        e.total += Number(r.payout) || 0;
        e.tx_count += 1;
        byKey.set(k, e);
      }
      for (const b of byKey.values()) {
        try {
          const cur: any[] = await sbDev(sbUrl, sbKey, `weekly_country_flow?country_id=eq.${encodeURIComponent(b.country_id)}&week_start=eq.${b.week_start}&kind=eq.mercenary&select=total,tx_count&limit=1`);
          const c0 = cur[0] || { total: 0, tx_count: 0 };
          await sbDevUpsert(sbUrl, sbKey, 'weekly_country_flow', [{
            country_id: b.country_id, week_start: b.week_start, kind: 'mercenary',
            total: Number(c0.total || 0) + b.total, tx_count: Number(c0.tx_count || 0) + b.tx_count,
            updated_at: nowIso,
          }], 'country_id,week_start,kind', true).catch(() => null);
        } catch { /* lanjut */ }
      }
      res.json({ success: true, data: { countryId, done, nextCursor: done ? null : cursor, scanned, newRows: inserted.length, fetchedAt: nowIso } });
    } catch (err: any) {
      console.error('[Mercenary Ingest] Error:', err);
      res.status(502).json({ success: false, error: 'Gagal ingest mercenary' });
    }
  });

  // 2.4.6e Bounty Ingest (dev mirror of tracker/bounty-ingest.ts)
  app.get('/api/tracker/bounty-ingest', async (req, res) => {
    const countryId = String(req.query.countryId || '6813b6d546e731854c7ac829');
    const pages = Math.max(1, Math.min(10, Number(req.query.pages) || 4));
    const sbUrl = DB_CORE_URL;
    const sbKey = DB_CORE_KEY;
    // DB fallback: uses inMemoryStore when SUPABASE_URL / SUPABASE_SERVICE_KEY not set
    try {
      const toNum = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
      const monday = (iso: string): string => {
        const d = new Date(iso);
        const diff = (d.getUTCDay() + 6) % 7;
        return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diff)).toISOString().slice(0, 10);
      };
      const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
      const nowIso = new Date().toISOString();
      let known = new Set<string>();
      try {
        const ex: any[] = await sbDev(sbUrl, sbKey, 'battle_bounty?select=battle_id&limit=5000');
        known = new Set((Array.isArray(ex) ? ex : []).map((r: any) => String(r.battle_id)));
      } catch { known = new Set(); }
      let cursor: string | null = null;
      const candidates: { id: string; side: 'attacker' | 'defender' }[] = [];
      const seen = new Set<string>();
      for (let page = 0; page < pages; page++) {
        const input: Record<string, any> = { limit: 50 };
        if (cursor) input.cursor = cursor;
        let json: any = null;
        try { json = await callApi2OrCommunity('battle.getBattles', input, null, 10000); } catch { json = null; }
        if (!json) break;
        const items = Array.isArray(json?.result?.data?.items) ? json.result.data.items : [];
        if (items.length === 0) break;
        for (const b of items) {
          const id = String(b?._id || '');
          if (!id || seen.has(id) || known.has(id)) continue;
          if (b?.isActive) continue;
          const aC = String(b?.attacker?.country || '');
          const dC = String(b?.defender?.country || '');
          if (aC === countryId) { seen.add(id); candidates.push({ id, side: 'attacker' }); }
          else if (dC === countryId) { seen.add(id); candidates.push({ id, side: 'defender' }); }
        }
        cursor = json?.result?.data?.nextCursor || null;
        if (!cursor) break;
      }
      const rows: Record<string, any>[] = [];
      let detailed = 0;
      for (const c of candidates.slice(0, 30)) {
        try {
          const json = await callApi2OrCommunity('battle.getById', { battleId: c.id }, null, 10000);
          await sleep(350);
          const b = json?.result?.data;
          if (!b) continue;
          detailed++;
          const side = c.side === 'attacker' ? b?.attacker : b?.defender;
          const damages = toNum(side?.damages);
          const rate = toNum(side?.moneyPer1kDamages);
          const endedAt = String(b?.endedAt || b?.updatedAt || '');
          rows.push({
            battle_id: c.id, side: c.side, country_id: countryId,
            damages, rate, bounty: (damages / 1000) * rate,
            ended_at: endedAt ? new Date(endedAt).toISOString() : null,
            inserted_at: nowIso,
          });
        } catch { /* lanjut */ }
      }
      const inserted: any[] = await sbDevUpsert(sbUrl, sbKey, 'battle_bounty', rows, 'battle_id,side', false).catch(() => []) || [];
      const byKey = new Map<string, { country_id: string; week_start: string; total: number; tx_count: number }>();
      for (const r of inserted) {
        const w = monday(String(r.ended_at || r.inserted_at));
        const k = `${r.country_id}|${w}|bounty`;
        const e = byKey.get(k) || { country_id: String(r.country_id || countryId), week_start: w, total: 0, tx_count: 0 };
        e.total += Number(r.bounty) || 0;
        e.tx_count += 1;
        byKey.set(k, e);
      }
      for (const b of byKey.values()) {
        try {
          const cur: any[] = await sbDev(sbUrl, sbKey, `weekly_country_flow?country_id=eq.${encodeURIComponent(b.country_id)}&week_start=eq.${b.week_start}&kind=eq.bounty&select=total,tx_count&limit=1`);
          const c0 = cur[0] || { total: 0, tx_count: 0 };
          await sbDevUpsert(sbUrl, sbKey, 'weekly_country_flow', [{
            country_id: b.country_id, week_start: b.week_start, kind: 'bounty',
            total: Number(c0.total || 0) + b.total, tx_count: Number(c0.tx_count || 0) + b.tx_count,
            updated_at: nowIso,
          }], 'country_id,week_start,kind', true).catch(() => null);
        } catch { /* lanjut */ }
      }
      res.json({ success: true, data: { countryId, scanned: candidates.length, detailed, newRows: inserted.length, fetchedAt: nowIso } });
    } catch (err: any) {
      console.error('[Bounty Ingest] Error:', err);
      res.status(502).json({ success: false, error: 'Gagal ingest bounty' });
    }
  });

  // 2.4.6f Wage Ingest (dev mirror of tracker/wage-ingest.ts)
  app.get('/api/tracker/wage-ingest', async (req, res) => {
    const countryId = String(req.query.countryId || '6813b6d546e731854c7ac829');
    const pages = Math.max(1, Math.min(40, Number(req.query.pages) || 25));
    let cursor: string | null = (req.query.cursor as string) || null;
    const forceFull = ('_' in (req.query as any));
    const sbUrl = DB_CORE_URL;
    const sbKey = DB_CORE_KEY;
    // DB fallback: uses inMemoryStore when SUPABASE_URL / SUPABASE_SERVICE_KEY not set
    try {
      const toNum = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
      const monday = (iso: string): string => {
        const d = new Date(iso);
        const diff = (d.getUTCDay() + 6) % 7;
        return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diff)).toISOString().slice(0, 10);
      };
      const nowIso = new Date().toISOString();
      let stopMs = 0;
      if (!forceFull) {
        try {
          const latest: any[] = await sbDev(sbUrl, sbKey, `wage_tx?country_id=eq.${countryId}&select=created_at&order=created_at.desc&limit=1`);
          const lt = latest[0]?.created_at ? new Date(latest[0].created_at).getTime() : 0;
          if (lt > 0) stopMs = lt - 60000;
        } catch { /* backfill penuh */ }
      }
      let done = false, scanned = 0;
      const raws: { tx: any; t: number; money: number }[] = [];
      const seenIds = new Set<string>();
      for (let page = 0; page < pages; page++) {
        const input: Record<string, any> = { transactionType: 'wage', limit: 100 };
        if (cursor) input.cursor = cursor;
        let json: any = null;
        try { json = await callApi2OrCommunity('transaction.getPaginatedTransactions', input, null, 8000); } catch { json = null; }
        if (!json) break;
        const data = json?.result?.data;
        const items = Array.isArray(data?.items) ? data.items : [];
        if (items.length === 0) {
          if (!data?.nextCursor) done = true;
          else cursor = data.nextCursor;
          if (done) break;
          continue;
        }
        let stopChunk = false;
        for (const tx of items) {
          const t = new Date(tx?.createdAt || 0).getTime();
          if (!Number.isFinite(t)) continue;
          if (stopMs && t <= stopMs) { done = true; stopChunk = true; break; }
          scanned++;
          const money = toNum(tx?.money);
          if (!(money > 0)) continue;
          const buyer = String(tx?.buyerId || '');
          const seller = String(tx?.sellerId || '');
          if (buyer) seenIds.add(buyer);
          if (seller) seenIds.add(seller);
          raws.push({ tx, t, money });
        }
        if (stopChunk) { cursor = data?.nextCursor || null; break; }
        cursor = data?.nextCursor || null;
        if (!cursor) { done = true; break; }
      }
      const mapRows: any[] = await sbDev(sbUrl, sbKey, 'seller_country?select=seller_id,country_id,username').catch(() => []);
      const countryOf = new Map<string, string>();
      for (const r of mapRows) countryOf.set(String(r.seller_id), String(r.country_id));
      const unknown = [...seenIds].filter((id) => !countryOf.has(id));
      if (unknown.length > 0) {
        try {
          const { batchGetUsers } = await import('./functions/api/_shared/batchUsers');
          const m = await batchGetUsers(unknown.slice(0, 100));
          const ups: Record<string, any>[] = [];
          for (const [sid, info] of m) {
            if (!info.country) continue;
            countryOf.set(sid, info.country);
            ups.push({ seller_id: sid, country_id: info.country, username: info.username, source: 'api', verified_at: nowIso, updated_at: nowIso });
          }
          if (ups.length > 0) await sbDevUpsert(sbUrl, sbKey, 'seller_country', ups, 'seller_id', true).catch(() => null);
        } catch { /* lewati */ }
      }
      const rows: Record<string, any>[] = [];
      const taxRows: Record<string, any>[] = [];
      // Peta pabrik -> negara pabrik (untuk deteksi pekerja asing).
      const facRows: any[] = await sbDev(sbUrl, sbKey, 'factories?select=factory_id,country_id,owner_id').catch(() => []);
      const facByOwner = new Map<string, string>();
      for (const f of facRows) {
        const o = String(f.owner_id || '');
        const c = String(f.country_id || '');
        if (!o || !c) continue;
        if (!facByOwner.has(o)) facByOwner.set(o, c);
      }
      for (const r of raws) {
        const buyer = String(r.tx?.buyerId || '');
        const seller = String(r.tx?.sellerId || '');
        const buyerC = countryOf.get(buyer) || '';
        const sellerC = countryOf.get(seller) || '';
        const fCountry = facByOwner.get(buyer) || buyerC;
        // Semua negara yang tersentuh tx ini (payer + payee).
        const touched = new Set([buyerC, sellerC].filter(Boolean));
        for (const cid of touched) {
          rows.push({
            tx_id: String(r.tx?._id || ''), country_id: cid,
            payer_id: buyer, payee_id: seller, money: r.money,
            created_at: new Date(r.t).toISOString(), inserted_at: nowIso,
          });
        }
        // Pekerja asing: kewarganegaraan pekerja != negara pabrik.
        if (sellerC && fCountry && sellerC !== fCountry) {
          taxRows.push({
            tx_id: String(r.tx?._id || ''),
            worker_id: seller,
            worker_country_id: sellerC,
            owner_id: buyer,
            factory_country_id: fCountry,
            wage: r.money,
            is_foreign: true,
            created_at: new Date(r.t).toISOString(),
            week_start: monday(new Date(r.t).toISOString()),
            inserted_at: nowIso,
          });
        }
      }
      const inserted: any[] = await sbDevUpsert(sbUrl, sbKey, 'wage_tx', rows, 'tx_id', false).catch(() => []) || [];
      if (taxRows.length > 0) {
        await sbDevUpsert(sbUrl, sbKey, 'wage_tax', taxRows, 'tx_id', true).catch(() => null);
      }
      const byKey = new Map<string, { country_id: string; week_start: string; kind: string; total: number; tx_count: number }>();
      for (const x of inserted) {
        const out = String(x.payer_id) && countryOf.get(String(x.payer_id)) === countryId;
        const w = monday(String(x.created_at));
        const k = `${countryId}|${w}|${out ? 'wage_out' : 'wage_in'}`;
        const e = byKey.get(k) || { country_id: countryId, week_start: w, kind: out ? 'wage_out' : 'wage_in', total: 0, tx_count: 0 };
        e.total += Number(x.money) || 0;
        e.tx_count += 1;
        byKey.set(k, e);
      }
      for (const b of byKey.values()) {
        try {
          const cur: any[] = await sbDev(sbUrl, sbKey, `weekly_country_flow?country_id=eq.${encodeURIComponent(b.country_id)}&week_start=eq.${b.week_start}&kind=eq.${b.kind}&select=total,tx_count&limit=1`);
          const c0 = cur[0] || { total: 0, tx_count: 0 };
          await sbDevUpsert(sbUrl, sbKey, 'weekly_country_flow', [{
            country_id: b.country_id, week_start: b.week_start, kind: b.kind,
            total: Number(c0.total || 0) + b.total, tx_count: Number(c0.tx_count || 0) + b.tx_count,
            updated_at: nowIso,
          }], 'country_id,week_start,kind', true).catch(() => null);
        } catch { /* lanjut */ }
      }
      res.json({ success: true, data: { countryId, done, nextCursor: done ? null : cursor, scanned, newRows: inserted.length, fetchedAt: nowIso } });
    } catch (err: any) {
      console.error('[Wage Ingest] Error:', err);
      res.status(502).json({ success: false, error: 'Gagal ingest wage' });
    }
  });

  // 2.4.6g Transfers Ingest (dev mirror of tracker/transfers-ingest.ts)
  app.get('/api/tracker/transfers-ingest', async (req, res) => {
    const countryId = String(req.query.countryId || '6813b6d546e731854c7ac829');
    const pages = Math.max(1, Math.min(40, Number(req.query.pages) || 25));
    let cursor: string | null = (req.query.cursor as string) || null;
    const forceFull = ('_' in (req.query as any));
    const sbUrl = DB_CORE_URL;
    const sbKey = DB_CORE_KEY;
    // DB fallback: uses inMemoryStore when SUPABASE_URL / SUPABASE_SERVICE_KEY not set
    try {
      const toNum = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
      const monday = (iso: string): string => {
        const d = new Date(iso);
        const diff = (d.getUTCDay() + 6) % 7;
        return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diff)).toISOString().slice(0, 10);
      };
      const nowIso = new Date().toISOString();
      let stopMs = 0;
      if (!forceFull) {
        try {
          const [a, b]: any[][] = await Promise.all([
            sbDev(sbUrl, sbKey, `money_transfers?from_country=eq.${countryId}&select=created_at&order=created_at.desc&limit=1`).catch(() => []),
            sbDev(sbUrl, sbKey, `money_transfers?to_country=eq.${countryId}&select=created_at&order=created_at.desc&limit=1`).catch(() => []),
          ]);
          const lt = Math.max(
            a[0]?.created_at ? new Date(a[0].created_at).getTime() : 0,
            b[0]?.created_at ? new Date(b[0].created_at).getTime() : 0,
          );
          if (lt > 0) stopMs = lt - 60000;
        } catch { /* backfill penuh */ }
      }
      let done = false, scanned = 0;
      const rows: Record<string, any>[] = [];
      for (let page = 0; page < pages; page++) {
        const input: Record<string, any> = { countryId, transactionType: 'countryMoneyTransfer', limit: 100 };
        if (cursor) input.cursor = cursor;
        let json: any = null;
        try { json = await callApi2OrCommunity('transaction.getPaginatedTransactions', input, null, 8000); } catch { json = null; }
        if (!json) break;
        const data = json?.result?.data;
        const items = Array.isArray(data?.items) ? data.items : [];
        if (items.length === 0) {
          if (!data?.nextCursor) done = true;
          else cursor = data.nextCursor;
          if (done) break;
          continue;
        }
        let stopChunk = false;
        for (const tx of items) {
          const t = new Date(tx?.createdAt || 0).getTime();
          if (!Number.isFinite(t)) continue;
          if (stopMs && t <= stopMs) { done = true; stopChunk = true; break; }
          scanned++;
          const money = toNum(tx?.money);
          if (!(money > 0)) continue;
          const txId = String(tx?._id || '');
          if (!txId) continue;
          rows.push({
            tx_id: txId,
            from_country: String(tx?.sellerCountryId || ''),
            to_country: String(tx?.buyerCountryId || ''),
            money,
            created_at: new Date(t).toISOString(),
            inserted_at: nowIso,
          });
        }
        if (stopChunk) { cursor = data?.nextCursor || null; break; }
        cursor = data?.nextCursor || null;
        if (!cursor) { done = true; break; }
      }
      const inserted: any[] = await sbDevUpsert(sbUrl, sbKey, 'money_transfers', rows, 'tx_id', false).catch(() => []) || [];
      const byKey = new Map<string, { country_id: string; week_start: string; kind: string; total: number; tx_count: number }>();
      for (const r of inserted) {
        const w = monday(String(r.created_at));
        if (String(r.from_country) === countryId) {
          const k = `${countryId}|${w}|transfer_out`;
          const e = byKey.get(k) || { country_id: countryId, week_start: w, kind: 'transfer_out', total: 0, tx_count: 0 };
          e.total += Number(r.money) || 0;
          e.tx_count += 1;
          byKey.set(k, e);
        }
        if (String(r.to_country) === countryId) {
          const k = `${countryId}|${w}|transfer_in`;
          const e = byKey.get(k) || { country_id: countryId, week_start: w, kind: 'transfer_in', total: 0, tx_count: 0 };
          e.total += Number(r.money) || 0;
          e.tx_count += 1;
          byKey.set(k, e);
        }
      }
      for (const b of byKey.values()) {
        try {
          const cur: any[] = await sbDev(sbUrl, sbKey, `weekly_country_flow?country_id=eq.${encodeURIComponent(b.country_id)}&week_start=eq.${b.week_start}&kind=eq.${b.kind}&select=total,tx_count&limit=1`);
          const c0 = cur[0] || { total: 0, tx_count: 0 };
          await sbDevUpsert(sbUrl, sbKey, 'weekly_country_flow', [{
            country_id: b.country_id, week_start: b.week_start, kind: b.kind,
            total: Number(c0.total || 0) + b.total, tx_count: Number(c0.tx_count || 0) + b.tx_count,
            updated_at: nowIso,
          }], 'country_id,week_start,kind', true).catch(() => null);
        } catch { /* lanjut */ }
      }
      res.json({ success: true, data: { countryId, done, nextCursor: done ? null : cursor, scanned, newRows: inserted.length, fetchedAt: nowIso } });
    } catch (err: any) {
      console.error('[Transfers Ingest] Error:', err);
      res.status(502).json({ success: false, error: 'Gagal ingest transfer' });
    }
  });

  // 2.4.6c User Orders (dev mirror of tracker/user-orders.ts)
  // Antrian order TERBUKA per userId (live, tanpa disimpan).
  app.get('/api/tracker/user-orders', async (req, res) => {
    const userId = String(req.query.userId || '').trim();
    if (!userId) return res.status(400).json({ success: false, error: 'userId wajib diisi' });
    try {
      const toNum = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
      const json = await callApi2OrCommunity('tradingOrder.getPublicOrdersByOwner', { userId }, null, 8000);
      const data = json?.result?.data;
      if (!data) return res.status(502).json({ success: false, error: 'Community API unavailable' });
      const mapOrder = (o: any, side: 'buy' | 'sell') => ({
        id: String(o?._id || ''),
        itemCode: String(o?.itemCode || ''),
        quantity: toNum(o?.quantity),
        price: toNum(o?.price),
        total: toNum(o?.quantity) * toNum(o?.price),
        side,
        at: o?.offerAt || null,
        // Atribusi: mu = order MU, country = order negara, kosong = pribadi.
        mu: String(o?.mu || ''),
        country: String(o?.country || ''),
      });
      const buys = (Array.isArray(data.buyOrders) ? data.buyOrders : []).map((o: any) => mapOrder(o, 'buy'));
      const sells = (Array.isArray(data.sellOrders) ? data.sellOrders : []).map((o: any) => mapOrder(o, 'sell'));
      const sum = (list: { total: number }[]) => list.reduce((s, x) => s + x.total, 0);
      res.set('Cache-Control', 'public, max-age=30');
      res.json({
        success: true,
        data: {
          userId, buys, sells,
          buyTotal: toNum(data.totalBuyMoneyInvested) || sum(buys),
          sellTotal: toNum(data.totalSellMoneyExpected) || sum(sells),
          count: buys.length + sells.length,
          fetchedAt: new Date().toISOString(),
        },
      });
    } catch (err: any) {
      console.error('[User Orders] Error:', err);
      res.status(502).json({ success: false, error: 'Gagal mengambil antrian order' });
    }
  });

  // 2.4.7 State Costs (dev mirror of tracker/state-costs.ts)
interface WarEvent { at: string; region: string; bounty: number; contract: number; total: number; }
function warWeeksFromEvents(events: WarEvent[]) {
  const days = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  const mons = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monday = (iso: string): string => { const d = new Date(iso); const diff = (d.getUTCDay() + 6) % 7; return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diff)).toISOString().slice(0, 10); };
  const byKey = new Map<string, any>();
  let totalBounty = 0, totalContract = 0, totalCount = 0;
  for (const e of events) {
    const t = new Date(e.at);
    if (isNaN(t.getTime())) continue;
    const d = t.getUTCDate(), m = t.getUTCMonth() + 1, y = t.getUTCFullYear();
    const mon = monday(e.at);
    let wk = byKey.get(mon); if (!wk) { wk = { weekStart: mon, total: 0, count: 0, daysMap: new Map() }; byKey.set(mon, wk); }
    const dk = y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
    let day = wk.daysMap.get(dk); if (!day) { day = { date: dk, total: 0, count: 0, items: [] }; wk.daysMap.set(dk, day); }
    const hb = t.getUTCHours(), mb = t.getUTCMinutes();
    day.items.push({ region: e.region, bounty: Math.round(e.bounty * 100) / 100, contract: Math.round(e.contract * 100) / 100, total: Math.round((e.bounty + e.contract) * 100) / 100, at: e.at, timeLabel: String(hb).padStart(2, '0') + '.' + String(mb).padStart(2, '0') });
    day.total += e.bounty + e.contract; day.count++; wk.total += e.bounty + e.contract; wk.count++; totalBounty += e.bounty; totalContract += e.contract; totalCount++;
  }
  const weeks = Array.from(byKey.values()).sort((a: any, b: any) => b.weekStart.localeCompare(a.weekStart)).map((w: any) => {
    const daysArr = Array.from(w.daysMap.values() as Iterable<any>).sort((a: any, b: any) => b.date.localeCompare(a.date)).map((d: any) => {
      const dt = new Date(d.date + 'T12:00:00Z');
      return { label: days[dt.getUTCDay()] + ', ' + dt.getUTCDate() + ' ' + mons[dt.getUTCMonth()], total: Math.round(d.total * 100) / 100, count: d.count, items: (d.items as any[]).slice().sort((x: any, y: any) => y.at.localeCompare(x.at)) };
    });
    const ws = new Date(w.weekStart + 'T12:00:00Z');
    const we = new Date(ws.getTime() + 6 * 86400000);
    const wlabel = ws.getUTCDate() + ' ' + mons[ws.getUTCMonth()] + '\u2013' + we.getUTCDate() + ' ' + mons[we.getUTCMonth()];
    return { label: wlabel, total: Math.round(w.total * 100) / 100, count: w.count, days: daysArr };
  });
  return { total: Math.round((totalBounty + totalContract) * 100) / 100, bounty: Math.round(totalBounty * 100) / 100, contract: Math.round(totalContract * 100) / 100, count: totalCount, weeks };
}

app.get('/api/tracker/state-costs', async (req, res) => {
    const countryId = String(req.query.countryId || '6813b6d546e731854c7ac829');
    const fromParam = String(req.query.from || '2026-10-01');
    const fromMs = /^\d{4}-\d{2}-\d{2}$/.test(fromParam) ? new Date(`${fromParam}T00:00:00.000Z`).getTime() : new Date('2026-10-01T00:00:00.000Z').getTime();
    const pages = Math.max(1, Math.min(30, Number(req.query.pages) || 15));
    let cursor: string | null = (req.query.cursor as string) || null;
    const sbUrl = DB_CORE_URL;
    const sbKey = DB_CORE_KEY;
    const OIL_PCT: Record<number, number> = { 1: 0.04, 2: 0.08, 3: 0.16, 4: 0.32, 5: 0.64 };
    const OIL_MIN: Record<number, number> = { 1: 1, 2: 2, 3: 5, 4: 10, 5: 25 };
    const OIL_TYPES = ['bunker', 'base', 'pacificationCenter'];
    const LAW_KINDS = new Set(['defensivePactFormed', 'warDeclared', 'countryMoneyTransfer', 'newPresident']);
    try {
      const nowIso = new Date().toISOString();
      const [countryJson, regionsJson, gameJson, pricesJson, diploJson, govJson, battlesJson] = await Promise.all([
        callCommunity('country.getCountryById', { countryId }, 8000),
        callCommunity('region.getRegionsObject', {}, 15000),
        callCommunity('gameConfig.getGameConfig', {}, 8000).catch(() => null),
        callCommunity('itemTrading.getPrices', {}, 6000).catch(() => null),
        callCommunity('countryDiplomacy.getByCountry', { countryId }, 8000).catch(() => null),
        callCommunity('government.getByCountryId', { countryId }, 8000).catch(() => null),
        callCommunity('battle.getBattles', { limit: 100, isActive: false, countryId }, 8000).catch(() => null),
      ]);
      const country = countryJson?.result?.data;
      if (!country) return res.status(502).json({ success: false, error: 'Country tidak ditemukan' });
      const num = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
      const r2 = (v: number): number => Math.round(v * 100) / 100;
      const avgDev = num(country.averageDevelopment);
      const activePop = num(country.currentPopulation) || num(country.rankings?.countryActivePopulation?.value);
      const pactIds: string[] = Array.isArray(country.defensivePacts) ? country.defensivePacts : [];
      const enemyId: string = country.enemy || '';
      const allianceId: string = country.allianceId || '';
      const allySet = new Set<string>();
      if (Array.isArray(country.allies)) for (const a of country.allies) allySet.add(String(a));
      for (const p of pactIds) allySet.add(String(p));
      let allianceAvgDev = 0, allianceMembers = 0, allianceName = '';
      if (allianceId) {
        try {
          const al = await callCommunity('alliance.getById', { allianceId }, 6000);
          const ad = al?.result?.data;
          if (ad) {
            allianceAvgDev = num(ad.averageDevelopment);
            allianceMembers = Array.isArray(ad.memberCountries) ? ad.memberCountries.length : 0;
            allianceName = String(ad.name || '');
            if (Array.isArray(ad.memberCountries)) {
              for (const m of ad.memberCountries) allySet.add(String((m as any)?.country || m));
            }
          }
        } catch { /* abaikan */ }
      }
      const lawCfg = gameJson?.result?.data?.law || {};
      const lawBase = {
        define_enemy_country: num(lawCfg.define_enemy_country?.cost) || 10,
        create_alliance: num(lawCfg.create_alliance?.cost) || 20,
        set_color_scheme: num(lawCfg.set_color_scheme?.cost) || 5,
      };
      const prices = pricesJson?.result?.data ?? {};
      const oilPrice = num(prices?.oil) || num(prices?.Oil) || 0;
      const regionsObj = regionsJson?.result?.data || {};
      const regions: any[] = [];
      let oilPerHour = 0;
      for (const key of Object.keys(regionsObj)) {
        const rg = regionsObj[key];
        if (!rg || String(rg.country || '') !== countryId) continue;
        const running = rg?.activeUpgradeLevels || {};
        const upg: any = {};
        let regionOil = 0;
        const upgrades = rg?.upgradesV2?.upgrades || {};
        for (const t of OIL_TYPES) {
          const runLevel = num(running[t]);
          const built = upgrades[t];
          const level = num(built?.level);
          const isRunning = runLevel > 0;
          const oil = isRunning ? Math.max(OIL_MIN[runLevel] ?? 0, (OIL_PCT[runLevel] ?? 0) * avgDev) : 0;
          upg[t] = { level, runLevel, status: built?.status || 'none', running: isRunning, oilPerHour: r2(oil) };
          regionOil += oil;
        }
        oilPerHour += regionOil;
        regions.push({ regionId: String(rg._id || key), name: String(rg.name || rg.code || key), development: num(rg.development), upgrades: upg, oilPerHour: r2(regionOil) });
      }
      regions.sort((a, b) => b.oilPerHour - a.oilPerHour);
      oilPerHour = r2(oilPerHour);
      const diplo = (diploJson as any)?.result?.data;
      const enemyFidelity = num(diplo?.swornEnemy?.bonusPercent) || 10;
      const enemyDamages = num(diplo?.swornEnemy?.damagesDealt);
      const fidelityLive = !!diplo?.swornEnemy;
      const diploPacts: { partner: string; bonus: number; damages: number }[] = Array.isArray(diplo?.defensivePacts)
        ? diplo.defensivePacts.map((p: any) => ({ partner: String(p?.partner || ''), bonus: num(p?.bonusPercent), damages: num(p?.damagesDealt) }))
        : [];
      const pactUnit = Math.floor(avgDev / 10);
      const upkeepAlliance = allianceId ? r2(avgDev + 0.5 * (allianceMembers > 0 ? allianceAvgDev / allianceMembers : 0)) : 0;
      const upkeepEnemy = enemyId ? r2(pactUnit * enemyFidelity * 2) : 0;
      const upkeepPacts = r2(pactUnit * 5 * pactIds.length * 0.5);
      const citizenFactor = Math.max(1, Math.floor(activePop / 5));
      let lawEvents: any[] = [];
      let done = false, scanned = 0, newRows = 0;
      let stopAt = fromMs;
      const forceFull = ('_' in (req.query as any));
      if (!forceFull && sbUrl && sbKey) {
        try {
          const latest: any[] = await sbDev(sbUrl, sbKey, `law_spend?country_id=eq.${countryId}&select=created_at&order=created_at.desc&limit=1`);
          if (latest[0]?.created_at) {
            const lt = new Date(latest[0].created_at).getTime();
            if (lt > stopAt) stopAt = lt - 60000;
          }
        } catch { /* tabel belum ada */ }
      }
      for (let page = 0; page < pages; page++) {
        const input: Record<string, any> = { limit: 100 };
        if (cursor) input.cursor = cursor;
        let json: any = null;
        try { json = await callCommunity('event.getEventsPaginated', input, 8000); } catch { json = null; }
        if (!json) break;
        const items = Array.isArray(json?.result?.data?.items) ? json.result.data.items : [];
        if (items.length === 0) {
          if (!json?.result?.data?.nextCursor) done = true;
          else cursor = json.result.data.nextCursor;
          if (done) break;
          continue;
        }
        let stopChunk = false;
        for (const ev of items) {
          const t = new Date(ev?.createdAt || 0).getTime();
          if (!Number.isFinite(t)) continue;
          if (t < stopAt) { done = true; stopChunk = true; break; }
          scanned++;
          const countries: string[] = Array.isArray(ev?.countries) ? ev.countries.map(String) : [];
          if (!countries.includes(countryId)) continue;
          const type = String(ev?.data?.type || '');
          if (!LAW_KINDS.has(type)) continue;
          let paper: number | null = null;
          let coins: number | null = null;
          const detail: Record<string, any> = { eventType: type };
          if (type === 'defensivePactFormed') paper = r2((10 * avgDev) / 10);
          else if (type === 'warDeclared') { detail.side = String(ev?.data?.attackerCountry || '') === countryId ? 'attacker' : 'defender'; paper = null; }
          else if (type === 'countryMoneyTransfer') {
            const money = num(ev?.data?.money);
            const sender = countries[0] || '';
            const other = countries.find((c) => c !== countryId) || '';
            if (sender === countryId) {
              const feeRate = allySet.has(other) ? 0.5 : 1;
              paper = r2(money * feeRate);
              detail.money = money;
              detail.direction = 'out';
              detail.feeRate = feeRate;
              detail.to = other;
            } else {
              continue; // kita penerima -> tidak ada biaya
            }
          }
          else if (type === 'newPresident') coins = 20;
          lawEvents.push({ event_id: String(ev?._id || ''), country_id: countryId, kind: type, paper, coins, detail, created_at: new Date(t).toISOString(), inserted_at: nowIso });
        }
        if (stopChunk) break;
        cursor = json?.result?.data?.nextCursor || null;
        if (!cursor) { done = true; break; }
      }
      if (sbUrl && sbKey && lawEvents.length > 0) {
        const inserted: any[] = await sbDevUpsert(sbUrl, sbKey, 'law_spend', lawEvents, 'event_id', true).catch(() => []) || [];
        newRows = inserted.length;
      }
      let spendRows: any[] = [];
      if (sbUrl && sbKey) {
        spendRows = await sbDev(sbUrl, sbKey, `law_spend?country_id=eq.${countryId}&created_at=gte.${fromParam}T00:00:00.000Z&select=kind,paper,coins,created_at,detail&order=created_at.desc&limit=500`).catch(() => []);
      }
      let spendPaper = 0, spendCoins = 0;
      const spendByKind: Record<string, { count: number; paper: number; coins: number }> = {};
      for (const r of spendRows) {
        const p = num(r.paper), c = num(r.coins);
        spendPaper += p; spendCoins += c;
        const k = String(r.kind);
        if (!spendByKind[k]) spendByKind[k] = { count: 0, paper: 0, coins: 0 };
        spendByKind[k].count++; spendByKind[k].paper += p; spendByKind[k].coins += c;
      }
      let ordersPaper = 0, ordersCount = 0;
      if (sbUrl && sbKey) {
        try {
          const orows: any[] = await sbDev(sbUrl, sbKey, `battle_orders?country_id=eq.${countryId}&first_seen_at=gte.${fromParam}T00:00:00.000Z&select=paper&limit=500`).catch(() => []);
          for (const r of orows) {
            ordersPaper += Number(r.paper) || 0;
            ordersCount++;
          }
          ordersPaper = Math.round(ordersPaper * 100) / 100;
        } catch { /* abaikan */ }
      }
      // Pengeluaran perang sejak `from` = bounty (battle_bounty) + kontrak
      // mercenary (mercenary_contracts). Kita bangun list event per-aktivitas
      // (at + region + bounty + contract) lalu group ke minggu (Senin).
      const battleRegion = new Map<string, string>();
      for (const bt of (battlesJson?.result?.data?.items || [])) {
        const rid = String(bt?.defender?.region || bt?.attacker?.region || '');
        if (!rid) continue;
        battleRegion.set(String(bt?._id || ''), String(regionsObj[rid]?.name || regionsObj[rid]?.code || ''));
      }
      const resolveBattleRegion = (battleId: string): string => {
        const cached = battleRegion.get(battleId);
        return cached === undefined ? '' : cached;
      };
      const warEvents: Array<{ at: string; region: string; bounty: number; contract: number; total: number }> = [];
      if (sbUrl && sbKey) {
        // a) Bounty
        try {
          const wrows: any[] = await sbDev(sbUrl, sbKey, `battle_bounty?country_id=eq.${countryId}&ended_at=gte.${fromParam}T00:00:00.000Z&select=battle_id,bounty,ended_at&order=ended_at.desc&limit=500`).catch(() => []);
          for (const r of wrows) {
            const b = Number(r.bounty) || 0;
            const at = String(r.ended_at || '');
            const reg = resolveBattleRegion(String(r.battle_id || '')) || 'Region tak diketahui';
            if (b > 0 || at) warEvents.push({ at, region: reg, bounty: b, contract: 0, total: b });
          }
        } catch { /* abaikan */ }
        // b) Contract
        try {
          const crows: any[] = await sbDev(sbUrl, sbKey, `mercenary_contracts?for_country=eq.${countryId}&created_at=gte.${fromParam}T00:00:00.000Z&select=battle_id,payout,created_at&limit=1000`).catch(() => []);
          const missing = new Set<string>();
          for (const r of crows) {
            const bid = String(r.battle_id || '');
            if (bid && !battleRegion.has(bid)) missing.add(bid);
          }
          const missIds = Array.from(missing).slice(0, 80);
          const resolved = await Promise.all(
            missIds.map((id) => callCommunity('battle.getById', { battleId: id }, 6000).catch(() => null)),
          );
          missIds.forEach((id, i) => {
            const d = resolved[i]?.result?.data;
            const rid = String(d?.defender?.region || d?.attacker?.region || '');
            battleRegion.set(id, rid ? String(regionsObj[rid]?.name || regionsObj[rid]?.code || '') : '');
          });
          for (const r of crows) {
            const p = Number(r.payout) || 0;
            const at = String(r.created_at || '');
            const reg = resolveBattleRegion(String(r.battle_id || '')) || 'Region tak diketahui';
            if (p > 0 || at) warEvents.push({ at, region: reg, bounty: 0, contract: p, total: p });
          }
        } catch { /* abaikan */ }
      }
      const war = warWeeksFromEvents(warEvents);
      const pactNames = new Map<string, string>();
      for (const p of diploPacts) {
        if (!p.partner) continue;
        const hit = devCountryNameCache.get(p.partner);
        if (hit) {
          pactNames.set(p.partner, hit);
          continue;
        }
        try {
          const cj = await callCommunity('country.getCountryById', { countryId: p.partner }, 5000);
          const nm = String((cj as any)?.result?.data?.name || p.partner.slice(0, 6));
          devCountryNameCache.set(p.partner, nm);
          pactNames.set(p.partner, nm);
        } catch {
          pactNames.set(p.partner, p.partner.slice(0, 6));
        }
      }
      // 6) Gaji pemerintahan (government.getByCountryId + gameConfig).
      // Upah harian dibayar dari kas negara, basis = CORE development.
      // Setelah update game: hanya Presiden (presidentWagePercent) dan
      // Wakil Presiden (vicePresidentWagePercent) yang menerima gaji.
      const gov = (govJson as any)?.result?.data;
      const govCfg = (gameJson as any)?.result?.data?.government || {};
      const presidentPct = num(govCfg.presidentWagePercent) || 5;
      const vicePct = num(govCfg.vicePresidentWagePercent) || num(govCfg.memberWagePercent) || 2.5;
      const coreDev = num(country.coreDevelopment);
      const govDefs: { role: string; userId: string; percent: number }[] = [
        { role: 'PRESIDENT', userId: String(gov?.president || ''), percent: presidentPct },
        { role: 'VICE_PRESIDENT', userId: String(gov?.vicePresident || ''), percent: vicePct },
      ];
      const govNames = new Map<string, string>();
      const govIds = govDefs.map((r) => r.userId).filter(Boolean);
      if (govIds.length > 0) {
        try {
          const m = await fetchUserLiteThrottled(govIds);
          for (const [id, info] of m) govNames.set(id, info.username);
        } catch { /* tanpa nama */ }
      }
      let govTotal = 0;
      const govRoles = govDefs.map((r) => {
        const wage = r.userId ? r2((coreDev * r.percent) / 100) : 0;
        govTotal += wage;
        return {
          role: r.role,
          userId: r.userId,
          username: r.userId ? govNames.get(r.userId) || r.userId.slice(0, 8) : '',
          percent: r.percent,
          wage,
        };
      });
      res.json({
        success: true,
        data: {
          countryId, from: fromParam, fetchedAt: nowIso,
          inputs: { averageDevelopment: avgDev, activePopulation: activePop, citizenFactor, pactCount: pactIds.length, enemyId, allianceId, allianceName, allianceAvgDev: r2(allianceAvgDev), allianceMembers, oilPrice: r2(oilPrice) },
          oil: { perHour: oilPerHour, perDay: r2(oilPerHour * 24), goldPerDay: r2(oilPerHour * 24 * oilPrice), regions },
          upkeep: {
            alliance: upkeepAlliance, enemy: upkeepEnemy, enemyDamages,
            fidelity: enemyFidelity, fidelityLive,
            pacts: upkeepPacts, pactUnit,
            pactDetail: diploPacts.map((p) => ({
              partnerId: p.partner,
              partnerName: pactNames.get(p.partner) || p.partner.slice(0, 6),
              bonus: p.bonus,
              damages: p.damages,
            })),
            total: r2(upkeepAlliance + upkeepEnemy + upkeepPacts),
          },
          calculator: {
            orders: { low: 5 * citizenFactor, medium: 10 * citizenFactor, high: 20 * citizenFactor, vsEnemyFactor: 0.5 },
            laws: [
              { key: 'define_enemy_country', label: 'Sworn Enemy', base: lawBase.define_enemy_country, cost: r2((lawBase.define_enemy_country * avgDev) / 10) },
              { key: 'create_alliance', label: 'Create Alliance', base: lawBase.create_alliance, cost: r2((lawBase.create_alliance * avgDev) / 10) },
              { key: 'set_color_scheme', label: 'Set Country Color', base: lawBase.set_color_scheme, cost: r2((lawBase.set_color_scheme * avgDev) / 10) },
              { key: 'propose_pact', label: 'Propose Defensive Pact', base: 10, cost: r2((10 * avgDev) / 10), estimatedBase: true },
              { key: 'transfer_fee', label: 'Transfer Money fee', base: null, cost: null, note: '50% ally / 100% eksternal (paper)' },
            ],
          },
          government: {
            presidentWagePercent: presidentPct,
            memberWagePercent: vicePct,
            coreDevelopment: r2(coreDev),
            total: r2(govTotal),
            roles: govRoles,
          },
          spend: { paper: r2(spendPaper), coins: r2(spendCoins), byKind: spendByKind, ordersPaper, ordersCount, events: spendRows.slice(0, 60).map((r: any) => ({ kind: r.kind, paper: r.paper, coins: r.coins, at: r.created_at, detail: r.detail })) },
          war,
          ingest: { done, nextCursor: done ? null : cursor, scanned, newRows },
        },
      });
    } catch (err: any) {
      console.error('[State Costs] Error:', err);
      res.status(502).json({ success: false, error: 'Gagal mengambil biaya negara' });
    }
  });

  const devCountryNameCache = new Map<string, string>();

  // 2.4.8 Battle Orders ingest (dev mirror of tracker/battle-orders.ts)
  app.get('/api/tracker/battle-orders', async (req, res) => {
    const countryId = String(req.query.countryId || '6813b6d546e731854c7ac829');
    const sbUrl = DB_CORE_URL;
    const sbKey = DB_CORE_KEY;
    // DB fallback: uses inMemoryStore when SUPABASE_URL / SUPABASE_SERVICE_KEY not set
    const baseFromPriority = (p: string): number => {
      const v = parseFloat(String(p || ''));
      if (v >= 15) return 20;
      if (v >= 10) return 10;
      return 5;
    };
    try {
      const nowIso = new Date().toISOString();
      const [countryJson, gevRes] = await Promise.all([
        callCommunity('country.getCountryById', { countryId }, 8000),
        fetch('https://api2.warera.io/api/gevechten/battles', { headers: { Accept: 'application/json' } }).then((r) => {
          if (!r.ok) throw new Error(`gevechten ${r.status}`);
          return r.json();
        }),
      ]);
      const country = (countryJson as any)?.result?.data;
      if (!country) return res.status(502).json({ success: false, error: 'Country tidak ditemukan' });
      const num = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
      const activePop = num(country.currentPopulation) || num(country.rankings?.countryActivePopulation?.value);
      const factor = Math.max(1, Math.floor(activePop / 5));
      const enemyId = String(country.enemy || '');
      const pactIds: string[] = Array.isArray(country.defensivePacts) ? country.defensivePacts.map(String) : [];
      const battles: any[] = Array.isArray((gevRes as any)?.battles) ? (gevRes as any).battles : [];
      let regionOwner = new Map<string, string>();
      try {
        const rj = await callCommunity('region.getRegionsObject', {}, 8000);
        const robj = rj?.result?.data || {};
        for (const k of Object.keys(robj)) {
          const rid = String(robj[k]?._id || k);
          if (robj[k]?.country) regionOwner.set(rid, String(robj[k].country));
        }
      } catch { /* tanpa peta region, diskon pact dilewati */ }
      const sightings: Record<string, any>[] = [];
      for (const b of battles) {
        const battleId = String(b?.id || '');
        if (!battleId) continue;
        const regionId = String(b?.region_id || '');
        for (const side of ['attacker', 'defender'] as const) {
          const s = b?.[side] || {};
          const vsCountryId = String((side === 'attacker' ? b?.defender : b?.attacker)?.country_id || '');
          const defendsPactPartner =
            side === 'defender' &&
            (!!regionOwner.get(regionId) && pactIds.includes(regionOwner.get(regionId)!));
          const details = Array.isArray(s.order_details) ? s.order_details : [];
          for (const od of details) {
            const oc = String(od?.country_id || '');
            if (oc !== countryId) continue;
            const base = baseFromPriority(String(od?.priority || ''));
            const vsEnemy = !!enemyId && vsCountryId === enemyId;
            const discount = vsEnemy || defendsPactPartner ? 0.5 : 1;
            sightings.push({
              battle_id: battleId, country_id: oc, side,
              priority: String(od?.priority || ''), paper: base * factor * discount,
              discount_reason: vsEnemy ? 'vs-enemy' : defendsPactPartner ? 'pact-support' : '',
              vs_country_id: vsCountryId, region_name: String(b?.region_name || ''), first_seen_at: nowIso,
            });
          }
        }
      }
      const inserted: any[] = await sbDevUpsert(sbUrl, sbKey, 'battle_orders', sightings, 'battle_id,country_id', false).catch(() => []) || [];
      const rows: any[] = await sbDev(sbUrl, sbKey, `battle_orders?country_id=eq.${countryId}&select=battle_id,side,priority,paper,discount_reason,region_name,vs_country_id,first_seen_at&order=first_seen_at.desc&limit=200`).catch(() => []);
      const vsIds = [...new Set(rows.map((r: any) => String(r.vs_country_id || '')).filter(Boolean))];
      const vsNames = new Map<string, string>();
      for (const id of vsIds) {
        const hit = devCountryNameCache.get(id);
        if (hit) {
          vsNames.set(id, hit);
          continue;
        }
        try {
          const cj = await callCommunity('country.getCountryById', { countryId: id }, 5000);
          const nm = String(cj?.result?.data?.name || id.slice(0, 6));
          devCountryNameCache.set(id, nm);
          vsNames.set(id, nm);
        } catch {
          vsNames.set(id, id.slice(0, 6));
        }
      }
      let ownName = devCountryNameCache.get(countryId) || '';
      if (!ownName) {
        try {
          const cj = await callCommunity('country.getCountryById', { countryId }, 5000);
          ownName = String(cj?.result?.data?.name || '');
          if (ownName) devCountryNameCache.set(countryId, ownName);
        } catch { /* abaikan */ }
      }
      res.json({
        success: true,
        data: {
          countryId, fetchedAt: nowIso, battlesActive: battles.length, citizenFactor: factor,
          countryName: ownName,
          newSightings: inserted.length,
          orders: rows.map((r: any) => ({ battleId: r.battle_id, side: r.side, priority: r.priority, paper: Number(r.paper) || 0, discountReason: String(r.discount_reason || ''), region: r.region_name, vsCountryId: r.vs_country_id, vsCountryName: vsNames.get(String(r.vs_country_id)) || '', at: r.first_seen_at })),
        },
      });
    } catch (err: any) {
      console.error('[Battle Orders] Error:', err);
      res.status(502).json({ success: false, error: 'Gagal mengambil battle orders' });
    }
  });

  // 2.4.7 Trading TXs mentah (dev mirror of tracker/trading-txs.ts, untuk FIFO)
  app.get('/api/tracker/trading-txs', async (req, res) => {
    const countryId = String(req.query.countryId || '6813b6d546e731854c7ac829');
    const fromParam = String(req.query.from || '2026-10-01');
    const from = /^\d{4}-\d{2}-\d{2}$/.test(fromParam) ? fromParam : '2026-10-01';
    const sbUrl = DB_CORE_URL;
    const sbKey = DB_CORE_KEY;
    // DB fallback: uses inMemoryStore when SUPABASE_URL / SUPABASE_SERVICE_KEY not set
    try {
      const txs: any[] = [];
      for (let off = 0; off < 50000; off += 1000) {
        const page: any[] = await sbDev(sbUrl, sbKey, `trading_tx?country_id=eq.${countryId}&created_at=gte.${from}T00:00:00.000Z&select=item_code,money,quantity,is_buy,is_sell,created_at&order=created_at.asc&limit=1000&offset=${off}`).catch(() => []);
        for (const r of page) {
          const qty = Number(r.quantity) || 0;
          const money = Number(r.money) || 0;
          if (!(qty > 0) || !(money > 0)) continue;
          if (r.is_buy) txs.push({ item: String(r.item_code || ''), side: 'buy', qty, price: money / qty, at: r.created_at });
          if (r.is_sell) txs.push({ item: String(r.item_code || ''), side: 'sell', qty, price: money / qty, at: r.created_at });
        }
        if (page.length < 1000) break;
      }
      txs.sort((a: any, b: any) => String(a.at).localeCompare(String(b.at)));
      res.json({ success: true, data: { countryId, from, count: txs.length, txs, fetchedAt: new Date().toISOString() } });
    } catch (err: any) {
      console.error('[Trading TXs] Error:', err);
      res.status(502).json({ success: false, error: 'Gagal mengambil transaksi' });
    }
  });

  // 2.4.9 Open Orders / Antrian (dev mirror of tracker/open-orders.ts)
  app.get('/api/tracker/open-orders', async (req, res) => {
    const countryId = String(req.query.countryId || '6813b6d546e731854c7ac829');
    try {
      const json = await callCommunity('tradingOrder.getPublicOrdersByOwner', { countryId }, 8000);
      const data = json?.result?.data;
      if (!data) return res.status(502).json({ success: false, error: 'Community API unavailable' });
      const mapOrder = (o: any, side: 'buy' | 'sell') => ({
        id: String(o?._id || ''),
        itemCode: String(o?.itemCode || ''),
        quantity: Number(o?.quantity) || 0,
        price: Number(o?.price) || 0,
        total: (Number(o?.quantity) || 0) * (Number(o?.price) || 0),
        side,
        at: o?.offerAt || null,
      });
      const buys = (Array.isArray(data.buyOrders) ? data.buyOrders : []).map((o: any) => mapOrder(o, 'buy'));
      const sells = (Array.isArray(data.sellOrders) ? data.sellOrders : []).map((o: any) => mapOrder(o, 'sell'));
      const sum = (list: { total: number }[]) => list.reduce((s, x) => s + x.total, 0);
      res.set('Cache-Control', 'public, max-age=60');
      res.json({
        success: true,
        data: {
          countryId, fetchedAt: new Date().toISOString(),
          buyLocked: sum(buys), buyCount: buys.length,
          sellExpected: sum(sells), sellCount: sells.length,
          buys: buys.slice(0, 50), sells: sells.slice(0, 50),
        },
      });
    } catch (err: any) {
      console.error('[Open Orders] Error:', err);
      res.status(502).json({ success: false, error: 'Gagal mengambil antrian order' });
    }
  });

  // 2.5 Gevechten — agregasi bonus/order dari komunitas api2.warera.io
  app.get('/api/gevechten/battles', async (_req, res) => {
    try {
      const upstream = await fetch('https://api2.warera.io/api/gevechten/battles');
      if (!upstream.ok) {
        return res.status(502).json({ error: `Komunitas gevechten gagal (${upstream.status})` });
      }
      res.status(200).json(await upstream.json());
    } catch (err: any) {
      console.error('[Gevechten] Gagal ambil data dari komunitas:', err);
      res.status(502).json({ error: 'Gagal ambil data gevechten' });
    }
  });

  // 2.5.1 Riwayat damage harian dari DB (battle_damage) — UI "sasaran hari ini".
  app.get('/api/tracker/player-damage-history', async (req, res) => {
    const userId = String(req.query.userId || '').trim();
    if (!userId) {
      return res.status(400).json({ success: false, error: 'userId wajib diisi' });
    }
    const days = Math.max(1, Math.min(7, Number(req.query.days || 7)));
    const all = await readPlayerDamageDbUserAll(userId, days, sbDev);
    if (!all) {
      return res.status(404).json({ success: false, error: 'Belum ada data damage di DB' });
    }
    return res.json({ success: true, source: 'db', data: { userId, fromDb: true, rows: all } });
  });

  // 2.6 Battle list + loot per user, hari ini dari battle_damage (ingest)
  app.get('/api/tracker/player-damage-battles', async (req, res) => {
    const userId = String(req.query.userId || '').trim();
    const date = String(req.query.date || '').trim() || new Date().toISOString().slice(0, 10);
    if (!userId) {
      return res.status(400).json({ success: false, error: 'userId wajib diisi' });
    }
    try {
      const rows = await readPlayerDamageBattlesDb(userId, date);
      if (!Array.isArray(rows)) {
        return res.status(500).json({ success: false, error: 'DB read error' });
      }
      const battles = rows
        .filter((r) => r && r.battle_id)
        .map((r) => ({
          battleId: r.battle_id,
          userId: r.user_id,
          side: r.side === 'defender' ? 'defender' : 'attacker',
          damage: Number(r.damage) || 0,
          battleDate: r.battle_date,
          capturedAt: r.captured_at || null,
          loot: r.loot_summary?.items || [],
        }));
      return res.json({
        success: true,
        source: 'db',
        data: { userId, date, battles },
      });
    } catch (err: any) {
      console.error('[Player Damage Battles]', err);
      res.status(502).json({ success: false, error: 'Gagal baca battles dari DB' });
    }
  });

  // 2.5 Damage hari ini — DB-first (battle_damage, attacker+defender) →
  // cache scan api2 → scan api2. DB di-ingest 15 menit, jadi total hari ini
  // bisa langsung dibaca tanpa scan ulang (lihat /api/tracker/player-damage).
  app.get('/api/tracker/player-damage', async (req, res) => {
    const userId = String(req.query.userId || '').trim();
    if (!userId) {
      return res.status(400).json({ success: false, error: 'userId wajib diisi' });
    }
    const force = String(req.query.refresh || '') === '1';
    const apiKey = String(process.env.OWNER_API_TOKEN || '');
    const today = new Date().toISOString().slice(0, 10);

    // DB-first: baca battle_damage (attacker+defender) hari ini. Cukup segar
    // (≤15 menit) → instan, tanpa api2. Kalau belum ada/usang → scan.
    if (!force) {
      const db = await readPlayerDamageDb(userId, today, sbDev);
      if (db && db.lastCapturedAt) {
        const ageMs = Date.now() - new Date(db.lastCapturedAt).getTime();
        if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < PLAYER_DAMAGE_DB_TTL_MS) {
          return res.json({
            success: true,
            source: 'db',
            data: {
              userId,
              date: today,
              scannedAt: db.lastCapturedAt,
              candidateCount: db.battles,
              totalDamage: db.totalDamage,
              battles: [],
              against: [],
              fromDb: true,
            },
          });
        }
      }
    }

    const cached = await readPlayerDamageCache(userId);
    const cachedToday = cached && cached.data?.date === today ? cached : null;
    const cachedHasBattles = !!cachedToday && Array.isArray(cachedToday.data?.battles) && cachedToday.data.battles.length > 0;

    if (!force && cachedHasBattles && cachedToday) {
      if (cachedToday.ageMs >= PLAYER_DAMAGE_FRESH_MS) {
        // Refresh di belakang; respons tetap instan pakai data tersimpan.
        void (async () => {
          try {
            const fresh = await getPlayerDamageToday(userId, { force: true, apiKey });
            if (fresh.battles.length > 0) await writePlayerDamageCache(userId, fresh);
          } catch {
            /* diamkan */
          }
        })();
      }
      return res.json({ success: true, source: 'cache', data: cachedToday.data });
    }
    if (!force && !cachedHasBattles && cachedToday && cachedToday.ageMs < 60_000) {
      return res.json({ success: true, source: 'cache', data: cachedToday.data });
    }

    try {
      const data = await getPlayerDamageToday(userId, { apiKey });
      // Scan tanpa detail battle: kirim total + tandai rincian belum ada.
      // Response tetap memakai bentuk `PlayerDamageToday` yang dikenali UI.
      if (data.battles.length === 0 && cachedToday) {
        return res.json({ success: true, source: 'cache-fallback', data: cachedToday.data });
      }
      if (data.battles.length > 0 || !cachedToday) {
        await writePlayerDamageCache(userId, data);
      }
      res.json({ success: true, source: 'scan', data });
    } catch (err: any) {
      console.error('[Player Damage] Error:', err);
      if (cachedToday) {
        return res.json({ success: true, source: 'cache-stale', data: cachedToday.data });
      }
      res.status(502).json({ success: false, error: 'Gagal scan damage harian' });
    }
  });

  // 2.5 Market BID/OFFER — proxy + username enrichment
  app.get('/api/warera/orders', async (req, res) => {
    try {
      const itemCode = String(req.query.itemCode || '').trim();
      const rawLimit = Number(req.query.limit || 30);
      const limit = Math.max(
        1,
        Math.min(Number.isFinite(rawLimit) ? Math.floor(rawLimit) : 30, 100)
      );

      if (!itemCode) {
        return res.status(400).json({
          error: "Query parameter 'itemCode' is required",
        });
      }

      const data = await callCommunity('tradingOrder.getTopOrders', { itemCode, limit }, 5000);

      const buyOrders = Array.isArray(data?.result?.data?.buyOrders)
        ? data.result.data.buyOrders
        : [];
      const sellOrders = Array.isArray(data?.result?.data?.sellOrders)
        ? data.result.data.sellOrders
        : [];

      const userIds = Array.from(
        new Set(
          [...buyOrders, ...sellOrders]
            .map((o: any) => o?.user)
            .filter(Boolean)
        )
      ) as string[];

      const userCache = await fetchUserLiteThrottled(userIds);

      const enrich = (order: any) => {
        const user = order?.user ? userCache.get(order.user) : undefined;
        return {
          ...order,
          username:
            user?.username ||
            (order?.user ? `${String(order.user).slice(0, 8)}...` : 'Unknown'),
          avatarUrl: user?.avatarUrl || '',
        };
      };

      res.set('Cache-Control', 'public, max-age=5');
      return res.json({
        result: {
          data: {
            buyOrders: buyOrders.map(enrich),
            sellOrders: sellOrders.map(enrich),
          },
        },
      });
    } catch (err: any) {
      console.error('[Orders Proxy]', err);
      return res.status(502).json({
        error: 'Failed to fetch market orders',
        details: err?.message || 'Unknown error',
      });
    }
  });

  // 2.6 Item Offers — realized trading transactions (not pending) with user enrichment
  app.get('/api/market/offers/:itemCode', async (req, res) => {
    try {
      const { itemCode } = req.params;
      const rawLimit = Number(req.query.limit || 500);
      const limit = Math.max(1, Math.min(Number.isFinite(rawLimit) ? Math.floor(rawLimit) : 500, 500));

      if (!itemCode) {
        return res.status(400).json({ error: "itemCode is required" });
      }

      // API membatasi limit per halaman ke 100; ambil sampai 5 halaman.
      const rawTransactions: any[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < 5 && rawTransactions.length < limit; page++) {
        const pageLimit = Math.min(100, limit - rawTransactions.length);
        const data = await callApi2OrCommunity(
          'transaction.getPaginatedTransactions',
          {
            itemCode,
            limit: pageLimit,
            transactionType: 'itemMarket',
            ...(cursor ? { cursor } : {}),
          },
          null,
          6000,
        );
        const items = Array.isArray(data?.result?.data?.items)
          ? data.result.data.items
          : [];
        rawTransactions.push(...items);
        const next = data?.result?.data?.nextCursor;
        if (!next || next === cursor || items.length === 0) break;
        cursor = next;
      }

      const dataSource = 'api2.warera.io';

      if (rawTransactions.length === 0) {
        console.warn(`[Offers] No trades found for ${itemCode} from ${dataSource || 'any source'}`);
        res.set('Cache-Control', 'public, max-age=5');
        return res.json({
          success: true,
          data: [],
          count: 0,
          warning: 'No trades found or API unavailable',
          source: dataSource,
        });
      }

      const userIds = Array.from(
        new Set(
          rawTransactions
            .flatMap((tx: any) => [tx?.buyerId, tx?.sellerId])
            .filter(Boolean)
        )
      ) as string[];

      const userCache = await fetchUserLiteThrottled(userIds);

      const trades = rawTransactions
        .map((tx: any) => {
          const buyerId = typeof tx?.buyerId === 'string' ? tx.buyerId : '';
          const sellerId = typeof tx?.sellerId === 'string' ? tx.sellerId : '';
          const buyer = buyerId ? userCache.get(buyerId) : undefined;
          const seller = sellerId ? userCache.get(sellerId) : undefined;
          const money = Number(tx?.money) || 0;
          const quantity = Number(tx?.quantity) || 0;

          return {
            _id: tx?._id || tx?.id,
            id: tx?._id || tx?.id,
            itemCode: tx?.itemCode || itemCode,
            quantity,
            money,
            price: quantity > 0 ? money / quantity : 0,
            createdAt: tx?.createdAt,
            transactionType: tx?.transactionType || 'itemMarket',
            type: 'buy',
            skills: tx?.item?.skills || tx?.skills || {},
            state: tx?.item?.state ?? tx?.state ?? null,
            maxState: tx?.item?.maxState ?? tx?.maxState ?? null,
            item: tx?.item
              ? {
                  code: tx.item.code,
                  skills: tx.item.skills || {},
                  state: tx.item.state ?? null,
                  maxState: tx.item.maxState ?? null,
                }
              : undefined,
            buyerId,
            sellerId,
            username: buyer?.username || 'Unknown',
            avatarUrl: buyer?.avatarUrl || '',
            usernameSeller: seller?.username || '',
            avatarUrlSeller: seller?.avatarUrl || '',
          };
        })
        .slice(0, limit);

      res.set('Cache-Control', 'public, max-age=5');
      res.json({
        success: true,
        data: trades,
        count: trades.length,
        source: dataSource,
      });
    } catch (err: any) {
      console.error('[Offers Error]', err);
      return res.status(502).json({
        success: false,
        error: 'Failed to fetch offers',
        details: err?.message || 'Unknown error',
      });
    }
  });

  // 3. User Profiles API
  app.get('/api/warera/user-profiles', async (req, res) => {
    const ids = (req.query.ids as string || '').split(',').filter(Boolean);
    try {
      const { batchGetUsers } = await import('./functions/api/_shared/batchUsers');
      const map = await batchGetUsers(ids);
      const users = ids.map((id) => {
        const u = map.get(id);
        return {
          userId: id,
          username: u?.username || id.slice(0, 8),
          avatarUrl: u?.avatarUrl || '',
          country: u?.country || '',
        };
      });
      res.json({ success: true, users });
    } catch (err: any) {
      res.status(502).json({ success: false, error: err.message });
    }
  });

  // 3b. Warera Alternate Proxy
  app.all('/api/warera/:procedure', async (req, res) => {
    const result = await handleWareraProxy({
      procedure: req.params.procedure,
      method: req.method,
      headers: req.headers as Record<string, string>,
      body: req.body,
      queryParams: req.query as Record<string, string>,
    });
    res.status(result.status).json(result.payload);
  });

  // 4. Live Market Stats (warerastats.io)
  app.get('/api/market/stats', async (req, res) => {
    const result = await handleLiveMarketStats();
    res.status(result.status).json(result.payload);
  });

  // 5. Market Items — dari API komunitas (satu-satunya sumber)
  app.get('/api/market/items', async (req, res) => {
    // Cek cache dulu
    const cached = await getCachedMarketData();
    if (cached) {
      return res.json({
        ...cached.data,
        _meta: {
          fetchedAt: cached.fetchedAt,
          source: cached.source,
          cached: true,
          nextRefresh: new Date(new Date(cached.fetchedAt).getTime() + CACHE_TTL_MS).toISOString(),
        }
      });
    }

    // Fetch dari API komunitas
    try {
      const json = await callCommunity('itemTrading.getPrices', {});
      if (!json?.result?.data) {
        throw new Error('Community API returned no price map');
      }

      // Enrich dengan metadata
      const enriched = {
        result: { data: json.result.data },
        _meta: {
          fetchedAt: new Date().toISOString(),
          source: 'api2.warera.io',
          cached: false,
          nextRefresh: new Date(Date.now() + CACHE_TTL_MS).toISOString(),
        }
      };

      // Simpan ke cache
      await setCachedMarketData(json, 'api2.warera.io');

      res.set('Cache-Control', 'public, max-age=30');
      res.status(200).json(enriched);

    } catch (err: any) {
      console.error('[Market Proxy] Community API failed:', err);

      res.status(502).json({
        error: 'Market data currently unavailable',
        _meta: { fetchedAt: new Date().toISOString() },
      });
    }
  });

  // 6. Tracker Prices (dev mirror of tracker/prices.ts — pengganti pulse-snapshot)
  app.get('/api/tracker/prices', async (req, res) => {
    try {
      const json = await callCommunity('itemTrading.getPrices', {}, 6000);
      let data = json?.result?.data;
      if (!data || typeof data !== 'object' || Object.keys(data).length === 0) {
        data = await readMarketPricesFallback();
      }
      if (!data || typeof data !== 'object' || Object.keys(data).length === 0) {
        return res.status(502).json({ success: false, error: 'Community API unavailable' });
      }
      res.set('Cache-Control', 'public, max-age=60');
      res.json({ success: true, data: { prices: data, fetchedAt: new Date().toISOString() } });
    } catch (err: any) {
      console.error('[Tracker Prices Error]', err);
      try {
        const data = await readMarketPricesFallback();
        if (Object.keys(data).length > 0) {
          return res.json({ success: true, data: { prices: data, fetchedAt: new Date().toISOString() } });
        }
      } catch {
        // fallback juga gagal
      }
      res.status(502).json({ success: false, error: 'Gagal mengambil harga pasar' });
    }
  });

  // 6b. Tracker Countries — nav Negara dari tabel Database (countries + alliances).
  // Delta vs snapshot sebelumnya bila tabel country_snapshots ada isinya.
  app.get('/api/tracker/countries', async (req, res) => {
    const sbUrl = DB_CORE_URL;
    const sbKey = DB_CORE_KEY;
    // DB fallback: uses inMemoryStore when SUPABASE_URL / SUPABASE_SERVICE_KEY not set
    try {
      const [countries, alliances, allianceMembers] = await Promise.all([
        sbDev(sbUrl, sbKey, 'countries?select=country_id,name,code,money,tax_income,tax_market,tax_selfwork,orgs,production_bonus,specialized_item,enemy,core_development,average_development,current_development,current_population,active_population,defensive_pacts,alliance_id,ruling_party,country_wealth,country_wealth_rank,captured_at&order=name.asc&limit=250').catch(() => []),
        sbDev(sbUrl, sbKey, 'alliances?select=alliance_id,name,avatar_url,members&limit=100').catch(() => []),
        sbDev(sbUrl, sbKey, 'alliance_members?select=alliance_id,country_id,core_development,average_development,suspended&limit=5000').catch(() => []),
      ]);
      // Snapshot 4 hari terakhir untuk delta (tabel boleh belum ada).
      let snaps: any[] = [];
      try {
        const since = new Date(Date.now() - 4 * 86400000).toISOString();
        snaps = await sbDev(sbUrl, sbKey, `country_snapshots?captured_at=gte.${encodeURIComponent(since)}&select=country_id,captured_at,wealth,current_population,active_population,average_development&order=captured_at.desc&limit=2000`);
      } catch { snaps = []; }
      const byId = new Map<string, any>((countries as any[]).map((c: any) => [c.country_id, c]));
      const alMap = new Map<string, any>((alliances as any[]).map((a: any) => [a.alliance_id, a]));
      const memberRowsByAlliance = new Map<string, any[]>();
      for (const row of Array.isArray(allianceMembers) ? allianceMembers : []) {
        const allianceId = String((row as any)?.alliance_id || '');
        if (!allianceId) continue;
        const list = memberRowsByAlliance.get(allianceId);
        if (list) list.push(row);
        else memberRowsByAlliance.set(allianceId, [row]);
      }
      // Kelompokkan snapshot per tanggal (YYYY-MM-DD). Baseline delta = snapshot
      // terbaru yang lebih lama dari tanggal data countries (bukan selalu days[1]).
      const dayOf = (iso: string) => String(iso).slice(0, 10);
      const days = Array.from(new Set(snaps.map((s: any) => dayOf(s.captured_at)))).sort().reverse();
      const currentDay = (countries as any[])
        .map((c: any) => dayOf(c.captured_at || ''))
        .filter((day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day))
        .sort()
        .reverse()[0] || dayOf(new Date().toISOString());
      const prevDay: string | null = days.find((day: string) => day < currentDay) || null;
      const prevByCountry = new Map<string, any>();
      if (prevDay) {
        for (const s of snaps) {
          if (dayOf(s.captured_at) === prevDay && !prevByCountry.has(s.country_id)) {
            prevByCountry.set(s.country_id, s);
          }
        }
      }
      const num = (v: any) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
      const pct = (cur: number | null, prev: number | null) => {
        if (cur === null || prev === null || prev === 0) return null;
        return ((cur - prev) / Math.abs(prev)) * 100;
      };
      const toRef = (id: any) => ({
        id: String(id),
        name: byId.get(String(id))?.name || null,
        code: byId.get(String(id))?.code || null,
      });
      const out = (countries as any[]).map((c: any) => {
        const allianceId = c.alliance_id ? String(c.alliance_id) : '';
        const ally = allianceId ? alMap.get(allianceId) : null;
        const memberRows = allianceId ? memberRowsByAlliance.get(allianceId) || [] : [];
        const memberIds: string[] = memberRows.length > 0
          ? memberRows.map((row: any) => String(row.country_id))
          : (Array.isArray(ally?.members) ? ally.members.map((m: any) => String(typeof m === 'string' ? m : m?.country || '')) : []);
        const mates = memberIds
          .filter((id: string) => id && id !== c.country_id)
          .map((id: string) => toRef(id));
        const allianceMembersDetailed = memberRows.length > 0
          ? memberRows.map((row: any) => ({
              ...toRef(row.country_id),
              coreDevelopment: num(row.core_development),
              averageDevelopment: num(row.average_development),
              suspended: Boolean(row.suspended),
            }))
          : mates.map((mate: any) => ({ ...mate, coreDevelopment: null, averageDevelopment: null, suspended: false }));
        const pacts: string[] = Array.isArray(c.defensive_pacts) ? c.defensive_pacts.map(String) : [];
        const warsWith: string[] = Array.isArray(c.wars_with) ? c.wars_with.map(String) : [];
        const allies: string[] = Array.isArray(c.allies) ? c.allies.map(String) : [];
        const orgs: string[] = Array.isArray(c.orgs) ? c.orgs.map(String) : [];
        const resources = Array.isArray(c.resources)
          ? c.resources
          : (c.specialized_item ? [{ name: String(c.specialized_item), regions: [] }] : []);
        const rankings = c.rankings && typeof c.rankings === 'object' ? c.rankings : {};
        const income = c.income && typeof c.income === 'object' ? c.income : null;
        const prev = prevByCountry.get(c.country_id) || null;
        // `wealth` = total kekayaan negara (sama dengan metrik country_snapshots).
        // `money` = kas negara, tetap dikirim terpisah.
        const wealth = num(c.country_wealth) ?? num(c.money);
        const dev = num(c.average_development);
        const pop = num(c.current_population);
        const active = num(c.active_population);
        return {
          id: c.country_id,
          name: c.name,
          code: c.code,
          money: num(c.money),
          govType: c.gov_type || null,
          taxIncome: num(c.tax_income),
          taxMarket: num(c.tax_market),
          taxSelf: num(c.tax_selfwork),
          item: c.specialized_item || resources[0]?.name || null,
          resources,
          bonus: num(c.production_bonus),
          dev, coreDev: num(c.core_development), currentDev: num(c.current_development),
          pop, active, wealth,
          wealthRank: c.country_wealth_rank ?? null,
          wealthPerCapita: wealth !== null && pop ? wealth / pop : null,
          alliance: allianceId
            ? {
                id: allianceId,
                name: ally?.name || allianceId,
                avatarUrl: ally?.avatar_url || null,
                scheme: ally?.scheme || c.scheme || null,
                mapAccent: ally?.map_accent || c.map_accent || null,
                leader: ally?.leader || null,
                currentDevelopment: num(ally?.current_development),
                coreDevelopment: num(ally?.core_development),
                averageDevelopment: num(ally?.average_development),
                lootChance: num(ally?.loot_chance),
                developmentPercent: num(ally?.development_percent),
                createdAt: ally?.created_at || null,
                updatedAt: ally?.updated_at || null,
                memberCount: allianceMembersDetailed.length,
                members: allianceMembersDetailed,
              }
            : null,
          mates,
          enemy: c.enemy ? toRef(c.enemy) : null,
          pactCount: pacts.length,
          pacts: pacts.map(toRef),
          warsWith: warsWith.map(toRef),
          allies: allies.map(toRef),
          orgs,
          rankings,
          income,
          unrest: c.unrest || null,
          rulingParty: c.ruling_party || null,
          scheme: c.scheme || null,
          mapAccent: c.map_accent || null,
          nonAggressionUntil: c.non_aggression_until || null,
          updatedAt: c.captured_at || null,
          capturedAt: c.captured_at || null,
          raw: c,
          prev: prev ? {
            wealth: num(prev.wealth), dev: num(prev.average_development),
            pop: num(prev.current_population), active: num(prev.active_population),
          } : null,
          change: prev ? {
            wealth: pct(wealth, num(prev.wealth)), dev: pct(dev, num(prev.average_development)),
            pop: pct(pop, num(prev.current_population)), active: pct(active, num(prev.active_population)),
          } : null,
        };
      });
      res.set('Cache-Control', 'public, max-age=120');
      res.json({ success: true, data: { countries: out, prevDay, fetchedAt: new Date().toISOString() } });
    } catch (err: any) {
      console.error('[Tracker Countries Error]', err);
      res.status(502).json({ success: false, error: 'Gagal mengambil data negara' });
    }
  });

  // 6c. Tracker Country Regions — regions milik 1 negara (untuk drawer nav Negara).
  app.get('/api/tracker/country-regions', async (req, res) => {
    const sbUrl = DB_CORE_URL;
    const sbKey = DB_CORE_KEY;
    const countryId = String(req.query.countryId || '').trim();
    if (!countryId) return res.status(400).json({ success: false, error: 'countryId wajib diisi' });
    const W2 = 'https://api2.warera.io/trpc';
    const trpc = async (proc: string, body: any) => {
      try {
        const r = await fetch(`${W2}/${proc}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(body),
        });
        if (!r.ok) return null;
        const j: any = await r.json();
        return j?.result?.data || j?.data || null;
      } catch {
        return null;
      }
    };
    const num = (v: any) => (Number.isFinite(Number(v)) ? Number(v) : null);
    const normalizeLiveRegion = (r: any) => {
      const upgrades = r?.upgradesV2?.upgrades || {};
      return {
        region_id: String(r?._id || r?.id || ''),
        code: r?.code ?? null,
        name: r?.name ?? null,
        country_id: r?.country ?? null,
        country_code: r?.countryCode ?? null,
        development: num(r?.development),
        base_development: num(r?.baseDevelopment),
        deposit_type: r?.strategicResource ?? null,
        deposit_bonus_percent: null,
        current_population: num(r?.currentPopulation) ?? 0,
        population: num(r?.population) ?? 0,
        residents: num(r?.residents) ?? 0,
        company_count: num(r?.companyCount) ?? 0,
        employee_count: num(r?.employeeCount) ?? 0,
        lvl_base: num(upgrades?.base?.level) ?? 0,
        lvl_bunker: num(upgrades?.bunker?.level) ?? 0,
        lvl_pacification_center: num(upgrades?.pacificationCenter?.level) ?? 0,
        has_active_battle: Boolean(r?.hasActiveBattle),
        main_city: r?.mainCity ?? null,
        biome: r?.biome ?? null,
        climate: r?.climate ?? null,
        resistance: num(r?.resistance),
        resistance_max: num(r?.resistanceMax),
        is_capital: Boolean(r?.isCapital),
        is_linked_to_capital: Boolean(r?.isLinkedToCapital),
        income: r?.income ?? null,
        last_ownership_change_at: r?.dates?.lastOwnershipChangeAt ?? null,
        raw: r,
      };
    };
    try {
      const [dbRegions, liveMap, countryRows] = await Promise.all([
        sbDev(sbUrl, sbKey, `regions?country_id=eq.${encodeURIComponent(countryId)}&select=region_id,code,name,development,base_development,deposit_type,deposit_bonus_percent,current_population,lvl_base,lvl_bunker,lvl_pacification_center,has_active_battle&order=development.desc&limit=200`).catch(() => []),
        trpc('region.getRegionsObject', {}),
        sbDev(sbUrl, sbKey, `countries?country_id=eq.${encodeURIComponent(countryId)}&select=alliance_id,ruling_party`).catch(() => []),
      ]);
      const map: Record<string, any> = liveMap && typeof liveMap === 'object' ? liveMap : {};

      let regions: any[] = Array.isArray(dbRegions) ? dbRegions : [];
      if (regions.length === 0) {
        regions = Object.values(map)
          .filter((r: any) => String(r?.country || '') === countryId)
          .map(normalizeLiveRegion)
          .sort((a: any, b: any) => (Number(b.development) || 0) - (Number(a.development) || 0));
      } else {
        regions = regions.map((row: any) => {
          if (row?.income) return row;
          const live = map[String(row?.region_id || '')];
          return live?.income ? { ...row, income: live.income } : row;
        });
      }

      const sr = await trpc('country.getStrategicResourceBonuses', { countryId });
      const resources = Object.entries(sr?.regionIds || {})
        .map(([name, ids]) => ({
          name,
          regions: (Array.isArray(ids) ? ids : []).map((id: string) => ({
            id,
            name: map[id]?.name || map[id]?.code || null,
          })),
        }))
        .filter((r) => r.regions.length > 0)
        .sort((a, b) => a.name.localeCompare(b.name));

      const info: any = Array.isArray(countryRows) ? countryRows[0] : null;

      let alliance: any = null;
      if (info?.alliance_id) {
        const a = await trpc('alliance.getById', { allianceId: info.alliance_id });
        if (a) {
          const members = Array.isArray(a.memberCountries)
            ? a.memberCountries.map((m: any) => ({
                id: String(m.country || ''),
                coreDevelopment: Number(m.coreDevelopment) || null,
                averageDevelopment: Number(m.averageDevelopment) || null,
                suspended: Boolean(m.suspended),
              }))
            : [];
          const devs = members.map((m: any) => Number(m.averageDevelopment)).filter((n: number) => Number.isFinite(n) && n > 0);
          alliance = {
            id: String(a._id || info.alliance_id),
            name: String(a.name || ''),
            scheme: a.scheme || null,
            mapAccent: a.mapAccent || null,
            leader: a.leader || null,
            memberCount: members.length,
            averageDevelopment: devs.length ? devs.reduce((x: number, y: number) => x + y, 0) / devs.length : null,
            coreDevelopment: devs.length ? devs.reduce((x: number, y: number) => x + y, 0) : null,
            members,
            createdAt: a.createdAt || null,
            updatedAt: a.updatedAt || null,
            bonuses: null,
          };
          const bonuses = await trpc('alliance.getStrategicResourceBonuses', { allianceId: alliance.id });
          if (bonuses) alliance = { ...alliance, bonuses };
          if (alliance.leader) {
            const { batchGetUsers } = await import('./functions/api/_shared/batchUsers');
            const people = await batchGetUsers([alliance.leader]).catch(() => new Map());
            alliance.leaderName = (people as any).get?.(alliance.leader)?.username || null;
          }
        }
      }

      let rulingParty: any = null;
      if (info?.ruling_party) {
        const p = await trpc('party.getById', { partyId: info.ruling_party });
        if (p) {
          const congressList: string[] = Array.isArray(p.congressList) ? p.congressList.map(String) : [];
          const ids = [p.leader, ...congressList].filter(Boolean) as string[];
          const { batchGetUsers } = await import('./functions/api/_shared/batchUsers');
          const people = ids.length ? await batchGetUsers(ids).catch(() => new Map()) : new Map();
          rulingParty = {
            id: String(p._id || info.ruling_party),
            name: String(p.name || ''),
            description: p.description || null,
            avatarUrl: p.avatarUrl || null,
            leader: p.leader || null,
            leaderName: p.leader ? ((people as any).get?.(p.leader)?.username || null) : null,
            region: p.region || null,
            congressList,
            congressListUpdatedAt: p.congressListUpdatedAt || null,
            memberCount: Array.isArray(p.members) ? p.members.length : null,
            congress: congressList.map((id: string) => ({ id, name: (people as any).get?.(id)?.username || null })),
          };
        }
      }

      const diplomacy = await trpc('countryDiplomacy.getByCountry', { countryId });
      const cDetail = await trpc('country.getCountryById', { countryId });
      const nonAggressionUntil = cDetail?.nonAggressionUntil || {};
      const country = cDetail
        ? {
            name: cDetail.name ?? null,
            code: cDetail.code ?? null,
            money: cDetail.money ?? null,
            govType: cDetail.govType ?? null,
            taxes: cDetail.taxes ?? null,
            income: cDetail.income ?? null,
            rankings: cDetail.rankings ?? null,
            orgs: Array.isArray(cDetail.orgs) ? cDetail.orgs : null,
            strategicResources: cDetail.strategicResources ?? null,
            unrest: cDetail.unrest ?? null,
            coreDevelopment: cDetail.coreDevelopment ?? null,
            averageDevelopment: cDetail.averageDevelopment ?? null,
            currentDevelopment: cDetail.currentDevelopment ?? null,
            currentPopulation: cDetail.currentPopulation ?? null,
            allianceId: cDetail.allianceId ?? null,
            rulingParty: cDetail.rulingParty ?? null,
            defensivePacts: Array.isArray(cDetail.defensivePacts) ? cDetail.defensivePacts.map(String) : null,
            warsWith: Array.isArray(cDetail.warsWith) ? cDetail.warsWith.map(String) : null,
            nonAggressionUntil: cDetail.nonAggressionUntil ?? {},
            updatedAt: cDetail.updatedAt ?? null,
          }
        : null;

      res.set('Cache-Control', 'public, max-age=120');
      res.json({ success: true, data: { countryId, country, regions, resources, alliance, rulingParty, diplomacy, nonAggressionUntil } });
    } catch (err: any) {
      console.error('[Tracker Country Regions Error]', err);
      res.status(502).json({ success: false, error: 'Gagal mengambil region negara' });
    }
  });

  // 6c-2. Tracker Country Refresh — tarik live lalu simpan ke tabel countries (CORE).
  app.get('/api/tracker/country-refresh', async (req, res) => {
    const sbUrl = DB_CORE_URL;
    const sbKey = DB_CORE_KEY;
    const countryId = String(req.query.countryId || '').trim();
    if (!countryId) return res.status(400).json({ success: false, error: 'countryId wajib diisi' });
    try {
      const r = await fetch('https://api2.warera.io/trpc/country.getCountryById', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ countryId }),
      });
      if (!r.ok) return res.status(502).json({ success: false, error: `API game ${r.status}` });
      const j: any = await r.json();
      const c = j?.result?.data || j?.data;
      if (!c) return res.status(404).json({ success: false, error: 'Negara tidak ditemukan' });
      const num = (v: any) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
      const nowIso = new Date().toISOString();
      const rankings = c.rankings || {};
      const wealth = num(rankings?.countryWealth?.value) ?? num(c.money);
      const activePop = num(rankings?.countryActivePopulation?.value);
      await sbDevUpsert(sbUrl, sbKey, 'countries', [{
        country_id: countryId,
        name: String(c.name || ''),
        code: c.code ?? null,
        money: num(c.money) ?? 0,
        gov_type: c.govType ?? '-',
        current_population: Math.trunc(num(c.currentPopulation) ?? 0),
        active_population: Math.trunc(activePop ?? 0),
        core_development: num(c.coreDevelopment) ?? 0,
        average_development: num(c.averageDevelopment) ?? 0,
        current_development: num(c.currentDevelopment) ?? 0,
        income_tax: num(c.income?.employeeIncomeTax) ?? num(c.taxes?.income) ?? 0,
        market_tax: num(c.taxes?.market) ?? 0,
        manager_tax: num(c.income?.managerIncomeTax) ?? num(c.taxes?.manager) ?? 0,
        total_income: num(c.income?.total) ?? 0,
        tax_income: num(c.taxes?.income) ?? 0,
        tax_market: num(c.taxes?.market) ?? 0,
        tax_selfwork: num(c.taxes?.selfwork) ?? num(c.taxes?.selfWork) ?? 0,
        country_wealth: wealth,
        country_wealth_rank: num(rankings?.countryWealth?.rank),
        damage_value: num(rankings?.countryDamages?.value) ?? 0,
        damage_rank: num(rankings?.countryDamages?.rank) ?? 0,
        active_pop_value: Math.trunc(activePop ?? 0),
        active_pop_rank: num(rankings?.countryActivePopulation?.rank) ?? 0,
        defensive_pacts: Array.isArray(c.defensivePacts) ? c.defensivePacts.map(String) : [],
        alliance_id: c.allianceId ? String(c.allianceId) : null,
        ruling_party: c.rulingParty ? String(c.rulingParty) : null,
        updated_at: nowIso,
        captured_at: nowIso,
      }], 'country_id', true);
      res.json({ success: true, data: { countryId, savedAt: nowIso } });
    } catch (err: any) {
      console.error('[Tracker Country Refresh Error]', err);
      res.status(502).json({ success: false, error: 'Gagal refresh negara' });
    }
  });

  // 6d. Tracker Wealth History — histori wealth akun (untuk badge delta di tab Akun).
  app.get('/api/tracker/wealth-history', async (req, res) => {
    const sbUrl = DB_CORE_URL;
    const sbKey = DB_CORE_KEY;
    // DB fallback: uses inMemoryStore when SUPABASE_URL / SUPABASE_SERVICE_KEY not set
    const userId = String(req.query.userId || '').trim();
    if (!userId) return res.status(400).json({ success: false, error: 'userId wajib diisi' });
    try {
      const rows = await sbDev(sbUrl, sbKey, `wealth_snapshots?user_id=eq.${encodeURIComponent(userId)}&select=captured_at,total,money,companies,items,equipments,weapons&order=captured_at.desc&limit=30`).catch(() => []);
      res.set('Cache-Control', 'public, max-age=120');
      res.json({ success: true, data: { userId, snapshots: rows } });
    } catch (err: any) {
      console.error('[Tracker Wealth History Error]', err);
      res.status(502).json({ success: false, error: 'Gagal mengambil histori wealth' });
    }
  });

  // 6e. Tracker Wealth Snapshot — simpan 1 row/hari per user (upsert by tanggal UTC).
  app.post('/api/tracker/wealth-snapshot', async (req, res) => {
    const sbUrl = DB_CORE_URL;
    const sbKey = DB_CORE_KEY;
    // DB fallback: uses inMemoryStore when SUPABASE_URL / SUPABASE_SERVICE_KEY not set
    const userId = String(req.body?.userId || '').trim();
    const w = req.body?.wealth || {};
    if (!userId) return res.status(400).json({ success: false, error: 'userId wajib diisi' });
    const num = (v: any) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
    if (num(w.total) === null && num(w.money) === null) {
      return res.status(400).json({ success: false, error: 'wealth kosong' });
    }
    try {
      const dayStart = new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z';
      await sbDevUpsert(sbUrl, sbKey, 'wealth_snapshots', [{
        user_id: userId,
        captured_at: dayStart,
        total: num(w.total), money: num(w.money), companies: num(w.companies),
        items: num(w.items), equipments: num(w.equipments), weapons: num(w.weapons),
      }], 'user_id,captured_at', true);
      // Retensi 30 hari per user.
      await fetch(`${sbUrl}/rest/v1/wealth_snapshots?user_id=eq.${encodeURIComponent(userId)}&captured_at=lt.${encodeURIComponent(new Date(Date.now() - 30 * 86400000).toISOString())}`, {
        method: 'DELETE',
        headers: { apikey: sbKey, Authorization: `Bearer ${sbKey}` },
      }).catch(() => null);
      res.json({ success: true, data: { userId, capturedAt: dayStart } });
    } catch (err: any) {
      console.error('[Tracker Wealth Snapshot Error]', err);
      res.status(502).json({ success: false, error: 'Gagal menyimpan snapshot wealth' });
    }
  });

  // 6f. Contract baseline — baca hasil worker (live battle saja).
  app.get('/api/tracker/contract-baseline', async (req, res) => {
    const battleId = String(req.query.battleId || '').trim();
    const roundId = String(req.query.roundId || '').trim();
    if (!battleId) return res.status(400).json({ success: false, error: 'battleId wajib diisi' });
    const store = devContractStore();
    try {
      const eq = `battle_id=eq.${encodeURIComponent(battleId)}`;
      const roundFilter = roundId ? `&round_id=eq.${encodeURIComponent(roundId)}` : '';
      const [baselineRows, chainRows, metaRows] = await Promise.all([
        store.select(CONTRACT_BASELINE_TABLE, `${eq}${roundFilter}&select=*&limit=5000`),
        store.select(CONTRACT_CHAIN_TABLE, `${eq}${roundFilter}&select=*&limit=5000`),
        store.select(CONTRACT_META_TABLE, `${eq}&select=*&limit=1`),
      ]);
      const snapshot = parseSnapshot(baselineRows, chainRows, metaRows);
      const baselines: Record<string, number> = {};
      const sources: Record<string, string> = {};
      for (const r of Object.values(snapshot.baselines)) {
        baselines[r.auction_id] = r.baseline_value;
        sources[r.auction_id] = r.source;
      }
      const chains: Record<string, number> = {};
      for (const r of Object.values(snapshot.chains)) chains[`${r.side}:${r.mu_id}`] = r.value;
      const meta = snapshot.meta[battleId] || null;
      res.json({
        success: true,
        data: {
          baselines,
          sources,
          chains,
          meta: meta ? { firstSeenAt: meta.first_seen_at, lastSeenAt: meta.last_seen_at } : null,
        },
      });
    } catch (err: any) {
      console.error('[Tracker Contract Baseline GET Error]', err);
      res.status(502).json({ success: false, error: 'Gagal membaca baseline kontrak' });
    }
  });

  app.post('/api/tracker/contract-baseline', async (req, res) => {
    const store = devContractStore();
    try {
      const body: any = req.body || {};
      const battleId = String(body.battleId || '').trim();
      if (!battleId) return res.status(400).json({ success: false, error: 'battleId wajib diisi' });

      if (body.action === 'cleanup') {
        const result = await cleanupInactiveBaseline(battleId, {
          batch: (calls) => batchApi2(calls, getOwnerToken(process.env)),
          store,
        });
        return res.json({ success: true, ...result });
      }

      const roundId = String(body.roundId || '').trim();
      if (!roundId) return res.status(400).json({ success: false, error: 'roundId wajib diisi' });
      const nowIso = new Date().toISOString();
      const eq = `battle_id=eq.${encodeURIComponent(battleId)}&round_id=eq.${encodeURIComponent(roundId)}`;
      const [existingBaselines, existingChains, existingMeta] = await Promise.all([
        store.select(CONTRACT_BASELINE_TABLE, `${eq}&select=*&limit=5000`),
        store.select(CONTRACT_CHAIN_TABLE, `${eq}&select=*&limit=5000`),
        store.select(CONTRACT_META_TABLE, `battle_id=eq.${encodeURIComponent(battleId)}&select=*&limit=1`),
      ]);
      const locked = new Set(existingBaselines.filter((r: any) => r?.source === 'chain').map((r: any) => String(r?.auction_id || '')));
      const baselineByAuction = new Map(existingBaselines.map((r: any) => [String(r?.auction_id || ''), r]));
      const chainByMu = new Map(existingChains.map((r: any) => [`${r?.side}:${r?.mu_id}`, r]));
      const num = (v: any): number | null => {
        const n = Number(v);
        return Number.isFinite(n) ? n : null;
      };

      const baselineRows: any[] = [];
      for (const raw of Array.isArray(body.baselines) ? body.baselines : []) {
        const auctionId = String(raw?.auctionId || '').trim();
        const muId = String(raw?.muId || '').trim();
        const side = String(raw?.side || '');
        const value = num(raw?.value);
        if (!auctionId || !muId || (side !== 'attacker' && side !== 'defender') || value === null) continue;
        if (locked.has(auctionId)) continue;
        const source = raw?.source === 'chain' ? 'chain' : 'poll';
        const prev = baselineByAuction.get(auctionId);
        if (prev && Number(prev.baseline_value) === value && prev.source === source) continue;
        baselineRows.push({
          battle_id: battleId, round_id: roundId, auction_id: auctionId,
          side, mu_id: muId, baseline_value: value, source, captured_at: nowIso,
        });
      }
      if (baselineRows.length) {
        await store.upsert(CONTRACT_BASELINE_TABLE, baselineRows, 'battle_id,round_id,auction_id');
      }

      const chainRows: any[] = [];
      for (const raw of Array.isArray(body.chains) ? body.chains : []) {
        const muId = String(raw?.muId || '').trim();
        const side = String(raw?.side || '');
        const value = num(raw?.value);
        if (!muId || (side !== 'attacker' && side !== 'defender') || value === null) continue;
        const prev = chainByMu.get(`${side}:${muId}`);
        if (prev && Number(prev.value) === value) continue;
        chainRows.push({
          battle_id: battleId, round_id: roundId, side, mu_id: muId, value, captured_at: nowIso,
        });
      }
      if (chainRows.length) {
        await store.upsert(CONTRACT_CHAIN_TABLE, chainRows, 'battle_id,round_id,side,mu_id');
      }

      if (body.meta) {
        const prev = existingMeta[0] as any;
        await store.upsert(CONTRACT_META_TABLE, [{
          battle_id: battleId,
          first_seen_at: prev?.first_seen_at || String(body.meta.firstSeenAt || nowIso),
          last_seen_at: nowIso,
          worker_run_at: prev?.worker_run_at || null,
        }], 'battle_id');
      }
      res.json({ success: true, saved: { baselines: baselineRows.length, chains: chainRows.length } });
    } catch (err: any) {
      console.error('[Tracker Contract Baseline POST Error]', err);
      res.status(502).json({ success: false, error: 'Gagal menyimpan baseline kontrak' });
    }
  });

  // Worker manual parity dengan Pages Function (cron pakai endpoint CF).
  app.get('/api/tracker/contract-baseline-ingest', async (req, res) => {
    try {
      const result = await runContractBaselineWorker(
        {
          batch: (calls) => batchApi2(calls, getOwnerToken(process.env)),
          store: devContractStore(),
          nowIso: () => new Date().toISOString(),
        },
        { skipRecentMs: String(req.query.force || '') === '1' ? 0 : 10_000 },
      );
      res.json(result);
    } catch (err: any) {
      console.error('[Tracker Contract Baseline Ingest Error]', err);
      res.status(502).json({ success: false, error: err?.message || 'Gagal menjalankan worker baseline' });
    }
  });

  // 7a. Realmarijn series — fallback candle dari API komunitas
  app.get('/api/markt/series/:item', async (req, res) => {
    const { item } = req.params;
    const days = req.query.days || 7;
    try {
      const response = await fetch(
        `https://api2.warera.io/api/markt/items/${encodeURIComponent(item)}/series.json?days=${encodeURIComponent(String(days))}`,
        { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; EraPlanner/1.0)' } }
      );
      if (!response.ok) {
        return res.status(response.status).json({
          success: false,
          error: 'Failed to fetch series data',
        });
      }
      const data = await response.json();
      res.set('Cache-Control', 'public, max-age=60');
      res.json(data);
    } catch (err: any) {
      console.error('[Realmarijn Series Error]', err);
      res.status(502).json({ success: false, error: 'Realmarijn series unavailable' });
    }
  });

  // 7b. Pulse Live Transactions — DIHAPUS (sumber community API via /api/market/offers)

  // 8. Stats per Item / Orderbook — dibangun dari API komunitas
  app.get('/api/stats/item/:item', async (req, res) => {
    const { item } = req.params;
    try {
      const data = await callCommunity('tradingOrder.getTopOrders', { itemCode: item, limit: 100 }, 6000);
      const orderData = data?.result?.data;

      if (!orderData) {
        return res.status(502).json({ success: false, error: 'Community API returned no order book' });
      }

      const aggregateLevels = (orders: any[]) => {
        const map = new Map<number, number>();
        for (const o of orders || []) {
          const price = Number(o?.price);
          const qty = Number(o?.quantity);
          if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(qty)) continue;
          map.set(price, (map.get(price) || 0) + qty);
        }
        return Array.from(map.entries())
          .map(([price, quantity]) => ({ price, quantity }))
          .sort((a, b) => a.price - b.price);
      };

      const payload = {
        success: true,
        data: {
          orderbook: {
            buy: aggregateLevels(orderData.buyOrders),
            sell: aggregateLevels(orderData.sellOrders),
          },
        },
      };
      res.set('Cache-Control', 'public, max-age=30');
      res.json(payload);
    } catch (err: any) {
      console.error('[Stats Error]', err);
      res.status(502).json({ success: false, error: 'Community API unavailable' });
    }
  });

  app.get('/api/tracker/income-taxes', async (req, res) => {
    const sbUrl = DB_CORE_URL;
    const sbKey = DB_CORE_KEY;
    try {
      const data = await sbDev(sbUrl, sbKey, 'wage_tax?select=*');
      res.json({ success: true, data });
    } catch {
      res.json({ success: true, data: [] });
    }
  });

  // 2.4.11 State Wage Tax
  app.get('/api/tracker/state-wage-tax', async (req, res) => {
    const countryId = String(req.query.countryId || '6813b6d546e731854c7ac829');
    const sbUrl = DB_CORE_URL;
    const sbKey = DB_CORE_KEY;

    let taxIncome = 0;
    let taxManager = 0;
    let taxRateSource = 'db';
    try {
      const countryRes = await callApi2OrCommunity('country.getCountryById', { countryId }, null, 8000);
      const countryData = countryRes?.result?.data ?? countryRes?.data ?? countryRes;
      if (countryData) {
        const empTax = countryData?.income?.employeeIncomeTax;
        const mgrTax = countryData?.income?.managerIncomeTax;
        if (typeof empTax === 'number') {
          taxIncome = empTax / 100;
          taxManager = typeof mgrTax === 'number' ? mgrTax / 100 : taxIncome;
          taxRateSource = 'api-income';
        } else if (countryData?.taxes?.income != null) {
          taxIncome = Number(countryData.taxes.income) / 100;
          taxManager = taxIncome;
          taxRateSource = 'api-taxes';
        }
      }
    } catch {
      /* fallback */
    }

    let wageBase = 0;
    let foreignWage = 0;
    let foreignCount = 0;
    let factoriesCount = 0;
    let daysCollected = 0;

    if (sbUrl && sbKey) {
      try {
        const rpcRes = await fetch(`${sbUrl}/rest/v1/rpc/state_wage_tax_summary`, {
          method: 'POST',
          headers: { apikey: sbKey, Authorization: `Bearer ${sbKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ p_country: countryId }),
        });
        if (rpcRes.ok) {
          const rows: any[] = await rpcRes.json();
          const s = rows[0] || {};
          wageBase = Number(s.wage_base) || 0;
          foreignWage = Number(s.foreign_wage) || 0;
          foreignCount = Number(s.foreign_count) || 0;
          factoriesCount = Number(s.factories_count) || 0;
          daysCollected = Number(s.days_collected) || 0;
        }
      } catch {
        /* fallback to estimates */
      }
    }

    const incomeTaxEstimate = wageBase * 0.7 * taxIncome;
    const foreignEstimate = (foreignWage || wageBase * 0.3) * taxIncome;
    const managerEstimate = wageBase * 0.2 * taxManager; // Asumsi porsi manajer

    res.json({
      success: true,
      data: {
        countryId,
        incomeTaxes: {
          estimate: Math.round(incomeTaxEstimate),
          actual: null,
          wageBase: Math.round(wageBase),
          rate: Math.round(taxIncome * 1000) / 10,
          rateSource: taxRateSource,
        },
        foreignCitizenWork: {
          estimate: Math.round(foreignEstimate),
          actual: null,
          workers: foreignCount,
        },
        managerIncomeTaxes: {
          estimate: Math.round(managerEstimate),
          actual: null,
          rate: Math.round(taxManager * 1000) / 10,
        },
        coverage: {
          factoriesCount,
          daysCollected,
          firstDate: '2026-10-01',
        },
        updatedAt: new Date().toISOString(),
      },
    });
  });

  // 17. Ammo usage (harian)
  app.get('/api/tracker/usage', async (req: any, res: any) => {
    const item = String(req.query?.item || '').trim();
    const limit = Math.min(Math.max(Number(req.query?.limit) || 7, 1), 30);
    try {
      const sbUrl = DB_CORE_URL;
      const sbKey = DB_CORE_KEY;
      let path = `ammo_usage_daily?order=date_utc.desc&limit=${item ? limit : 20}`;
      if (item) {
        path = `ammo_usage_daily?ammo=eq.${encodeURIComponent(item)}&order=date_utc.desc&limit=${limit}`;
      }
      const rows = await sbDev(sbUrl, sbKey, path).catch(() => []);
      return res.json({ success: true, data: Array.isArray(rows) ? rows : [] });
    } catch (e: any) {
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });

  // 18. Market signal (food+ammo)
  app.get('/api/tracker/market-signal', async (req: any, res: any) => {
    const item = String(req.query?.item || '').trim();
    try {
      const sbUrl = DB_CORE_URL;
      const sbKey = DB_CORE_KEY;
      const path = item
        ? `market_signal_daily?item_code=eq.${encodeURIComponent(item)}&order=date_utc.desc,updated_at.desc&limit=1`
        : `market_signal_daily?order=date_utc.desc,updated_at.desc&limit=20`;
      const rows = await sbDev(sbUrl, sbKey, path).catch(() => []);
      return res.json({ success: true, data: Array.isArray(rows) ? rows : [] });
    } catch (e: any) {
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });

  // 19. Active battles (shared cache untuk Discord /battle)
  app.get('/api/tracker/active-battles', async (req: any, res: any) => {
    const limit = Math.min(Math.max(Number(req.query?.limit) || 10, 1), 20);
    const offset = Math.max(Number(req.query?.offset) || 0, 0);
    const num = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
    const prettifyRegion = (code: string): string => {
      if (!code) return '';
      const parts = code.split('-');
      const rest = /^[a-z]{2}$/.test(parts[0] || '') ? parts.slice(1) : parts;
      return rest.filter(Boolean).map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(' ');
    };
    const idOf = (v: unknown): string => {
      if (typeof v === 'string') return v.trim();
      if (v && typeof v === 'object') {
        const o = v as any;
        return String(o._id || o.id || o.countryId || o.code || '').trim();
      }
      return '';
    };

    try {
      const sbUrl = DB_CORE_URL;
      const sbKey = DB_CORE_KEY;
      let rows: any[] = [];
      let usedView = false;
      try {
        rows = await sbDev(sbUrl, sbKey, 'v_battle_active?select=*&order=fetched_at.desc&limit=200');
        usedView = Array.isArray(rows);
      } catch {
        usedView = false;
      }

      // Fallback legacy kalau view belum ada.
      if (!usedView) {
        const todayUtc = new Date().toISOString().slice(0, 10);
        const [cacheRows, damageRows, countryRows, liveRows, roundRows, regionRows] = await Promise.all([
          sbDev(sbUrl, sbKey, 'active_battles_cache?select=battle_id,battle_data,fetched_at&order=fetched_at.desc&limit=200').catch(() => []),
          sbDev(sbUrl, sbKey, `battle_daily_stats?date_utc=eq.${todayUtc}&select=battle_id,total_damage`).catch(() => []),
          sbDev(sbUrl, sbKey, 'countries?select=country_id,name,code&limit=250').catch(() => []),
          sbDev(sbUrl, sbKey, 'battle_live_round?select=battle_id,round_id,round_number,attacker_damages,defender_damages,attacker_points,defender_points,fetched_at&limit=200').catch(() => []),
          sbDev(sbUrl, sbKey, 'battle_round_damage?select=battle_id,round_id,side,damage_total&limit=5000').catch(() => []),
          sbDev(sbUrl, sbKey, 'regions?select=region_id,name,region_name,code&limit=1000').catch(() => []),
        ]);
        const damageMap = new Map<string, number>();
        for (const r of (Array.isArray(damageRows) ? damageRows : []) as any[]) {
          const id = String(r?.battle_id || '').trim();
          if (id) damageMap.set(id, num(r?.total_damage));
        }
        const countryMap = new Map<string, { name?: string; code?: string }>();
        for (const r of (Array.isArray(countryRows) ? countryRows : []) as any[]) {
          const id = String(r?.country_id || '').trim();
          if (id) countryMap.set(id, { name: r?.name ? String(r.name) : '', code: r?.code ? String(r.code) : '' });
        }
        const regionMap = new Map<string, { name?: string; code?: string }>();
        for (const r of (Array.isArray(regionRows) ? regionRows : []) as any[]) {
          const id = String(r?.region_id || '').trim();
          if (id) regionMap.set(id, { name: String(r?.name || r?.region_name || ''), code: String(r?.code || '') });
        }
        const liveMap = new Map<string, any>();
        for (const r of (Array.isArray(liveRows) ? liveRows : []) as any[]) {
          const id = String(r?.battle_id || '').trim();
          if (id) liveMap.set(id, r);
        }
        const roundDamageMap = new Map<string, Map<number, { attacker: number; defender: number }>>();
        for (const row of (Array.isArray(roundRows) ? roundRows : []) as any[]) {
          const bid = String(row?.battle_id || '').trim();
          const roundNo = num(row?.round_id);
          if (!bid || roundNo <= 0) continue;
          let byRound = roundDamageMap.get(bid);
          if (!byRound) { byRound = new Map(); roundDamageMap.set(bid, byRound); }
          const cur = byRound.get(roundNo) || { attacker: 0, defender: 0 };
          if (String(row?.side) === 'attacker') cur.attacker = num(row?.damage_total);
          else if (String(row?.side) === 'defender') cur.defender = num(row?.damage_total);
          byRound.set(roundNo, cur);
        }
        rows = ((Array.isArray(cacheRows) ? cacheRows : []) as any[]).map((r) => {
          const b = (r?.battle_data && typeof r.battle_data === 'object') ? r.battle_data : {};
          const id = String(r?.battle_id || b?._id || b?.id || '').trim();
          if (!id) return null;
          const attacker = b?.attacker || {};
          const defender = b?.defender || {};
          const regionId = String(attacker?.region || b?.region || defender?.region || '').trim();
          const reg = regionMap.get(regionId);
          const live = liveMap.get(id);
          const liveRoundFallback = Array.isArray(b?.roundIds) ? b.roundIds.length : 0;
          const liveRoundNo = (live ? num(live?.round_number) : 0) || liveRoundFallback;
          const byRound = roundDamageMap.get(id) || new Map<number, { attacker: number; defender: number }>();
          if (Array.isArray(b?.roundHistory)) {
            b.roundHistory.forEach((rh: any, i: number) => {
              const rNo = i + 1;
              const cur = byRound.get(rNo) || { attacker: 0, defender: 0 };
              cur.attacker = num(rh?.attackerDamages ?? rh?.attacker_damages);
              cur.defender = num(rh?.defenderDamages ?? rh?.defender_damages);
              byRound.set(rNo, cur);
            });
          }
          if (live && liveRoundNo > 0) {
            const cur = byRound.get(liveRoundNo) || { attacker: 0, defender: 0 };
            cur.attacker = num(live?.attacker_damages);
            cur.defender = num(live?.defender_damages);
            byRound.set(liveRoundNo, cur);
          }
          const roundDamage = Array.from(byRound.entries())
            .filter(([roundNo, d]) => roundNo > 0 && (d.attacker > 0 || d.defender > 0 || roundNo === liveRoundNo))
            .sort((a, b) => a[0] - b[0])
            .map(([number, d]) => ({ number, attackerDamage: d.attacker, defenderDamage: d.defender }));
          const ac = countryMap.get(idOf(attacker?.country));
          const dc = countryMap.get(idOf(defender?.country));
          return {
            battle_id: id,
            fetched_at: String(r?.fetched_at || ''),
            battle_data: b,
            region_name: String(reg?.name || reg?.code || ''),
            attacker_name: ac?.name || (attacker?.country?.name || ''),
            attacker_code: ac?.code || (attacker?.country?.code || ''),
            defender_name: dc?.name || (defender?.country?.name || ''),
            defender_code: dc?.code || (defender?.country?.code || ''),
            live_round_id: live?.round_id || '',
            live_round_number: live?.round_number || 0,
            live_attacker_damage: live?.attacker_damages || 0,
            live_defender_damage: live?.defender_damages || 0,
            live_attacker_points: live?.attacker_points || 0,
            live_defender_points: live?.defender_points || 0,
            live_fetched_at: live?.fetched_at || '',
            total_damage: Math.max(damageMap.get(id) ?? 0, num(attacker?.damages) + num(defender?.damages)),
            round_damage: roundDamage,
          };
        }).filter(Boolean);
      }

      const allItems = ((Array.isArray(rows) ? rows : []) as any[])
        .map((r) => {
          const b = (r?.battle_data && typeof r.battle_data === 'object') ? r.battle_data : {};
          const id = String(r?.battle_id || b?._id || b?.id || '').trim();
          if (!id) return null;
          const attacker = b?.attacker || {};
          const defender = b?.defender || {};
          const regionId = String(attacker?.region || b?.region || defender?.region || '').trim();
          const liveRoundNo = num(r?.live_round_number) || (Array.isArray(b?.roundIds) ? b.roundIds.length : 0);
          const roundDamage = Array.isArray(r?.round_damage) ? r.round_damage : [];
          const totalDamage = Math.max(num(r?.total_damage), num(attacker?.damages) + num(defender?.damages));
          return {
            id,
            type: String(b?.type || 'war'),
            isActive: b?.isActive !== false,
            regionId,
            region: prettifyRegion(String(r?.region_name || '')),
            attacker: {
              id: idOf(attacker?.country),
              name: String(r?.attacker_name || attacker?.country?.name || idOf(attacker?.country).slice(0, 8) || '-'),
              code: String(r?.attacker_code || attacker?.country?.code || ''),
              won: num(attacker?.wonRoundsCount),
              hits: num(attacker?.hitCount),
            },
            defender: {
              id: idOf(defender?.country),
              name: String(r?.defender_name || defender?.country?.name || idOf(defender?.country).slice(0, 8) || '-'),
              code: String(r?.defender_code || defender?.country?.code || ''),
              won: num(defender?.wonRoundsCount),
              hits: num(defender?.hitCount),
            },
            rounds: Array.isArray(b?.rounds) ? b.rounds.length : 0,
            roundsToWin: num(b?.roundsToWin) || 2,
            currentRound: b?.currentRound ?? null,
            liveRound: liveRoundNo > 0 ? {
              id: String(r?.live_round_id || ''),
              number: liveRoundNo,
              attackerDamage: num(r?.live_attacker_damage),
              defenderDamage: num(r?.live_defender_damage),
              attackerPoints: num(r?.live_attacker_points),
              defenderPoints: num(r?.live_defender_points),
              fetchedAt: String(r?.live_fetched_at || ''),
            } : null,
            roundDamage,
            totalDamage,
            updatedAt: String(b?.updatedAt || b?.createdAt || ''),
            fetchedAt: String(r?.fetched_at || ''),
          };
        })
        .filter((x): x is NonNullable<typeof x> => !!x && x.isActive)
        .sort((a, b) => (b.totalDamage - a.totalDamage) || ((new Date(b.updatedAt).getTime() || 0) - (new Date(a.updatedAt).getTime() || 0)));

      const total = allItems.length;
      const items = allItems.slice(offset, offset + limit);

      return res.json({
        success: true,
        count: items.length,
        total,
        limit,
        offset,
        hasMore: offset + limit < total,
        updatedAt: new Date().toISOString(),
        data: items,
      });
    } catch (e: any) {
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });

  app.get('/api/companies', async (req: any, res: any) => {
    try {
      const limit = Math.min(Math.max(Number(req.query?.limit) || 100, 1), 200);
      const offset = Math.max(Number(req.query?.offset) || 0, 0);
      const q = String(req.query?.q || '').trim();
      const sort = String(req.query?.sort || 'production');
      const order = sort === 'name' ? 'name.asc.nullslast' : 'production.desc.nullslast';
      // PostgREST ignores `neq.` when it is not first, so the empty-name filter must precede `not.is.null`.
      let path = `factories?select=factory_id,owner_id,name,item_code,production,worker_count,updated_at&name=neq.&name=not.is.null&order=${order}&limit=${limit}&offset=${offset}`;
      if (q) path += `&name=ilike.*${encodeURIComponent(q)}*`;
      const rows = (await sbDev(DB_BIGDATA_URL, DB_BIGDATA_KEY, path).catch(() => [])) as any[];
      const ids = rows.map((r) => String(r?.factory_id || '')).filter(Boolean);
      let estimates: any[] = [];
      if (ids.length > 0) {
        const inList = ids.map((id) => encodeURIComponent(id)).join(',');
        estimates = (await sbDev(
          DB_BIGDATA_URL,
          DB_BIGDATA_KEY,
          `dim_company_estimate?select=company_id,item_code,production,toolboxes,wage_cost,manager_cost,cap,engine_multiplier,production_per_point,observed_at&company_id=in.(${inList})`,
        ).catch(() => [])) as any[];
      }
      const estMap = new Map(estimates.map((e) => [String(e?.company_id), e]));
      const data = rows.map((r) => ({ ...r, estimate: estMap.get(String(r?.factory_id)) || null }));
      const total = await sbCount(
        DB_BIGDATA_URL,
        DB_BIGDATA_KEY,
        `factories?name=neq.&name=not.is.null${q ? `&name=ilike.*${encodeURIComponent(q)}*` : ''}`,
      );
      return res.json({ success: true, count: data.length, total, updatedAt: new Date().toISOString(), data });
    } catch (e: any) {
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });

  app.get('/api/ingest/health', async (req: any, res: any) => {
    const given = String(req.headers?.['x-ingest-token'] || '');
    const expected = String(process.env.INGEST_TOKEN || '');
    if (!expected || !given || given !== expected) return res.status(401).json({ success: false, error: 'unauthorized' });
    try {
      const errorCutoff = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
      const [catalog, companyCursors, latestError, latestCompanyFetch, factoryCount, factoryNamed, rosterCount, estimateCount, latestFactory, latestEstimate, latestRoster] = await Promise.all([
        sbDev(DB_CORE_URL, DB_CORE_KEY, 'ingest_endpoint_catalog?select=procedure,enabled').catch(() => []),
        sbDev(DB_CORE_URL, DB_CORE_KEY, 'upstream_cursor?select=scope,page,updated_at&procedure=eq.company.getCompanies&order=updated_at.desc').catch(() => []),
        sbDev(DB_CORE_URL, DB_CORE_KEY, `ingest_raw_latest?select=procedure,error_msg,fetched_at&error_msg=not.is.null&fetched_at=gt.${errorCutoff}&order=fetched_at.desc&limit=1`).catch(() => []),
        sbDev(DB_CORE_URL, DB_CORE_KEY, 'ingest_raw_latest?select=observed_at,params&procedure=eq.company.getCompanies&error_msg=is.null&order=observed_at.desc&limit=1').catch(() => []),
        sbCount(DB_BIGDATA_URL, DB_BIGDATA_KEY, 'factories'),
        sbCount(DB_BIGDATA_URL, DB_BIGDATA_KEY, 'factories?name=neq.&name=not.is.null'),
        sbCount(DB_BIGDATA_URL, DB_BIGDATA_KEY, 'active_roster'),
        sbCount(DB_BIGDATA_URL, DB_BIGDATA_KEY, 'dim_company_estimate'),
        sbDev(DB_BIGDATA_URL, DB_BIGDATA_KEY, 'factories?select=updated_at&order=updated_at.desc&limit=1').catch(() => []),
        sbDev(DB_BIGDATA_URL, DB_BIGDATA_KEY, 'dim_company_estimate?select=updated_at&order=updated_at.desc&limit=1').catch(() => []),
        sbDev(DB_BIGDATA_URL, DB_BIGDATA_KEY, 'active_roster?select=updated_at&order=updated_at.desc&limit=1').catch(() => []),
      ]);
      const catalogRows = Array.isArray(catalog) ? catalog : [];
      const cursorRows = (Array.isArray(companyCursors) ? companyCursors : []).filter((r: any) => r?.scope === '_all');
      const cursor = cursorRows[0] || null;
      return res.json({
        success: true,
        updatedAt: new Date().toISOString(),
        catalog: { total: catalogRows.length, enabled: catalogRows.filter((r: any) => r?.enabled).length },
        company: { cursor: cursor?.page ?? null, cursorUpdatedAt: cursor?.updated_at || null, latestFetch: latestCompanyFetch[0]?.observed_at || null, latestUser: !!(latestCompanyFetch[0]?.params?.userId) },
        counts: { factories: factoryCount, factories_named: factoryNamed, active_roster: rosterCount, dim_company_estimate: estimateCount },
        freshness: {
          factories: latestFactory[0]?.updated_at || null,
          dim_company_estimate: latestEstimate[0]?.updated_at || null,
          active_roster: latestRoster[0]?.updated_at || null,
        },
        latestError: Array.isArray(latestError) && latestError[0] ? latestError[0] : null,
      });
    } catch (e: any) {
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });

  // INTEGRATE VITE MIDDLEWARE
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
  
  // 20. Country snapshot (P2 - dim_user/mu/party)
  app.get('/api/country-snapshots', async (req: any, res: any) => {
    const limit = Math.min(Math.max(Number(req.query?.limit) || 200, 1), 500);
    try {
      const rows = await sbDev(DB_CORE_URL, DB_CORE_KEY, `v_country_snapshot?select=*&order=citizens_total.desc.nullslast&limit=${limit}`);
      return res.json({ success: true, count: Array.isArray(rows) ? rows.length : 0, data: Array.isArray(rows) ? rows : [] });
    } catch (e: any) {
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });
  app.get('/api/country/:id/snapshot', async (req: any, res: any) => {
    const countryId = String(req.params?.id || '').trim();
    if (!countryId) return res.status(400).json({ success: false, error: 'missing countryId' });
    try {
      const sbUrl = DB_CORE_URL;
      const sbKey = DB_CORE_KEY;
      const [users, mus, parties, countryRows] = await Promise.all([
        sbDev(sbUrl, sbKey, `dim_user?select=user_id,is_active,level,damage,wealth,mu_id,party_id,detail_fetched_at,buff_end_at,debuff_end_at,build_type&country_id=eq.${encodeURIComponent(countryId)}&limit=5000`).catch(() => []),
        sbDev(sbUrl, sbKey, `dim_mu?select=mu_id,name,members_count,damage,wealth,is_active&country_id=eq.${encodeURIComponent(countryId)}&limit=1000`).catch(() => []),
        sbDev(sbUrl, sbKey, `dim_party?select=party_id,name,members_count,is_active&country_id=eq.${encodeURIComponent(countryId)}&limit=1000`).catch(() => []),
        sbDev(sbUrl, sbKey, `countries?select=country_id,name,code&country_id=eq.${encodeURIComponent(countryId)}&limit=1`).catch(() => []),
      ]);
      const u = Array.isArray(users) ? users : [];
      const m = Array.isArray(mus) ? mus : [];
      const p = Array.isArray(parties) ? parties : [];
      const c = Array.isArray(countryRows) && countryRows[0] ? countryRows[0] : null;
      const nowMs = Date.now();
      const isFuture = (v: unknown) => {
        const t = Date.parse(String(v || ''));
        return Number.isFinite(t) && t > nowMs;
      };
      const activeUsers = u.filter((x: any) => x?.is_active === true);
      const knownActive = u.filter((x: any) => x?.is_active !== null && x?.is_active !== undefined);
      const leveling = u.filter((x: any) => Number(x?.level || 0) > 0 && Number(x?.level || 0) < 20).length;
      const ecoBuild = u.filter((x: any) => String(x?.build_type || '') === 'eco').length;
      const damageBuild = u.filter((x: any) => String(x?.build_type || '') === 'damage').length;
      const hybridBuild = u.filter((x: any) => String(x?.build_type || '') === 'hybrid').length;
      const buffed = u.filter((x: any) => isFuture(x?.buff_end_at)).length;
      const debuffed = u.filter((x: any) => isFuture(x?.debuff_end_at)).length;
      return res.json({
        success: true,
        country: c ? { id: String(c.country_id || countryId), name: String(c.name || ''), code: String(c.code || '') } : { id: countryId },
        counts: {
          citizens_total: u.length,
          citizens_active: activeUsers.length,
          citizens_active_known: knownActive.length,
          leveling,
          eco_build: ecoBuild,
          damage_build: damageBuild,
          hybrid_build: hybridBuild,
          buffed,
          debuffed,
          mu_count: m.length,
          party_count: p.length,
          detail_fetched: u.filter((x: any) => !!x?.detail_fetched_at).length,
        },
        updatedAt: new Date().toISOString(),
      });
    } catch (e: any) {
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });

  app.get('/api/country/:id/users', async (req: any, res: any) => {
    const countryId = String(req.params?.id || '').trim();
    if (!countryId) return res.status(400).json({ success: false, error: 'missing countryId' });
    const sort = String(req.query?.sort || 'damage');
    const limit = Math.min(Math.max(Number(req.query?.limit) || 50, 1), 200);
    const activeOnly = String(req.query?.activeOnly || '') === '1';
    const buildType = String(req.query?.buildType || '').trim();
    const order = sort === 'wealth' ? 'wealth.desc.nullslast' : (sort === 'level' ? 'level.desc.nullslast' : 'damage.desc.nullslast');
    try {
      let path = `dim_user?select=user_id,username,level,fighting_level,is_active,damage,wealth,weekly_damage,build_type,mu_id,party_id,detail_fetched_at,last_active_at&country_id=eq.${encodeURIComponent(countryId)}&order=${order}&limit=${limit}`;
      if (activeOnly) path += '&is_active=eq.true';
      if (buildType) path += `&build_type=eq.${encodeURIComponent(buildType)}`;
      const rows = await sbDev(DB_CORE_URL, DB_CORE_KEY, path);
      return res.json({ success: true, count: Array.isArray(rows) ? rows.length : 0, data: Array.isArray(rows) ? rows : [] });
    } catch (e: any) {
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });

  app.get('/api/country/:id/mus', async (req: any, res: any) => {
    const countryId = String(req.params?.id || '').trim();
    if (!countryId) return res.status(400).json({ success: false, error: 'missing countryId' });
    const sort = String(req.query?.sort || 'damage');
    const limit = Math.min(Math.max(Number(req.query?.limit) || 50, 1), 200);
    const order = sort === 'wealth' ? 'wealth.desc.nullslast' : (sort === 'members' ? 'members_count.desc.nullslast' : 'damage.desc.nullslast');
    try {
      const rows = await sbDev(DB_CORE_URL, DB_CORE_KEY, `dim_mu?select=mu_id,name,avatar_url,members_count,damage,wealth,is_active&country_id=eq.${encodeURIComponent(countryId)}&order=${order}&limit=${limit}`);
      return res.json({ success: true, count: Array.isArray(rows) ? rows.length : 0, data: Array.isArray(rows) ? rows : [] });
    } catch (e: any) {
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });

  app.get('/api/country/:id/parties', async (req: any, res: any) => {
    const countryId = String(req.params?.id || '').trim();
    if (!countryId) return res.status(400).json({ success: false, error: 'missing countryId' });
    const limit = Math.min(Math.max(Number(req.query?.limit) || 50, 1), 200);
    try {
      const rows = await sbDev(DB_CORE_URL, DB_CORE_KEY, `dim_party?select=party_id,name,members_count,is_active&country_id=eq.${encodeURIComponent(countryId)}&order=members_count.desc.nullslast&limit=${limit}`);
      return res.json({ success: true, count: Array.isArray(rows) ? rows.length : 0, data: Array.isArray(rows) ? rows : [] });
    } catch (e: any) {
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });

  app.get('/api/country/:id/buffs', async (req: any, res: any) => {
    const countryId = String(req.params?.id || '').trim();
    if (!countryId) return res.status(400).json({ success: false, error: 'missing countryId' });
    try {
      const now = new Date().toISOString();
      const filter = `or=(buff_end_at.gt.${now},debuff_end_at.gt.${now})`;
      const rows = await sbDev(
        DB_CORE_URL,
        DB_CORE_KEY,
        `dim_user?select=user_id,username,buff_end_at,debuff_end_at,raw_detail&country_id=eq.${encodeURIComponent(countryId)}&${filter}&order=buff_end_at.desc.nullslast&limit=200`,
      );
      const nowMs = Date.now();
      const isFuture = (v: unknown) => {
        const t = Date.parse(String(v || ''));
        return Number.isFinite(t) && t > nowMs;
      };
      const data: any[] = [];
      for (const r of (Array.isArray(rows) ? rows : []) as any[]) {
        const b = r?.raw_detail?.buffs || {};
        const buffEnd = isFuture(r.buff_end_at) ? r.buff_end_at : null;
        const debuffEnd = isFuture(r.debuff_end_at) ? r.debuff_end_at : null;
        if (!buffEnd && !debuffEnd) continue;
        data.push({
          user_id: r.user_id,
          username: r.username || String(r.user_id || '').slice(0, 8),
          buff_end_at: buffEnd,
          debuff_end_at: debuffEnd,
          buff_codes: Array.isArray(b.buffCodes) ? b.buffCodes : [],
          debuff_codes: Array.isArray(b.debuffCodes) ? b.debuffCodes : [],
        });
      }
      return res.json({ success: true, count: data.length, data });
    } catch (e: any) {
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });

  const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('/{*splat}', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }


  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Proxy & Web server running on http://localhost:${PORT}`);
  });
}

startServer().catch(err => {
  console.error('Failed to start server:', err);
});