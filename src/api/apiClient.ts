import axios from 'axios';
import { normalizeWareraPayload, extractCompanyReferences, normalizeCompanyDetail } from './companyData';
import { GAME_ITEMS } from '../data/gameConfig';
import { applyGameConfigItems } from '../data/gameConfigStore';
import type { CompanyRoster } from '../types';

const api = axios.create({
  baseURL: '/api/players',
});

export const fetchWarera = async (procedure: string, input?: any, _explicitToken: string | null = null): Promise<{ success: boolean; error: string | null; data: any }> => {
  try {
    const response = await api.get(`/${procedure}`, {
      params: input ?? {},
    });
    return { success: true, error: null, data: normalizeWareraPayload(response.data) };
  } catch (error: any) {
    return { success: false, error: error.message, data: null };
  }
};

// POST variant untuk input yang tidak boleh di-coerce jadi number oleh query string.
// Contoh: entityId berupa ObjectId numeric-only — GET query parser bisa mengubahnya.
export const fetchWareraPost = async (
  procedure: string,
  input?: Record<string, unknown>,
): Promise<{ success: boolean; error: string | null; data: any }> => {
  try {
    const response = await api.post(`/${procedure}`, { input: input ?? {} });
    return { success: true, error: null, data: normalizeWareraPayload(response.data) };
  } catch (error: any) {
    return { success: false, error: error.message, data: null };
  }
};

export interface WareraBatchCall {
  procedure: string;
  input?: any;
}

// GET batch — dipakai saat proxy deployed belum menerima body POST.
// Input tiap prosedur dikirim sebagai JSON pada key "0", "1", ...
export const fetchWareraBatchGet = async (
  calls: WareraBatchCall[],
): Promise<{ success: boolean; error: string | null; results: any[] }> => {
  if (calls.length === 0) return { success: true, error: null, results: [] };
  try {
    const names = calls.map((c) => c.procedure).join(',');
    const params: Record<string, any> = {};
    calls.forEach((c, i) => { params[String(i)] = JSON.stringify(c.input ?? {}); });
    const response = await api.get(`/${names}`, { params });
    const raw = response.data?.results;
    const results = Array.isArray(raw)
      ? raw.map((entry: any) => normalizeWareraPayload(entry))
      : calls.map(() => null);
    return {
      success: response.data?.success !== false,
      error: response.data?.error || null,
      results,
    };
  } catch (error: any) {
    return {
      success: false,
      error: error?.message || 'Gagal memanggil batch WarEra',
      results: calls.map(() => null),
    };
  }
};

// Kirim beberapa prosedur WarEra dalam satu HTTP request.
// Proxy menerima body { "0": input0, "1": input1, ... } pada /api/players/p1,p2,p3.
export const fetchWareraBatch = async (
  calls: WareraBatchCall[],
): Promise<{ success: boolean; error: string | null; results: any[] }> => {
  if (calls.length === 0) return { success: true, error: null, results: [] };
  try {
    const names = calls.map((c) => c.procedure).join(',');
    const body: Record<string, any> = {};
    calls.forEach((c, i) => {
      body[String(i)] = c.input ?? {};
    });
    const response = await api.post(`/${names}`, body);
    const raw = response.data?.results;
    const results = Array.isArray(raw)
      ? raw.map((entry: any) => normalizeWareraPayload(entry))
      : calls.map(() => null);
    return {
      success: response.data?.success !== false,
      error: response.data?.error || null,
      results,
    };
  } catch (error: any) {
    return {
      success: false,
      error: error?.message || 'Gagal memanggil batch WarEra',
      results: calls.map(() => null),
    };
  }
};

export const fetchGevechtenBattles = async (): Promise<{ success: boolean; error: string | null; data: any }> => {
  try {
    const response = await axios.get('/api/gevechten/battles');
    return { success: true, error: null, data: response.data };
  } catch (error: any) {
    return { success: false, error: error.message, data: null };
  }
};

export const searchPlayerCompanies = async (username: string): Promise<{ success: boolean; error?: string; playerData?: any; companies?: any[] }> => {
  try {
    const searchResult = await fetchWarera('search.searchAnything', { searchText: username });
    if (!searchResult.success) throw new Error(searchResult.error || 'Gagal mencari user');
    const userId = searchResult.data?.userIds?.[0];
    if (!userId) throw new Error('Pemain tidak ditemukan');

    const batch = await fetchWareraBatch([
      { procedure: 'user.getUserById', input: { userId } },
      { procedure: 'company.getCompanies', input: { userId, perPage: 100 } },
    ]);
    const profileData = batch.results[0];
    const companiesListRes = { success: !!batch.results[1], data: batch.results[1] };

    let detailedCompanies: any[] = [];
    if (companiesListRes.success) {
      const refs = extractCompanyReferences(companiesListRes.data);
      if (refs.length > 0) {
        const idRefs = refs.filter((r) => typeof r === 'string' || typeof r === 'number');
        const detailsBatch = await fetchWareraBatch(
          idRefs.map((id) => ({ procedure: 'company.getById', input: { companyId: id } })),
        );
        let idIdx = 0;
        detailedCompanies = refs
          .map((ref) => {
            if (typeof ref === 'string' || typeof ref === 'number') {
              return normalizeCompanyDetail(detailsBatch.results[idIdx++] || {});
            }
            if (ref && typeof ref === 'object') return normalizeCompanyDetail(ref);
            return null;
          })
          .filter(Boolean);
      }
    }
    return { success: true, playerData: profileData, companies: detailedCompanies };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
};

export const getCompaniesByUserId = async (userId: string, _token: string | null = null): Promise<{ success: boolean; error?: string; playerData?: any; companies?: any[] }> => {
  try {
    const batch = await fetchWareraBatch([
      { procedure: 'user.getUserById', input: { userId } },
      { procedure: 'company.getCompanies', input: { userId, perPage: 100 } },
    ]);
    const profileData = batch.results[0];
    const companiesListRes = { success: !!batch.results[1], data: batch.results[1] };

    if (!profileData) throw new Error('Gagal mengambil profil');

    let detailedCompanies: any[] = [];
    if (companiesListRes.success) {
      const refs = extractCompanyReferences(companiesListRes.data);
      if (refs.length > 0) {
        const idRefs = refs.filter((r) => typeof r === 'string' || typeof r === 'number');
        const detailsBatch = await fetchWareraBatch(
          idRefs.map((id) => ({ procedure: 'company.getById', input: { companyId: id } })),
        );
        let idIdx = 0;
        detailedCompanies = refs
          .map((ref) => {
            if (typeof ref === 'string' || typeof ref === 'number') {
              return normalizeCompanyDetail(detailsBatch.results[idIdx++] || {});
            }
            if (ref && typeof ref === 'object') return normalizeCompanyDetail(ref);
            return null;
          })
          .filter(Boolean);
      }
    }
    return { success: true, playerData: profileData, companies: detailedCompanies };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
};

export const getItemOfferById = async (itemOfferId: string, token: string | null = null): Promise<{ success: boolean; error: string | null; data: any }> => {
  try {
    const result = await fetchWarera('itemOffer.getById', { itemOfferId }, token);
    if (!result.success) throw new Error(result.error || 'Gagal mengambil penawaran item');
    return { success: true, error: null, data: result.data };
  } catch (err: any) {
    return { success: false, error: err.message, data: null };
  }
};

// Get all item offers for a specific item (with user info)
export const getItemOffers = async (
  itemCode: string,
  token: string | null = null
): Promise<{ success: boolean; error: string | null; data: any[] }> => {
  try {
    const result = await fetchWarera('itemOffer.getAll', { itemCode }, token);
    if (!result.success) throw new Error(result.error || 'Gagal mengambil penawaran');
    
    // Filter and sort by recent first
    const offers = Array.isArray(result.data) ? result.data : [];
    offers.sort((a: any, b: any) => {
      const aTime = new Date(a.offerAt || a.createdAt || 0).getTime();
      const bTime = new Date(b.offerAt || b.createdAt || 0).getTime();
      return bTime - aTime; // Newest first
    });
    
    return { success: true, error: null, data: offers };
  } catch (err: any) {
    return { success: false, error: err.message, data: [] };
  }
};


export const getGameConfig = async (token: string | null = null): Promise<{ success: boolean; error: string | null; data: any }> => {
  try {
    const result = await fetchWarera('gameConfig.getGameConfig', {}, token);
    if (!result.success) throw new Error(result.error || 'Gagal mengambil konfigurasi game');
    return { success: true, error: null, data: result.data };
  } catch (err: any) {
    return { success: false, error: err.message, data: null };
  }
};

// Ambil gameConfig.getGameConfig dan terapkan item-data ke store global
// (GAME_ITEMS ikut ter-update karena dibaca lewat Proxy).
export const refreshGameConfig = async (token: string | null = null): Promise<boolean> => {
  const result = await getGameConfig(token);
  if (result.success && result.data?.items) {
    applyGameConfigItems(result.data.items);
    return true;
  }
  return false;
};

/**
 * @deprecated Update Game v0.27 (26 Okt 2026) menghapus deposit & bonus sumber daya strategis.
 * Nilai selalu 0, fungsi di-bypass agar tidak membuang request & rate limit.
 */
export const getProductionBonus = async (_companyId: string, _token: string | null = null): Promise<{ success: boolean; error: string | null; data: any }> => {
  return { success: true, error: null, data: { depositBonus: 0, total: 0 } };
};

/**
 * @deprecated v0.27: player-worker (fidelity/energi) diganti karyawan NPC.
 * Dipakai hanya bila perlu data worker lama; perhitungan baru pakai getCompanyRoster.
 */
export const getWorkersByUserId = async (userId: string, token: string | null = null): Promise<{ success: boolean; error: string | null; data: Record<string, any[]> }> => {
  try {
    const result = await fetchWarera('worker.getWorkers', { userId, perPage: 100 }, token);
    if (!result.success) throw new Error(result.error || 'Gagal mengambil pekerja');

    const groups = Array.isArray(result.data?.workersPerCompany) ? result.data.workersPerCompany : [];
    const workersByCompanyId = groups.reduce((acc: Record<string, any[]>, group: any) => {
      const companyId = group?.company?._id || group?.company?.id;
      if (companyId) acc[companyId] = Array.isArray(group.workers) ? group.workers : [];
      return acc;
    }, {});

    return { success: true, error: null, data: workersByCompanyId };
  } catch (err: any) {
    return { success: false, error: err.message, data: {} };
  }
};

/**
 * Manager satu company (v0.27). Satu slot manager per company, unlock Lv 10.
 * manager.getByCompanyId → data manager atau null (belum dihire).
 * NOTE: field name belum terdokumentasi (owner belum punya manager saat probe),
 * render defensif di UI.
 */
export const getManagerByCompanyId = async (
  companyId: string,
  token: string | null = null
): Promise<{ success: boolean; error: string | null; data: any }> => {
  try {
    const result = await fetchWarera('manager.getByCompanyId', { companyId }, token);
    if (!result.success) {
      return { success: false, error: result.error || 'Gagal mengambil manager', data: null };
    }
    return { success: true, error: null, data: result.data ?? null };
  } catch (err: any) {
    return { success: false, error: err.message, data: null };
  }
};

/**
 * Roster karyawan NPC satu company (v0.27).
 * employee.getCompanyRoster → { employees: [...], hourly: { production, toolboxes, wageCost, managerCost, cap, engineMultiplier } }
 * Hanya terbaca untuk company milik sendiri (owner token) — company orang lain 404.
 */
export const getCompanyRoster = async (
  companyId: string,
  token: string | null = null
): Promise<{ success: boolean; error: string | null; data: CompanyRoster | null }> => {
  try {
    const result = await fetchWarera('employee.getCompanyRoster', { companyId }, token);
    if (!result.success || !result.data) {
      return { success: false, error: result.error || 'Gagal mengambil roster karyawan', data: null };
    }
    const raw = result.data;
    const employees = Array.isArray(raw?.employees)
      ? raw.employees
      : Array.isArray(raw)
        ? raw
        : [];
    return { success: true, error: null, data: { employees, hourly: raw?.hourly ?? null } };
  } catch (err: any) {
    return { success: false, error: err.message, data: null };
  }
};

/**
 * Ringkasan workforce akun (v0.27): total karyawan semua company, PP/jam,
 * upah/jam, toolbox/jam. Owner-only (butuh token).
 * Bentuk respons bervariasi → dikembalikan mentah, dinormalisasi di pemakai.
 */
export const getMyWorkforceSummary = async (
  token: string | null = null
): Promise<{ success: boolean; error: string | null; data: any | null }> => {
  try {
    const result = await fetchWarera('employee.getMyWorkforceSummary', {}, token);
    if (!result.success) {
      return { success: false, error: result.error || 'Gagal mengambil ringkasan workforce', data: null };
    }
    return { success: true, error: null, data: result.data ?? null };
  } catch (err: any) {
    return { success: false, error: err.message, data: null };
  }
};

export const getUserEcoSkills = async (userId: string, token: string | null = null): Promise<{
  success: boolean;
  error: string | null;
  data: {
    energyValue: number;
    productionValue: number;
    entrepreneurshipValue: number;
    // v0.27 self-work: PP/sesi = production skill value (30 lv0 → 60 lv10),
    // energyMax & regen/jam dari skill energy (regen = maxEnergy/10).
    energyLevel: number;
    energyMax: number;
    energyRegenPerHour: number;
    productionLevel: number;
    productionPPPerSession: number;
    username?: string;
    avatarUrl?: string;
  };
}> => {
  try {
    const result = await fetchWarera('user.getUserById', { userId }, token);
    if (!result.success) throw new Error(result.error || 'Gagal mengambil data user');

    const skills = result.data?.skills || {};
    const energy = skills?.energy || {};
    const production = skills?.production || {};
    const energyValue = energy?.total ?? energy?.value ?? 0;
    const productionValue = production?.total ?? production?.value ?? 0;
    const entrepreneurshipValue = skills?.entrepreneurship?.total ?? skills?.entrepreneurship?.value ?? 0;

    const energyMax = Number(energy?.total ?? energy?.value ?? 0) || 0;
    const energyRegenPerHour = Number(energy?.hourlyBarRegen) || (energyMax > 0 ? energyMax / 10 : 0);
    const productionLevel = Number(production?.level) || 0;
    // PP per sesi kerja = skill value (30 + 3×level); pakai `value` bukan `total`.
    const productionPPPerSession = Number(production?.value) || (30 + productionLevel * 3);

    return {
      success: true,
      error: null,
      data: {
        energyValue,
        productionValue,
        entrepreneurshipValue,
        energyLevel: Number(energy?.level) || 0,
        energyMax,
        energyRegenPerHour,
        productionLevel,
        productionPPPerSession,
        username: result.data?.username || result.data?.name || '',
        avatarUrl: result.data?.avatarUrl || result.data?.avatar || '',
      },
    };
  } catch (err: any) {
    return { success: false, error: err.message, data: { energyValue: 0, productionValue: 0, entrepreneurshipValue: 0, energyLevel: 0, energyMax: 0, energyRegenPerHour: 0, productionLevel: 0, productionPPPerSession: 30, username: '', avatarUrl: '' } };
  }
};

// Profil combat unit: user.getUserById (skill + leveling) + inventory.fetchCurrentEquipment (gear terpasang).
export const getUserCombatProfile = async (userId: string, token: string | null = null): Promise<{ success: boolean; error: string | null; data: any }> => {
  try {
    const [lite, equip] = await Promise.all([
      fetchWarera('user.getUserById', { userId }, token),
      fetchWarera('inventory.fetchCurrentEquipment', { userId }, token),
    ]);
    if (!lite.success) throw new Error(lite.error || 'Gagal mengambil profil unit');
    return {
      success: true,
      error: null,
      data: { profile: lite.data, equipment: equip.success ? equip.data : null },
    };
  } catch (err: any) {
    return { success: false, error: err.message, data: null };
  }
};

export const getMarketStats = async (): Promise<any> => {
  try {
    const response = await axios.get('/api/market/stats');
    return response.data;
  } catch (error: any) {
    return { success: false, error: error.message, data: null };
  }
};

export const getMarketSnapshot = async (): Promise<{ success: boolean; error: string | null; data: any }> => {
  try {
    // Sumber sendiri (pengganti pulse-snapshot): /api/tracker/prices.
    // Bentuk { prices } kompatibel dengan konsumen lama. Wage tidak lagi
    // tersedia -> extractAverageWagePerPP memakai default 0.13.
    const response = await axios.get('/api/tracker/prices');
    return {
      success: response.data?.success !== false,
      error: null,
      data: response.data?.data ?? response.data,
    };
  } catch (error: any) {
    return { success: false, error: error.message, data: null };
  }
};

export interface MarketOrder {
  _id?: string;
  user?: string;
  username?: string;
  avatarUrl?: string;
  country?: string;
  mu?: string;
  traderCountry?: string;
  itemCode: string;
  quantity: number;
  price: number;
  offerAt: string;
  type: 'buy' | 'sell';
}

export interface MarketOrdersResponse {
  buyOrders: MarketOrder[];
  sellOrders: MarketOrder[];
}

export const getMarketOrders = async (
  itemCode: string,
  limit: number = 30,
): Promise<{ success: boolean; error: string | null; data: MarketOrdersResponse }> => {
  try {
    const params = new URLSearchParams({
      itemCode,
      limit: String(Math.max(1, Math.min(limit, 100))),
    });

    const response = await fetch(`/api/warera/orders?${params.toString()}`);
    if (!response.ok) {
      throw new Error(`Order API returned ${response.status}`);
    }

    const json: any = await response.json();
    const data = json?.result?.data;

    return {
      success: true,
      error: null,
      data: {
        buyOrders: Array.isArray(data?.buyOrders) ? data.buyOrders : [],
        sellOrders: Array.isArray(data?.sellOrders) ? data.sellOrders : [],
      },
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'Gagal mengambil order BID/OFFER',
      data: { buyOrders: [], sellOrders: [] },
    };
  }
};

export interface MarketHistoryTrade {
  _id?: string;
  id?: string;
  itemCode?: string;
  quantity: number;
  money: number;
  price: number;
  createdAt?: string;
  transactionType?: string;
  /** Roll item dari transaksi itemMarket. */
  skills?: Record<string, number>;
  item?: {
    skills?: Record<string, number>;
    state?: number | null;
    maxState?: number | null;
  };
  state?: number | null;
  maxState?: number | null;
  buyerId?: string;
  sellerId?: string;
  username?: string;
  usernameSeller?: string;
  avatarUrl?: string;
  avatarUrlSeller?: string;
}

/** Riwayat transaksi itemMarket (termasuk roll item) untuk tooltip gear. */
export const getMarketItemHistory = async (
  itemCode: string,
  limit: number = 500,
): Promise<{ trades: MarketHistoryTrade[] }> => {
  try {
    const capped = Math.max(1, Math.min(Math.floor(limit) || 500, 500));
    const response = await fetch(
      `/api/market/offers/${encodeURIComponent(itemCode)}?limit=${capped}`,
    );
    if (!response.ok) {
      throw new Error(`Market history API returned ${response.status}`);
    }

    const json: any = await response.json();
    // `data` array dipakai konsumen lama; varian lain membungkus di trades.
    const raw = Array.isArray(json?.trades)
      ? json.trades
      : Array.isArray(json?.data?.trades)
        ? json.data.trades
        : Array.isArray(json?.data)
          ? json.data
          : [];

    return { trades: raw as MarketHistoryTrade[] };
  } catch {
    return { trades: [] };
  }
};

export const getItemPrices = async (): Promise<{ success: boolean; error: string | null; data: Record<string, number> }> => {
  try {
    const res = await fetchWarera('itemTrading.getPrices', {});
    if (!res.success) throw new Error(res.error || 'Gagal mengambil data harga');
    const prices: Record<string, number> = {};
    if (res.data && typeof res.data === 'object') {
      Object.entries(res.data).forEach(([key, value]: [string, any]) => {
        if (typeof value === 'number') {
          prices[key] = value;
        } else if (value && typeof value === 'object') {
          prices[key] = value.avg ?? value.price ?? value.value ?? 0;
        }
      });
    }
    return { success: true, error: null, data: prices };
  } catch (err: any) {
    return { success: false, error: err.message, data: {} };
  }
};

const equipmentAvgCache = new Map<string, number>();

/**
 * Harga rata-rata equipment dari gameStat. Endpoint ini hanya mengembalikan
 * angka untuk equipment; consumable tetap dari itemTrading.getPrices.
 */
export const getEquipmentAvgPrices = async (
  itemCodes: string[],
): Promise<{ success: boolean; error: string | null; data: Record<string, number> }> => {
  const codes = [...new Set(itemCodes.filter(Boolean))];
  const missing = codes.filter((code) => !equipmentAvgCache.has(code));
  try {
    await Promise.all(missing.map(async (itemCode) => {
      const res = await fetchWarera('gameStat.getEquipmentAvgByCode', { itemCode });
      const value = Number(res.success ? res.data : 0);
      equipmentAvgCache.set(itemCode, Number.isFinite(value) && value > 0 ? value : 0);
    }));
    const prices: Record<string, number> = {};
    for (const code of codes) {
      const value = equipmentAvgCache.get(code) ?? 0;
      if (value > 0) prices[code] = value;
    }
    return { success: true, error: null, data: prices };
  } catch (err: any) {
    return { success: false, error: err.message, data: {} };
  }
};

/** Upah manager terbaik pasar. Dipakai optimizer sebagai pendapatan work/hari. */
export const getManagerWageStats = async (token: string | null = null): Promise<{
  success: boolean;
  error: string | null;
  data: { topOffer: number; average: number; min: number; max: number } | null;
}> => {
  try {
    const res = await fetchWarera('managerOffer.getWageStats', {}, token);
    if (!res.success) throw new Error(res.error || 'Gagal mengambil upah manager');
    const raw: any = res.data ?? {};
    return {
      success: true,
      error: null,
      data: {
        topOffer: Number(raw.topOffer ?? raw.topEligibleOffer ?? 0) || 0,
        average: Number(raw.allowedRange?.average ?? 0) || 0,
        min: Number(raw.allowedRange?.min ?? 0) || 0,
        max: Number(raw.allowedRange?.max ?? 0) || 0,
      },
    };
  } catch (err: any) {
    return { success: false, error: err.message, data: null };
  }
};

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

// Data candle OHLC — buatan sendiri dari transaksi Bursa (Supabase) via
// /api/tracker/candles. tf: 'week' | 'month'.
async function fetchPulseJson<T>(primaryUrl: string): Promise<T | null> {
  // Coba proxy server lokal /api/pulse/
  try {
    const res = await fetch(primaryUrl);
    if (res.ok) {
      const text = await res.text();
      if (text && !text.trim().startsWith('<')) {
        return JSON.parse(text) as T;
      }
    }
  } catch (e) {
    // Abaikan error secara senyap jika endpoint proxy tidak tersedia di static host
  }

  return null;
}

// ITEM_BASE_PRICES DIHAPUS (hanya dipakai generator simulasi yang sudah dibuang).

// generateFallbackTransactions DIHAPUS bersama getLiveTransactions (data simulasi
// tidak dipakai lagi — transaksi live dari community API via /api/market/offers).

// Konversi series Realmarijn (garis harga per titik) menjadi candle sintetis
// dengan open=high=low=close=price. Dipakai sebagai fallback agar item yang
// belum punya history di Pulse tetap bisa tampil di chart.
function seriesToCandles(history: { captured_at: string; price: number }[]): Candle[] {
  return history
    .map((h) => {
      const t = Math.floor(new Date(h.captured_at).getTime() / 1000);
      const p = Number(h.price);
      if (!Number.isFinite(t) || !Number.isFinite(p) || p <= 0) return null;
      return { time: t, open: p, high: p, low: p, close: p };
    })
    .filter((c): c is Candle => c !== null);
}

// Fallback candle: ketika WarEra Pulse belum punya history item (404/empty),
// coba ambil series harga dari Realmarijn (endpoint internal serupa pulse).
// tf 'month' -> 30 hari, selain itu (week/dll) -> 7 hari.
async function fetchSeriesFallback(
  itemCode: string,
  tf: string
): Promise<Candle[] | null> {
  const days = tf === 'month' ? 30 : 7;
  try {
    const res = await fetch(`/api/markt/series/${encodeURIComponent(itemCode)}?days=${days}`);
    if (!res.ok) {
      const text = await res.text();
      if (text && !text.trim().startsWith('<')) {
        return null;
      }
      return null;
    }
    const text = await res.text();
    if (!text || text.trim().startsWith('<')) return null;
    const json = JSON.parse(text) as { history?: { captured_at: string; price: number }[] };
    const candles = Array.isArray(json?.history) ? seriesToCandles(json.history) : [];
    return candles.length > 0 ? candles : null;
  } catch (e) {
    return null;
  }
}

export const getCandleHistory = async (
  itemCode: string,
  tf: string = 'week'
): Promise<{ success: boolean; error: string | null; data: Candle[]; source: 'own' | 'pulse' | 'series' | null }> => {
  try {
    // Candle buatan sendiri (Supabase, dari transaksi Bursa) — primer.
    // Respons identik format Pulse ({ candles }) sehingga chart jalan sama.
    const ownUrl = `/api/tracker/candles?itemCode=${encodeURIComponent(itemCode)}&tf=${tf}`;
    const ownData = await fetchPulseJson<any>(ownUrl);
    const ownCandles = Array.isArray((ownData as any)?.candles)
      ? (ownData as any).candles
      : Array.isArray((ownData as any)?.data?.candles)
        ? (ownData as any).data.candles
        : [];
    if (ownCandles.length > 0) {
      return { success: true, error: null, data: ownCandles, source: 'own' };
    }

    // Fallback ke series Realmarijn (Pulse sudah dilepas total)
    const fallback = await fetchSeriesFallback(itemCode, tf);
    if (fallback && fallback.length > 0) {
      return { success: true, error: null, data: fallback, source: 'series' };
    }

    return {
      success: false,
      error: 'Belum ada data candle buat item ini.',
      data: [],
      source: null,
    };
  } catch (error: any) {
    return {
      success: false,
      error: 'Gagal mengambil data candle.',
      data: [],
      source: null,
    };
  }
};

export interface LiveTransaction {
  _id?: string;
  offerId?: string;
  id?: string;
  code?: string;
  itemCode?: string;
  type: string;
  user?: string;
  userId?: string;
  quantity: number;
  price?: number;
  money?: number;
  offerAt?: string;
  createdAt?: string;
  username?: string;
  avatarUrl?: string;
}

// getLiveTransactions (Pulse) DIHAPUS — dead code: PriceChartModal sudah
// memakai /api/market/offers/:itemCode langsung (sumber community API).

export interface OrderBookLevel {
  price: number;
  quantity: number;
}
export interface ItemStats {
  price: number;
  averagePrice: number;
  low: number;
  high: number;
  volume: number;
  effectivePrices?: Record<string, { buy: number; sell: number }>;
  orderbook?: { buy: OrderBookLevel[]; sell: OrderBookLevel[] };
}

// Order book + effectivePrices per item — via gateway ke api.warerastats.io
// (pihak ketiga, BUKAN API resmi WarEra).
export const getItemStats = async (
  itemCode: string
): Promise<{ success: boolean; error: string | null; data: ItemStats | null }> => {
  try {
    const response = await axios.get(`/api/stats/item/${itemCode}`);
    if (!response.data?.success) throw new Error(response.data?.error || 'Gagal mengambil data item');
    return { success: true, error: null, data: response.data.data as ItemStats };
  } catch (err: any) {
    return { success: false, error: err.message, data: null };
  }
};