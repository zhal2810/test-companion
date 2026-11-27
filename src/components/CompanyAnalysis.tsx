import React, { useState, useEffect, useMemo } from 'react';
import { getCompaniesByUserId, getCompanyRoster, getManagerByCompanyId, getMyWorkforceSummary, getUserEcoSkills, refreshGameConfig, fetchWarera, fetchWareraBatch } from '../api/apiClient';
import { getGameItems } from '../data/gameConfigStore';
import { AE_PP_PER_DAY, computeCompanyDailyProduction, employeeDailyPP, traitLabel, traitColor, getTraitIconName, itemNameId, MANAGEMENT_PERCENT_PER_POINT } from './production';

// Icon lucide per nama — dipakai trait chip (lihat TRAIT_ICONS di production.ts).
const TRAIT_ICON_COMPONENTS: Record<string, React.ElementType> = {
  Ban, Angry, Frown, Skull, UserX, Shrink, Repeat, Flame, BatteryLow, Home, Receipt,
  Coins, TrendingUp, Wind, CloudRain, Wrench, Lightbulb, Flag, Globe, User, Users,
  Swords, Star, Link, Heart, Handshake, BookOpen, Package, Bot, Medal, Gem, Sunrise,
  Sprout, Feather, Recycle, Clover, UserPlus, GraduationCap, Shield, Anchor, Search,
  Dices, Award, Sparkles,
};
import { Cpu, Users, Percent, MapPin, Coins, Building2, TrendingUp, ChevronDown, RefreshCw, AlertCircle, Package, Wallet, Landmark, Sword, Shirt, PowerOff, Heart, Sparkles, Ban, Angry, Frown, Skull, UserX, User, Shrink, Repeat, Flame, BatteryLow, Home, Receipt, Wind, CloudRain, Wrench, Lightbulb, Globe, Swords, Star, Link, Handshake, BookOpen, Bot, Medal, Gem, Sunrise, Sprout, Feather, Recycle, Clover, UserPlus, GraduationCap, Flag, Shield, Anchor, Search, Dices, Award } from 'lucide-react';
import ItemIcon from './ItemIcon';
import CurrencyIcon from './CurrencyIcon';
import { GAME_ITEMS } from '../data/gameConfig';
import { logger } from '../core/logger';

interface CompanyAnalysisProps {
  userId: string;
  token: string | null;
  /** true = akun sendiri (roster/manager/workforce owner-only bisa diambil). */
  isSelf?: boolean;
}

function formatMoney(value: number): string {
  if (value === null || value === undefined || isNaN(value)) return "0";
  const absValue = Math.abs(value);
  if (absValue >= 1000) {
    return (value / 1000).toFixed(1).replace(/\.0$/, '') + "K";
  }
  return parseFloat(value.toFixed(2)).toString();
}

// Breakdown "kekayaan real" pemain langsung dari user.getUserById -> wealth
// { companies, items, money, equipments, weapons, total }
export function WealthSummary({ wealth }: { wealth: any }) {
  if (!wealth || typeof wealth !== 'object') return null;

  const rows = [
    { key: 'money', label: 'Cash', icon: Coins, value: wealth.money },
    { key: 'companies', label: 'Nilai Company', icon: Building2, value: wealth.companies },
    { key: 'items', label: 'Items', icon: Package, value: wealth.items },
    { key: 'equipments', label: 'Equipment', icon: Shirt, value: wealth.equipments },
    { key: 'weapons', label: 'Weapons', icon: Sword, value: wealth.weapons },
  ].filter((row) => typeof row.value === 'number');

  const total = typeof wealth.total === 'number'
    ? wealth.total
    : rows.reduce((sum, r) => sum + (r.value || 0), 0);

  return (
    <div className="bg-[#12141C] border border-slate-800/50 rounded-xl p-4 mb-4">
      <div className="flex items-center gap-2 mb-3 text-[10px] uppercase tracking-widest font-bold text-slate-500">
        <Landmark className="w-3.5 h-3.5" />
        Wealth
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {rows.map(({ key, label, icon: Icon, value }) => (
          <div key={key} className="flex flex-col gap-1">
            <div className="flex items-center gap-1 text-[10px] text-slate-500">
              <Icon className="w-3 h-3" />
              {label}
            </div>
            <div className="text-sm font-bold font-mono text-slate-200 flex items-center gap-1">{formatMoney(value)} <CurrencyIcon /></div>
          </div>
        ))}
      </div>
      <div className="border-t border-slate-800/25 mt-3 pt-3 flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-400">
          <Wallet className="w-3.5 h-3.5" />
          Total Wealth
        </div>
        <div className="text-lg font-black font-mono text-emerald-400 flex items-center gap-1">{formatMoney(total)} <CurrencyIcon className="w-4 h-4 inline-block align-[-3px]" /></div>
      </div>
    </div>
  );
}

export default function CompanyAnalysis({ userId, token, isSelf = true }: CompanyAnalysisProps) {
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [data, setData] = useState<any>(null);

  const [regionsDict, setRegionsDict] = useState<Record<string, any>>({});
  // Roster karyawan NPC per company (v0.27) — hanya terbaca untuk company milik
  // sendiri (owner token). Company orang lain → null (tidak punya akses).
  const [rosterByCompanyId, setRosterByCompanyId] = useState<Record<string, any>>({});
  // Manager per company (v0.27, satu slot per company, unlock Lv 10) — null = belum dihire.
  const [managerByCompanyId, setManagerByCompanyId] = useState<Record<string, any>>({});
  // Skill eco user (v0.27): PP/sesi = production value (30..60), regen energi = maxEnergy/10.
  const [userEco, setUserEco] = useState<{
    productionPPPerSession: number;
    productionLevel: number;
    energyRegenPerHour: number;
    energyMax: number;
  } | null>(null);
  // Self-work PP/hari per company (10 energi = 30 PP +3/skill lvl per sesi).
  // Entrepreneurship & Leadership sudah dihapus game v0.27 — input ini menggantikan
  // input "Entrepreneurship PP" lama.
  const [selfWorkByCompany, setSelfWorkByCompany] = useState<Record<string, number>>(() => {
    try {
      const raw = localStorage.getItem(`warera_selfwork_by_company_${userId || 'anon'}`);
      if (raw) return JSON.parse(raw);
    } catch (error) {
      logger.warn('SYS_ERROR', 'failed parsing self-work cache', error);
    }
    return {};
  });
  const [expandedId, setExpandedId] = useState<string | number | null>(null);
  // Ringkasan workforce owner (employee.getMyWorkforceSummary) — total PP/upah/jam
  // semua company. Dipakai untuk validasi silang angka payroll & produksi.
  const [workforceSummary, setWorkforceSummary] = useState<any | null>(null);
  const [marketPrices, setMarketPrices] = useState<Record<string, any>>({});
  const [itemsConfig, setItemsConfig] = useState<Record<string, any>>(() => ({ ...GAME_ITEMS }));

  // Per-company: bahan mentah memakai supply internal MFG atau dibeli dari market.
  const internalSupplyStorageKey = `warera_internal_mfg_${userId || 'anon'}`;
  const [internalSupplyIds, setInternalSupplyIds] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem(internalSupplyStorageKey);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(internalSupplyStorageKey, JSON.stringify(internalSupplyIds));
    } catch {
      /* ignore quota errors */
    }
  }, [internalSupplyIds, internalSupplyStorageKey]);

  const toggleInternalSupply = (companyId: string) => {
    setInternalSupplyIds((prev) => ({ ...prev, [companyId]: !prev[companyId] }));
  };

  // Company mana yang di-flag "selalu jual ke market" (jangan ikut dialokasikan
  // sebagai bahan baku internal ke company lain). Preferensi user, bukan dari
  // API — disimpan per-userId di localStorage supaya persist antar sesi.
  const excludeStorageKey = `warera_exclude_internal_${userId || 'anon'}`;
  const [excludedIds, setExcludedIds] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem(excludeStorageKey);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(excludeStorageKey, JSON.stringify(excludedIds));
    } catch {
      /* ignore quota errors */
    }
  }, [excludedIds, excludeStorageKey]);

  const toggleExcludeFromInternal = (companyId: string) => {
    setExcludedIds((prev) => ({ ...prev, [companyId]: !prev[companyId] }));
  };

  // Update Game v0.27 (26 Okt 2026): Deposit & bonus sumber daya strategis dihapus (selalu 0).
  // Bonus produksi negara juga hilang — diganti core region +5% per karyawan
  // (sudah dihitung server, tercermin di employee estimate.production).

  // Ambil roster karyawan NPC + manager semua company paralel. Company yang bukan
  // milik owner token balas 404 → simpan null (UI menampilkan placeholder).
  const loadRosters = async (companies: any[] = []) => {
    // Owner-only: company milik orang lain tidak bisa dibaca roster/manager.
    if (!isSelf) {
      setRosterByCompanyId({});
      setManagerByCompanyId({});
      return {};
    }
    const ids = companies.map((c) => c?._id).filter(Boolean) as string[];
    if (ids.length === 0) return {};
    const results = await Promise.all(ids.map((id) => getCompanyRoster(id, token)));
    const managerResults = await Promise.all(ids.map((id) => getManagerByCompanyId(id, token)));
    const rosters: Record<string, any> = {};
    const managers: Record<string, any> = {};
    ids.forEach((id, index) => {
      rosters[id] = results[index]?.success ? results[index].data : null;
      managers[id] = managerResults[index]?.success ? (managerResults[index].data ?? null) : null;
    });

    // Manager hanya bawa user ID — resolve username/avatar untuk display.
    const managerEntries = Object.entries(managers).filter(([, manager]) => !!manager?.user);
    for (let i = 0; i < managerEntries.length; i += 50) {
      const chunk = managerEntries.slice(i, i + 50);
      const batch = await fetchWareraBatch(
        chunk.map(([, manager]) => ({
          procedure: 'user.getUserById',
          input: { userId: manager.user },
        })),
      );
      chunk.forEach(([companyId, manager], k) => {
        const data = batch.results[k];
        if (!data) return;
        managers[companyId] = {
          ...manager,
          __username: data?.username || data?.name || '',
          __avatarUrl: data?.avatarUrl || data?.avatar || '',
        };
      });
    }

    setRosterByCompanyId(rosters);
    setManagerByCompanyId(managers);
    return { rosters, managers };
  };

  const loadGeographyContext = async () => {
    const regionsRes = await fetchWarera('region.getRegionsObject', {}, token);
    const regionsPayload = regionsRes?.data ?? (regionsRes as any)?.result?.data ?? regionsRes;

    const normalizeRegions = (payload: any) => {
      if (Array.isArray(payload)) return payload.filter(Boolean);
      if (!payload || typeof payload !== 'object') return [];
      if (Array.isArray(payload.regions)) return payload.regions.filter(Boolean);
      return Object.entries(payload)
        .map(([key, value]: [string, any]) => (!value || typeof value !== 'object' || Array.isArray(value)) ? null : { ...value, __fallbackKey: key })
        .filter(Boolean);
    };

    const regionalRecords = normalizeRegions(regionsPayload);
    const combinedRegions = regionalRecords.reduce((acc: any, region: any) => {
      const regionId = region?._id || region?.id || region?.regionId || region?.__fallbackKey;
      if (regionId) acc[regionId] = { ...region, _id: regionId };
      return acc;
    }, {});

    setRegionsDict(combinedRegions);
  };

  useEffect(() => {
    loadGeographyContext();
  }, []);

  useEffect(() => {
    (async () => {
      await refreshGameConfig(token);
      setItemsConfig({ ...getGameItems() });
    })();
  }, [token]);

  useEffect(() => {
    if (!userId) {
      setData(null);
      return;
    }
    handleAnalyse();
  }, [userId, token, isSelf]);

  const handleAnalyse = async (force=false) => {
    const cacheKey = `warera_company_cache_${userId}`;
    if (!force) {
      try {
        const raw = localStorage.getItem(cacheKey);
        if (raw) {
          const c = JSON.parse(raw);
          if (c.timestamp && Date.now() - c.timestamp < 5*60*1000 && c.userId===userId) {
            setData(c.data); setMarketPrices(c.marketPrices||{});
            setRosterByCompanyId(isSelf ? (c.rosterByCompanyId?.rosters||{}) : {});
            setManagerByCompanyId(isSelf ? (c.rosterByCompanyId?.managers||{}) : {});
            if (c.userEco) setUserEco(c.userEco);
            setWorkforceSummary(isSelf && c.workforceSummary !== undefined ? c.workforceSummary : null);
            return;
          }
        }
      } catch (error) {
        logger.warn('SYS_ERROR', 'failed reading company analysis cache', error);
      }
    }
    setIsLoading(true);
    setErrorMsg('');
    // Reset data akun sebelumnya: roster/workforce/manager itu milik pemain yang
    // sedang dilihat, jangan sampai angka akun lain nyangkut (owner-only API).
    setWorkforceSummary(null);
    setRosterByCompanyId({});
    setManagerByCompanyId({});
    setData(null);
    const result = await getCompaniesByUserId(userId, token);
    if (result.success) {
      setData(result);
      const priceRes = await fetchWarera('itemTrading.getPrices', {}, token);
      if (priceRes.success && priceRes.data) setMarketPrices(priceRes.data);

      // Skill user (self-work): PP/sesi & regen energi. Gagal → fallback default.
      const ecoRes = await getUserEcoSkills(userId, token);
      const eco = ecoRes.success
        ? {
            productionPPPerSession: ecoRes.data.productionPPPerSession,
            productionLevel: ecoRes.data.productionLevel,
            energyRegenPerHour: ecoRes.data.energyRegenPerHour,
            energyMax: ecoRes.data.energyMax,
          }
        : null;
      if (eco) setUserEco(eco);

      const rosters = await loadRosters(result.companies || []);

      // Ringkasan workforce akun (otoritatif): total karyawan, PP/jam, upah/jam.
      // Owner-only → hanya untuk akun sendiri.
      const wfRes = isSelf ? await getMyWorkforceSummary(token) : { success: false as const, data: null };
      const workforceSummary = wfRes.success ? (wfRes.data ?? null) : null;
      setWorkforceSummary(workforceSummary);

      // cache 5 menit biar pindah nav tidak loading lagi
      try {
        localStorage.setItem(cacheKey, JSON.stringify({ timestamp: Date.now(), userId, data: result, marketPrices: priceRes.success?priceRes.data:{}, rosterByCompanyId: rosters, userEco: eco, workforceSummary }));
      } catch (error) {
        logger.warn('SYS_ERROR', 'failed saving company analysis cache', error);
      }
    } else {
      setErrorMsg(result.error || 'Gagal memuat profil atau perusahaan');
    }
    setIsLoading(false);
  };

  const companies = data?.companies || [];

  // Hitung dailyProduction SEMUA company sekaligus (dipakai bareng buat pool
  // alokasi internal), lalu bangun pool per itemCode (exclude company yang
  // di-flag "selalu jual ke market"), lalu hitung Used Internally / Sold /
  // Material Cost per company.
  const financialsByCompanyId = useMemo(() => {
    type CompanyProdResult = { companyId: string } & ReturnType<typeof computeCompanyDailyProduction>;

    // v0.27 recipes: Item -> { [rawCode]: qtyPerUnit }
  const RECIPES_V27: Record<string, Record<string, number>> = {
    steel: { iron: 10 },
    concrete: { limestone: 10 },
    oil: { petroleum: 1 },
    lightAmmo: { lead: 1 },
    ammo: { lead: 4 },
    heavyAmmo: { lead: 16 },
    bread: { grain: 10 },
    steak: { livestock: 1 },
    cookedFish: { fish: 1 },
    pill: { coca: 200 },
    cocain: { coca: 200 },
    paper: { wood: 1 },
  };

  const results: CompanyProdResult[] = companies
    .filter((c: any) => c?._id)
    .map((c: any) => {
      const itemCode = c.itemCode;
      const meta = itemsConfig?.[itemCode] || GAME_ITEMS[itemCode];
      const customNeeds = RECIPES_V27[itemCode] || meta?.productionNeeds;

      return {
        companyId: c._id as string,
        ...computeCompanyDailyProduction({
          comp: c,
          roster: rosterByCompanyId[c._id] ?? null,
          itemsConfig: itemsConfig ? {
            ...itemsConfig,
            [itemCode]: { ...meta, productionNeeds: customNeeds }
          } : undefined,
          selfWorkPP: selfWorkByCompany[c._id] || 0,
        }),
      };
    });

    // Hanya item yang menjadi input (rawCode) di productionNeeds perusahaan lain
    // yang boleh menampilkan checkbox Supply Internal MFG.
    const inputItemCodes = new Set<string>();
    results.forEach((r: CompanyProdResult) => {
      if (r.productionNeeds) {
        Object.keys(r.productionNeeds as Record<string, number>).forEach((code) => inputItemCodes.add(code));
      }
    });

    // Raw material pool hanya berasal dari company yang boleh memasok internal.
    const pool: Record<string, number> = {};
    // Hanya consumer dengan Supply Internal MFG ON yang mengambil dari pool,
    // dan hanya jika item mereka sendiri dipakai oleh pabrik lain.
    const consumedTotal: Record<string, number> = {};

    results.forEach((r: CompanyProdResult) => {
      if (!excludedIds[r.companyId]) {
        pool[r.itemCode] = (pool[r.itemCode] || 0) + r.dailyProduction;
      }

      const isUsedAsInput = inputItemCodes.has(r.itemCode);
      if (internalSupplyIds[r.companyId] !== false && r.productionNeeds) {
        Object.entries(r.productionNeeds as Record<string, number>).forEach(([rawCode, ratio]) => {
          consumedTotal[rawCode] = (consumedTotal[rawCode] || 0) + r.dailyProduction * ratio;
        });
      }
    });

    const priceOf = (code: string) => {
      const raw = marketPrices[code];
      return typeof raw === 'number' ? raw : (raw?.avg ?? raw?.price ?? raw?.value ?? 0);
    };

    // Estimasi weighted internal production cost per item. Dimulai dari harga
    // market lalu diperkaya beberapa pass agar rantai MFG (raw -> intermediate -> finished)
    // ikut membawa biaya produksi internal, bukan dianggap gratis.
    let internalUnitCost: Record<string, number> = {};
    results.forEach((r: CompanyProdResult) => {
      if (r.dailyProduction > 0) {
        internalUnitCost[r.itemCode] = priceOf(r.itemCode);
      }
    });

    for (let pass = 0; pass < 5; pass += 1) {
      const weighted: Record<string, { qty: number; cost: number }> = {};
      results.forEach((r: CompanyProdResult) => {
        if (excludedIds[r.companyId] || r.dailyProduction <= 0) return;

        let materialCost = 0;
        if (r.productionNeeds) {
          Object.entries(r.productionNeeds as Record<string, number>).forEach(([rawCode, ratio]) => {
            const qty = r.dailyProduction * ratio;
            const marketPrice = priceOf(rawCode);
            const sourceCost = internalUnitCost[rawCode] ?? marketPrice;
            const availablePool = pool[rawCode] || 0;
            const totalNeed = consumedTotal[rawCode] || 0;
            const internalAvailable = Math.min(availablePool, totalNeed);
            const internalQty = internalSupplyIds[r.companyId] && totalNeed > 0
              ? Math.min(qty, internalAvailable * (qty / totalNeed))
              : 0;
            materialCost += internalQty * sourceCost + Math.max(0, qty - internalQty) * marketPrice;
          });
        }

        const totalCost = (r.wagesPerDay || 0) + materialCost;
        const bucket = weighted[r.itemCode] || { qty: 0, cost: 0 };
        bucket.qty += r.dailyProduction;
        bucket.cost += totalCost;
        weighted[r.itemCode] = bucket;
      });

      Object.entries(weighted).forEach(([itemCode, v]) => {
        if (v.qty > 0) internalUnitCost[itemCode] = v.cost / v.qty;
      });
    }

    const byId: Record<string, any> = {};
    results.forEach((r: CompanyProdResult) => {
      const poolProduced = pool[r.itemCode] || 0;
      const totalConsumed = consumedTotal[r.itemCode] || 0;
      const internalUsedTotal = Math.min(poolProduced, totalConsumed);
      const share = poolProduced > 0 ? r.dailyProduction / poolProduced : 0;

      const usedInternallyQty = excludedIds[r.companyId] ? 0 : internalUsedTotal * share;
      const soldQty = r.dailyProduction - usedInternallyQty;

      let materialBreakdown: {
        itemCode: string;
        qty: number;
        internalQty: number;
        marketQty: number;
        cost: number;
        marketPrice: number;
      }[] = [];

      // Material breakdown dihitung untuk SEMUA pabrik yang punya resep.
      // (Sebelumnya salah digate `isUsedAsInput` → bahan mentah tak pernah dipotong.)
      if (r.productionNeeds) {
        materialBreakdown = Object.entries(r.productionNeeds as Record<string, number>).map(([rawCode, ratio]) => {
          const qty = r.dailyProduction * ratio;
          const marketPrice = priceOf(rawCode);

          // OFF = semua bahan dari market.
          // ON = ambil supply internal yang tersedia, sisanya market.
          let internalQty = 0;
          if (internalSupplyIds[r.companyId] !== false) {
            const rawPoolProduced = pool[rawCode] || 0;
            const rawTotalConsumed = consumedTotal[rawCode] || 0;
            const totalInternalAvailable = Math.min(rawPoolProduced, rawTotalConsumed);
            const consumerShare = rawTotalConsumed > 0 ? qty / rawTotalConsumed : 0;
            internalQty = Math.min(qty, totalInternalAvailable * consumerShare);
          }

          const marketQty = Math.max(0, qty - internalQty);
          const internalPrice = internalUnitCost[rawCode] ?? marketPrice;
          return {
            itemCode: rawCode,
            qty,
            internalQty,
            marketQty,
            cost: internalQty * internalPrice + marketQty * marketPrice,
            marketPrice,
            internalPrice,
          };
        });
      }

      const materialCost = materialBreakdown.reduce((s, m) => s + m.cost, 0);

      byId[r.companyId] = {
        dailyProduction: r.dailyProduction,
        soldQty,
        usedInternallyQty,
        materialBreakdown,
        materialCost,
        itemType: r.itemType,
        supplyInternalMfg: internalSupplyIds[r.companyId] !== false,
      };
    });

    return byId;
  }, [
    companies,
    rosterByCompanyId,
    selfWorkByCompany,
    itemsConfig,
    excludedIds,
    internalSupplyIds,
    marketPrices,
  ]);

  // Ringkasan workforce API (bentuk pasti):
  // { employeeCount, trainableCount, managerCount, foundToolboxes,
  //   production (PP/jam), productionByItem { itemCode: PP/jam },
  //   toolboxesPerHour, wageCost (upah karyawan/jam), managerCost (upah manager/jam) }
  const wfMetrics = useMemo(() => {
    if (!workforceSummary) return null;
    const num = (v: any) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const byItem: Record<string, number> = {};
    const rawByItem = workforceSummary?.productionByItem;
    if (rawByItem && typeof rawByItem === 'object') {
      Object.entries(rawByItem).forEach(([code, v]) => {
        const n = num(v);
        if (n != null) byItem[code] = n;
      });
    }
    return {
      productionPerHour: num(workforceSummary?.production),
      wagePerHour: num(workforceSummary?.wageCost),
      managerCostPerHour: num(workforceSummary?.managerCost),
      toolboxesPerHour: num(workforceSummary?.toolboxesPerHour),
      employeeCount: num(workforceSummary?.employeeCount),
      managerCount: num(workforceSummary?.managerCount),
      trainableCount: num(workforceSummary?.trainableCount),
      productionByItem: byItem,
    };
  }, [workforceSummary]);

  // ── Estimasi Keuntungan (agregat semua pabrik) ─────────────────────────────
  // Per item: jumlah produksi × harga = bruto; manufaktur dikurangi biaya bahan.
  // Profit bersih = Σ untung − payroll (gaji karyawan + manager).
  const profitSummary = useMemo(() => {
    const priceOf = (code: string) => {
      const raw = marketPrices[code];
      return typeof raw === 'number' ? raw : (raw?.avg ?? raw?.price ?? raw?.value ?? 0);
    };

    const itemCodes = new Set<string>();
    const ppByItem: Record<string, number> = {};
    const recipeByItem: Record<string, Record<string, number>> = {};
    // Kontribusi pabrik NONAKTIF — dikurangkan dari angka API (API bisa masih
    // menghitung company disabled, sementara daftar/UI sudah menandainya mati).
    const disabledPPByItem: Record<string, number> = {};
    let disabledPPPerDay = 0;
    let disabledWagesPerDay = 0;
    let disabledToolboxesPerDay = 0;
    let disabledCount = 0;
    let disabledEmployeeCount = 0;
    let payroll = 0;
    let toolboxPerDay = 0;
    let employeeCount = 0;
    let companyCount = 0;
    // Jumlah aktual dari roster (v0.27): dipakai kalau semua pabrik aktif punya
    // roster terbaca — API workforce bisa masih menghitung pabrik nonaktif.
    let rosterEmployeeCount = 0;
    let rosterCompanyCount = 0;
    let activeCompanySeen = 0;
    let employeePPPerDay = 0;

    companies.forEach((c: any) => {
      if (!c?._id) return;
      const prod = computeCompanyDailyProduction({
        comp: c,
        roster: rosterByCompanyId[c._id] ?? null,
        itemsConfig,
        selfWorkPP: 0,
      });
      const itemCode = c.itemCode;
      if (prod.isDisabled) {
        // PP/upah pabrik nonaktif TIDAK boleh dihitung, tapi API workforce tetap
        // bisa memasukkannya. Hitung langsung dari roster (guard disabled di
        // computeCompanyDailyProduction membuat angkanya 0).
        const roster = rosterByCompanyId[c._id] ?? null;
        const dEmployees = Array.isArray(roster?.employees) ? roster.employees : [];
        const dHourly = roster?.hourly ?? null;
        const dPPPerDay = dEmployees.reduce((s: number, e: any) => s + employeeDailyPP(e), 0);
        const dWagePerDay =
          (Number(dHourly?.wageCost) || 0) * 24 + (Number(dHourly?.managerCost) || 0) * 24;

        disabledCount += 1;
        disabledPPPerDay += dPPPerDay;
        disabledWagesPerDay += dWagePerDay;
        disabledToolboxesPerDay += (Number(dHourly?.toolboxes) || 0) * 24;
        disabledEmployeeCount += dEmployees.length;
        if (itemCode) {
          disabledPPByItem[itemCode] = (disabledPPByItem[itemCode] || 0) + dPPPerDay;
        }
        return;
      }

      // Roster aktif dihitung terlepas dari ada/tidaknya produksi hari ini.
      activeCompanySeen += 1;
      const activeRoster = rosterByCompanyId[c._id] ?? null;
      if (activeRoster) {
        rosterCompanyCount += 1;
        rosterEmployeeCount += Array.isArray(activeRoster.employees) ? activeRoster.employees.length : 0;
      }

      const qty = prod.dailyProduction;
      if (qty <= 0 && (prod.wagesPerDay || 0) <= 0) return;
      companyCount += 1;
      payroll += prod.wagesPerDay || 0;
      toolboxPerDay += (prod.toolboxesPerHour || 0) * 24;
      employeeCount += prod.employeeCount || 0;
      employeePPPerDay += prod.employeesPPPerDay || 0;

      itemCodes.add(itemCode);
      if (prod.productionNeeds) {
        recipeByItem[itemCode] = prod.productionNeeds as Record<string, number>;
      }
      ppByItem[itemCode] = (ppByItem[itemCode] || 0) + (prod.employeesPPPerDay || 0);
    });

    // Kalau SEMUA pabrik aktif punya roster terbaca, angka roster (daftar yang
    // benar-benar tampil) lebih dipercaya daripada ringkasan API. Ringkasan API
    // bisa milik token lain / masih menghitung pabrik nonaktif → item mismatch.
    const useRosterTotals = activeCompanySeen > 0 && rosterCompanyCount === activeCompanySeen;
    // Semua pabrik aktif tapi roster sama sekali tidak terbaca → token tidak
    // cocok dengan akun yang dilihat (owner-only API).
    const rosterMissing = activeCompanySeen > 0 && rosterCompanyCount === 0;

    // PP karyawan otoritatif dari API (productionByItem). Ringkasan in-game:
    // karyawan saja (tanpa engine/self-work). Hanya dipakai kalau roster tidak
    // lengkap.
    const apiByItem = (useRosterTotals || rosterMissing) ? {} : (wfMetrics?.productionByItem ?? {});
    const hasApiByItem = Object.keys(apiByItem).length > 0;
    Object.keys(apiByItem).forEach((code) => itemCodes.add(code));

    const rows = Array.from(itemCodes)
      .map((itemCode) => {
        const itemMeta = itemsConfig?.[itemCode] || GAME_ITEMS[itemCode];
        const ppPerUnit = itemMeta?.productionPoints || 1;
        const recipe = recipeByItem[itemCode];

        let totalItemPP = ppByItem[itemCode] ?? 0;
        if (hasApiByItem) {
          totalItemPP = Math.max(0, (apiByItem[itemCode] ?? 0) * 24 - (disabledPPByItem[itemCode] ?? 0));
        }

        const qty = ppPerUnit > 0 ? totalItemPP / ppPerUnit : 0;
        const price = priceOf(itemCode);

        // Bahan resep × qty × harga pasar bahan.
        let material = 0;
        if (recipe) {
          Object.entries(recipe).forEach(([rawCode, ratio]) => {
            material += qty * ratio * priceOf(rawCode);
          });
        }

        return {
          itemCode,
          name: itemMeta?.name || itemCode,
          nameId: itemNameId(itemCode, itemMeta?.name),
          qty,
          price,
          profit: qty * price - material,
          ppPerUnit,
          totalPP: totalItemPP,
        };
      })
      .filter((r) => r.qty > 0)
      .sort((a, b) => b.profit - a.profit);

    // Total payroll/toolbox/karyawan: API workforce lebih otoritatif (mencakup
    // semua company termasuk yang roster-nya tidak terbaca) — lalu dikurangi
    // kontribusi pabrik yang sedang nonaktif.
    if (wfMetrics && !useRosterTotals && !rosterMissing) {
      if (wfMetrics.productionPerHour != null) employeePPPerDay = wfMetrics.productionPerHour * 24;
      if (wfMetrics.wagePerHour != null) {
        payroll = (wfMetrics.wagePerHour + (wfMetrics.managerCostPerHour ?? 0)) * 24;
      }
      if (wfMetrics.toolboxesPerHour != null) toolboxPerDay = wfMetrics.toolboxesPerHour * 24;

      payroll = Math.max(0, payroll - disabledWagesPerDay);
      toolboxPerDay = Math.max(0, toolboxPerDay - disabledToolboxesPerDay);
      employeePPPerDay = Math.max(0, employeePPPerDay - disabledPPPerDay);

      // Jumlah karyawan: API menghitung SEMUA company (termasuk yang nonaktif).
      // Utamakan roster pabrik aktif kalau semuanya terbaca; kalau tidak,
      // kurangi jumlah karyawan pabrik nonaktif dari angka API.
      if (wfMetrics.employeeCount != null) {
        employeeCount = rosterCompanyCount === activeCompanySeen && activeCompanySeen > 0
          ? rosterEmployeeCount
          : Math.max(0, wfMetrics.employeeCount - disabledEmployeeCount);
      }
    }
    // Sama seperti ringkasan in-game: hanya karyawan.
    const totalPP = employeePPPerDay;

    const grossTotal = rows.reduce((s, r) => s + r.profit, 0);
    const netProfit = grossTotal - payroll;

    return {
      rows,
      grossTotal,
      payroll,
      netProfit,
      totalPP,
      toolboxPerDay,
      employeeCount,
      companyCount,
      disabledCount,
      disabledPPPerDay,
      disabledEmployeeCount,
      rosterMissing,
      costPerPP: totalPP > 0 ? payroll / totalPP : 0,
    };
  }, [companies, financialsByCompanyId, rosterByCompanyId, selfWorkByCompany, itemsConfig, marketPrices, wfMetrics]);

  return (
    <div className="animate-fade-in text-slate-200 max-w-7xl mx-auto">
      
      {/* HEADER CONTROLS */}
      <div className="flex justify-between items-center gap-3 mb-4 pb-2 border-b border-slate-800/25 flex-wrap">
        <div className="text-[10px] uppercase tracking-widest font-bold text-slate-500">
          {data?.playerData?.username ? `Pemain: ${data.playerData.username}` : 'Company Analysis'}
        </div>
        <div className="flex items-center gap-3">
          <button 
            onClick={()=>handleAnalyse(true)} 
            disabled={isLoading} 
            className="flex items-center gap-1.5 bg-slate-900 hover:bg-slate-800 border border-slate-800/50 hover:border-slate-700 text-[#e67e22] hover:text-[#f39c12] text-xs font-bold px-3 py-1.5 rounded-lg transition duration-200 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            {isLoading ? 'MEMUAT...' : 'Refresh'}
          </button>
        </div>
      </div>

      {/* ESTIMASI KEUNTUNGAN (agregat semua pabrik) — owner-only */}
      {!isLoading && !isSelf && (
        <div className="bg-slate-900/40 border border-slate-800/50 rounded-xl mb-4 px-3 py-2 text-[10px] text-slate-400 font-mono">
          Melihat pabrik pemain lain — roster karyawan & estimasi keuntungan hanya tersedia untuk akun sendiri.
        </div>
      )}
      {!isLoading && isSelf && profitSummary.companyCount > 0 && (
        <div className="bg-[#0B0C10] border border-slate-800/50 rounded-xl mb-4 overflow-hidden">
          <div className="px-3 py-2 border-b border-slate-800/25 flex items-center justify-between flex-wrap gap-2">
            <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
              <Coins className="w-3.5 h-3.5 text-[#e67e22]" />
              Estimasi Keuntungan
            </span>
            <span className="text-[9px] text-slate-500 font-mono">
              {profitSummary.employeeCount} karyawan · {profitSummary.totalPP.toFixed(1)} PP/hari · toolbox {profitSummary.toolboxPerDay.toFixed(2)}/hari · cost {profitSummary.costPerPP.toFixed(4)}/PP
              {profitSummary.disabledCount > 0 && (
                <span className="text-rose-400/80"> · {profitSummary.disabledCount} pabrik nonaktif (−{profitSummary.disabledPPPerDay.toFixed(1)} PP, {profitSummary.disabledEmployeeCount} karyawan, tidak dihitung)</span>
              )}
            </span>
          </div>

          {profitSummary.rosterMissing && (
            <div className="px-3 py-2 border-b border-amber-900/40 bg-amber-950/20 text-[10px] text-amber-300 font-mono">
              Roster pabrik tidak terbaca — token API kemungkinan bukan milik akun ini. Login ulang supaya angka workforce valid.
            </div>
          )}

          <div className="px-3 py-2 overflow-x-auto">
            <table className="w-full text-[10px] font-mono">
              <thead>
                <tr className="text-slate-500 text-left border-b border-slate-900">
                  <th className="py-1 pr-2 font-normal">Item</th>
                  <th className="py-1 pr-2 font-normal text-right">Jumlah (PP)</th>
                  <th className="py-1 pr-2 font-normal text-right">Harga</th>
                  <th className="py-1 font-normal text-right">Untung</th>
                </tr>
              </thead>
              <tbody>
                {profitSummary.rows.map((r) => (
                  <tr key={r.itemCode} className="border-b border-slate-900/50 last:border-0">
                    <td className="py-0.5 pr-2 text-slate-300 truncate max-w-[150px]">
                      {r.nameId} <span className="text-[8px] text-slate-600 uppercase">({r.itemCode})</span>
                    </td>
                    <td className="py-0.5 pr-2 text-right text-slate-300">{r.totalPP.toFixed(1)}</td>
                    <td className="py-0.5 pr-2 text-right text-slate-500">{r.price.toFixed(4)}</td>
                    <td className={`py-0.5 text-right font-bold ${r.profit >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {r.profit >= 0 ? '+' : ''}{r.profit.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={3} className="pt-2 text-slate-500">Total nilai semua barang</td>
                  <td className="pt-2 text-right text-emerald-400 font-bold">{profitSummary.grossTotal.toFixed(2)}</td>
                </tr>
                <tr>
                  <td colSpan={3} className="text-slate-500">Payroll (gaji karyawan + manager)</td>
                  <td className="text-right text-rose-400 font-bold">−{profitSummary.payroll.toFixed(2)}</td>
                </tr>
                <tr className="border-t border-slate-800/25">
                  <td colSpan={3} className="pt-1 text-slate-200 font-bold uppercase text-[10px]">Profit (keuntungan bersih)</td>
                  <td className={`pt-1 text-right font-bold ${profitSummary.netProfit >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {profitSummary.netProfit >= 0 ? '+' : ''}{profitSummary.netProfit.toFixed(2)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          {profitSummary.netProfit < 0 && (
            <div className="px-3 pb-2 text-[9px] text-amber-400/80">
              ⚠ Hasil di bawah nol — lebih menguntungkan menjual bahan mentah langsung daripada memproduksi.
            </div>
          )}
        </div>
      )}

      {/* COMPANIES LIST */}
      {!isLoading && companies.length > 0 ? (
        <div className="space-y-4">
          {companies.map((comp: any, index: number) => {
            const id = comp?._id || index;
            return (
              <CompanyListItem
                key={id}
                comp={comp}
                regionsDict={regionsDict}
                roster={comp?._id ? (rosterByCompanyId[comp._id] ?? null) : null}
                managerData={comp?._id ? (managerByCompanyId[comp._id] ?? null) : null}
                ppPerSession={userEco?.productionPPPerSession ?? 42}
                productionLevel={userEco?.productionLevel ?? 4}
                energyRegenPerHour={userEco?.energyRegenPerHour ?? 20}
                selfWorkPP={comp?._id ? (selfWorkByCompany[comp._id] || 0) : 0}
                onSelfWorkChange={(val:number)=> comp?._id && setSelfWorkByCompany(prev=>{ const next={...prev, [comp._id]: val}; localStorage.setItem(`warera_selfwork_by_company_${userId||'anon'}`, JSON.stringify(next)); return next; })}
                isExpanded={expandedId === id}
                onToggle={() => setExpandedId(prev => prev === id ? null : id)}
                marketPrices={marketPrices}
                itemsConfig={itemsConfig}
                companyFinancials={comp?._id ? financialsByCompanyId[comp._id] : undefined}
                excludedFromInternal={comp?._id ? !!excludedIds[comp._id] : false}
                onToggleExcludeFromInternal={() => comp?._id && toggleExcludeFromInternal(comp._id)}
                supplyInternalMfg={comp?._id ? internalSupplyIds[comp._id] !== false : true}
                onToggleInternalSupply={() => comp?._id && toggleInternalSupply(comp._id)}
              />
            );
          })}
        </div>
      ) : !isLoading ? (
        <div className="bg-[#12141C] border border-dashed border-slate-800/50 rounded-xl p-8 text-center">
          <Building2 className="w-10 h-10 text-slate-600 mx-auto mb-2.5" />
          <h3 className="text-sm font-bold text-slate-300">Belum ada data perusahaan</h3>
          <p className="text-xs text-slate-500 mt-1 max-w-xs mx-auto">
            Sistem tidak mendeteksi perusahaan di profil ini atau API Token belum terkonfigurasi.
          </p>
        </div>
      ) : (
        <div className="text-center py-12 text-slate-500 text-xs flex flex-col items-center gap-2">
          <RefreshCw className="w-6 h-6 animate-spin text-emerald-500" />
          <span>Menganalisis performa pabrik dan buruh...</span>
        </div>
      )}
    </div>
  );
}

function CompanyListItem({
  comp,
  regionsDict,
  roster,
  managerData,
  selfWorkPP = 0,
  onSelfWorkChange,
  ppPerSession = 30,
  productionLevel = 0,
  energyRegenPerHour = 0,
  isExpanded,
  onToggle,
  marketPrices,
  itemsConfig = {},
  companyFinancials,
  excludedFromInternal,
  onToggleExcludeFromInternal,
  supplyInternalMfg,
  onToggleInternalSupply,
}: any) {
  const isDisabled = Boolean(comp?.disabledAt || comp?.isDisabled || comp?.disabled);

  const aeLevel = Number(comp?.activeUpgradeLevels?.automatedEngine ?? comp?.automatedEngine ?? 0);
  const ppPerDay = AE_PP_PER_DAY[aeLevel] ?? 0;
  
  const storageLevel = Number(comp?.activeUpgradeLevels?.storage ?? comp?.storageLevel ?? comp?.storage?.level ?? 0);
  const maxStorage = storageLevel * 200;

  const currentProduction = Number(comp?.production ?? 0);

  const progressPercent = maxStorage > 0 ? Math.min((currentProduction / maxStorage) * 100, 100) : 0;
  const barColor = progressPercent >= 90 ? 'bg-rose-500' : progressPercent >= 70 ? 'bg-amber-500' : 'bg-emerald-500';

  const regionId = comp?.region;
  const regionData = regionsDict[regionId];
  const countryData = regionData?.countryData;

  // ── Info workforce v0.27 ──
  const breakRoomLevel = Number(comp?.activeUpgradeLevels?.breakRoom ?? comp?.breakRoom ?? 0);
  const employees = Array.isArray(roster?.employees) ? roster.employees : [];
  const employeeCap = typeof roster?.hourly?.cap === 'number' ? roster.hourly.cap : breakRoomLevel;

  return (
    <div className={`border rounded-xl overflow-hidden transition duration-200 ${isDisabled ? 'bg-[#10121A]/50 border-rose-900/30 opacity-80' : 'bg-[#10121A]/80 border-slate-800/50 hover:border-slate-700/80'}`}>
      
      {/* CLICKABLE HEADER */}
      <div 
        onClick={onToggle} 
        className="flex items-center gap-4.5 p-4 cursor-pointer select-none"
      >
        <div className="bg-slate-900/60 p-2.5 rounded-lg border border-slate-800/50 flex items-center justify-center shrink-0">
          <ItemIcon itemCode={comp?.itemCode} size="md" />
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex flex-col xs:flex-row xs:items-center justify-between gap-1 xs:gap-4 pr-2">
            <span className="font-bold text-sm text-white truncate flex items-center gap-2">
              {comp?.name || 'Pabrik Tanpa Nama'}
            </span>
            {isDisabled && (
              <span className="text-xs font-bold font-mono shrink-0 text-rose-400">DIMATIKAN</span>
            )}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 flex items-center gap-2 flex-wrap">
            <span className="uppercase font-bold text-slate-400">
              {(comp?.itemCode ? (GAME_ITEMS[comp.itemCode] || GAME_ITEMS[comp.itemCode.toLowerCase()])?.name : null) || comp?.itemCode || 'Komoditas'}
            </span>
            <span>•</span>
            <span className="flex items-center gap-1">
              <Cpu className="w-3 h-3 text-slate-600" />
              Engine Lv {aeLevel} {ppPerDay ? `(${ppPerDay} PP)` : ''}
            </span>
            <span>•</span>
            <span className="font-mono" title="Stok gudang / kapasitas">
              {currentProduction.toFixed(0)}/{maxStorage}
            </span>
          </div>
        </div>

        {comp?.isFull ? (
          <span className="text-[10px] font-bold text-rose-400 bg-rose-950/20 px-2 py-0.5 border border-rose-900/30 rounded shrink-0">
            FULL
          </span>
        ) : null}

        {/* ESTIMATE (employee.getCompanyEstimate — via roster.hourly, data identik):
            PP/jam, upah/jam, toolbox/jam — sejajar nama company. */}
        {(() => {
          const est = roster?.hourly;
          if (!est || isDisabled) return null;
          const hourlyWage = (Number(est.wageCost) || 0) + (Number(est.managerCost) || 0);
          return (
            <span className="flex items-center gap-2.5 text-[10px] font-mono shrink-0">
              <span className="text-emerald-400" title="Estimasi produksi karyawan (PP per jam, semua boost termasuk)">
                {Number(est.production ?? 0).toFixed(2)} PP/h
              </span>
              <span className="text-rose-400" title="Estimasi upah per jam (karyawan + manager)">
                −{hourlyWage.toFixed(3)}/h
              </span>
              {Number(est.toolboxes) > 0 && (
                <span className="hidden sm:flex items-center gap-0.5 text-amber-400" title="Toolbox ditemukan per jam">
                  <Package className="w-2.5 h-2.5" />{Number(est.toolboxes).toFixed(3)}/h
                </span>
              )}
            </span>
          );
        })()}
        <ChevronDown className={`w-4 h-4 text-slate-500 transition duration-200 shrink-0 ${isExpanded ? 'rotate-180' : ''}`} />
      </div>

      {/* DROPDOWN DETAILS */}
      {isExpanded && (
        <div className="px-4 pb-4 border-t border-slate-800/25 pt-4 bg-[#0a0c10]/40 space-y-4">
          
          {isDisabled && (
            <div className="bg-rose-950/30 border border-rose-900/50 text-rose-300 text-xs p-3 rounded-lg flex items-center gap-2.5">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              <div>
                <span className="font-bold">Company ini sedang DIMATIKAN (disabledAt).</span>
                <p className="text-[11px] text-rose-300/80 mt-0.5">
                  Produksi harian dihentikan (0 PP) dan perusahaan ini tidak diikutsertakan dalam alokasi bahan baku internal maupun perhitungan finansial rantai pasok.
                </p>
              </div>
            </div>
          )}
          
          {/* STRIP INFO RINGKAS: region · pajak · break room · storage */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[10px] font-mono text-slate-500 bg-[#090A0E] border border-slate-800/50 rounded-lg px-3 py-2">
            <span className="flex items-center gap-1">
              <MapPin className="w-3 h-3 text-slate-600" />
              {(() => {
                const code = (countryData?.code || regionData?.countryData?.code || '').toUpperCase();
                const flag = code.length === 2 ? String.fromCodePoint(0x1F1E6 + code.charCodeAt(0)-65, 0x1F1E6 + code.charCodeAt(1)-65) : '';
                const regionName = regionData?.displayName || regionData?.name || regionData?.code || comp?.region || '—';
                return <span className="text-slate-400 not-italic">{flag} {regionName}</span>;
              })()}
            </span>
            {countryData?.taxes?.income != null && (
              <span title="Income tax negara">Tax {countryData.taxes.income}%</span>
            )}
            <span title="Kursi Break Room">Break Room Lv {breakRoomLevel}</span>
            <span title="Core region: +5% per karyawan apapun kewarganegaraannya">
              {employees.length}/{employeeCap} karyawan · core +{employees.length * 5}%
            </span>
            <span className="flex items-center gap-2 flex-1 min-w-[140px]" title="Stok gudang">
              <span className="shrink-0">{currentProduction.toFixed(0)}/{maxStorage}</span>
              <span className="flex-1 h-1 bg-slate-800 rounded-full overflow-hidden">
                <span className={`block h-full ${barColor}`} style={{ width: `${progressPercent}%` }} />
              </span>
              <span className="shrink-0">{progressPercent.toFixed(0)}%</span>
            </span>
          </div>

          {/* ENGINE, EMPLOYEES, SUMMARY (DYNAMIC CALC — mekanik v0.27) */}
          {(() => {
            const rawMarketData = marketPrices[comp?.itemCode];
            const realPrice = typeof rawMarketData === 'number'
              ? rawMarketData
              : (rawMarketData?.avg ?? rawMarketData?.price ?? rawMarketData?.value ?? 0);

            const prod = computeCompanyDailyProduction({
              comp,
              roster,
              itemsConfig,
              selfWorkPP,
            });

            const {
              enginePPPerDay, engineMultiplier, employeeBreakdowns,
              employeesPPPerDay, wagesPerDay, employeeWagesPerDay, managerWagesPerDay,
              totalPP, employeeCount, employeeCap, toolboxesPerHour, dailyProduction,
            } = prod;

            const ppPerUnit = itemsConfig?.[comp?.itemCode]?.productionPoints || 1;

            const itemPrice = realPrice > 0
              ? realPrice
              : (comp?.estimatedValue > 0 && dailyProduction > 0 ? (comp.estimatedValue / dailyProduction) : 0);

            // Pakai hasil alokasi lintas-company (soldQty/materialCost) kalau sudah
            // ada, supaya Revenue cuma menghitung porsi yang BENAR2 terjual (bukan
            // yang dipakai company lain sebagai bahan baku), dan Material Costs
            // masuk sebagai biaya buat company produk. Fallback ke dailyProduction
            // penuh selagi companyFinancials belum siap (masih loading).
            const soldQty = companyFinancials?.soldQty ?? dailyProduction;
            const usedInternallyQty = companyFinancials?.usedInternallyQty ?? 0;
            const materialBreakdown = companyFinancials?.materialBreakdown ?? [];
            const materialCost = companyFinancials?.materialCost ?? 0;

            const grossRevenue = soldQty * itemPrice;
            const upkeep = wagesPerDay + materialCost;
            const netProfit = grossRevenue - upkeep;

            // Tampilkan jumlah unit dengan pembulatan ke bawah supaya konsisten
            // (produksi 5.76 -> 5 Fish), dan hitung revenue/profit dari unit bulat
            // itu agar baris "N units × harga = +X" selalu akurat.
            const floorQty = (q: number) => Math.max(0, Math.floor(q));
            const shownDailyProduction = floorQty(dailyProduction);
            const shownUsedInternallyQty = floorQty(usedInternallyQty);
            const shownSoldQty = floorQty(soldQty);
            const shownGrossRevenue = shownSoldQty * itemPrice;
            // At-cost refund dari pabrik: unit yang dipasok internal dibayar sebesar
            // biaya produksinya (upah per unit), bukan harga market. Jadi saat produksi
            // dijadikan bahan baku pabrik, uang tidak "hilang" dan net profit berubah.
            const rawUnitCost = dailyProduction > 0 ? wagesPerDay / dailyProduction : 0;
            const mfgRefund = shownUsedInternallyQty > 0 ? shownUsedInternallyQty * rawUnitCost : 0;
            const shownNetProfit = shownGrossRevenue - upkeep + mfgRefund;

            const isRawCompany = itemsConfig?.[comp?.itemCode]?.type === 'raw';
            const itemConfig = itemsConfig?.[comp?.itemCode] || GAME_ITEMS[comp?.itemCode];
            const itemName = itemConfig?.name || comp?.itemCode || '';

            return (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">

                {/* COLUMN 1: WORKFORCE (karyawan NPC v0.27) */}
                <div className="bg-[#090A0E] border border-slate-800/50 p-3 rounded-lg">
                  <div>
                    <div className="text-xs font-bold text-slate-300 mb-2 flex items-center justify-between border-b border-slate-900 pb-2">
                      <span className="flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5 text-indigo-400" />
                        Karyawan ({employeeCount}{employeeCap !== null ? `/${employeeCap}` : ''})
                      </span>
                      <span className="flex items-center gap-1 text-[10px] font-mono font-normal text-slate-500" title={`Automated Engine Lv ${prod.aeLevel}${engineMultiplier !== 1 ? ` × ${engineMultiplier} (Talks to Machines)` : ''}`}>
                        <Cpu className="w-3 h-3 text-cyan-400" />
                        Engine Lv {prod.aeLevel} · +{enginePPPerDay.toFixed(0)} PP/hari
                      </span>
                    </div>
                    {(() => {
                      // Manager (v0.27): satu slot per company, unlock Lv 10.
                      // +2% output per poin Management (cap +22% manager, +44% gabung owner).
                      // Upah per poin Management, wajib 80-120% dari rata-rata pasar.
                      // Field name belum terdokumentasi → mapping defensif.
                      const hasManager = managerData && typeof managerData === 'object' && managerData._id;
                      const mgrName = hasManager
                        ? (managerData.__username || managerData.name || managerData.username || managerData.user?.username || 'Manager Terdaftar')
                        : null;
                      const mgrAvatar = hasManager ? (managerData.__avatarUrl || '') : '';
                      const mgrPoints = hasManager
                        ? (Number(managerData.managementLevel) || Number(managerData.points) || 0)
                        : 0;
                      // v0.27: +2% per poin, Top Lv 10 punya 11 poin = +22%.
                      const mgrBoost = hasManager 
                        ? (Number(managerData.productionBonusPercent) || Math.min(mgrPoints * MANAGEMENT_PERCENT_PER_POINT, 22))
                        : 0;
                      const mgrWageHourly = Number(managerData?.hourlyWage) || roster?.hourly?.managerCost || 0;
                      if (roster == null && !hasManager) return null;
                      return (
                        <div className={`mb-2 rounded px-2 py-1.5 border ${hasManager ? 'bg-indigo-950/30 border-indigo-900/60' : 'bg-slate-900/30 border-slate-900/70'}`}>
                          <div className="flex justify-between gap-2 items-center">
                            <span className="text-[10px] font-bold uppercase tracking-wide flex items-center gap-1 text-indigo-300 min-w-0">
                              {mgrAvatar ? (
                                <img src={mgrAvatar} alt="" className="w-4 h-4 rounded-full border border-indigo-800 object-cover shrink-0" loading="lazy" />
                              ) : (
                                <Percent className="w-3 h-3 shrink-0" />
                              )}
                              <span className="truncate">{hasManager ? `Manager: ${mgrName}` : 'Manager: —'}</span>
                            </span>
                            {hasManager && mgrPoints > 0 && (
                              <span className="text-[9px] font-mono text-emerald-400 whitespace-nowrap">+{mgrBoost}% output</span>
                            )}
                          </div>
                          <div className="text-[8.5px] text-slate-500 mt-0.5 font-mono">
                            {hasManager ? (
                              <>
                                <span>Management {mgrPoints} poin · boost +{mgrBoost}%</span>
                                <span> · wage −{(mgrWageHourly * 24).toFixed(3)}/hari</span>
                                {(Number(managerData.unpaidHours) || 0) > 0 && (
                                  <span className="text-rose-400"> · unpaid {managerData.unpaidHours} jam!</span>
                                )}
                                <span> · care 1 karyawan/hari</span>
                                {managerData.hasPendingRateReduction === true && <span className="text-amber-400"> · rate cut pending</span>}
                              </>
                            ) : (
                              'Belum ada manager — hire di Manager Market (unlock Lv 10), +2% output per poin'
                            )}
                          </div>
                        </div>
                      );
                    })()}
                    {roster == null ? (
                      <span className="block text-[11px] text-slate-500 italic mt-2">
                        Roster karyawan tidak terbaca — hanya company milik sendiri (owner token) yang menampilkan detail karyawan NPC.
                      </span>
                    ) : employeeBreakdowns.length === 0 ? (
                      <span className="block text-[11px] text-slate-500 italic mt-2">
                        Belum ada karyawan. Break Room Lv {breakRoomLevel} menampung {employeeCap ?? breakRoomLevel} karyawan.
                      </span>
                    ) : (
                      <div className="space-y-1.5 max-h-[260px] overflow-y-auto pr-1">
                        {employeeBreakdowns.map((e: any, i: number) => {
                          const empName = e?.name || `Karyawan #${i + 1}`;
                          const happyColor = e.happiness >= 50 ? 'text-emerald-400' : e.happiness >= 30 ? 'text-amber-400' : 'text-rose-400';
                          const bonusSources = (e?.productionBonus?.contributions || [])
                            .map((c: any) => `${c.source} ${c.percent >= 0 ? '+' : ''}${Number(c.percent).toFixed(1)}%`)
                            .join(' · ');
                          const warn = [];
                          if (e.happiness < 30 || (e.quitChance ?? 0) > 0) warn.push(`⚠ resign risk (happy ${e.happiness.toFixed(0)}${e.quitChance > 0 ? ` · ${e.quitChance}%/cek` : ''})`);
                          if ((e?.retireInDays ?? 999) <= 10) warn.push(`⚠ pensiun ${e.retireInDays} hari`);
                          return (
                            <div key={e._id || i} className="border-b border-slate-900/55 pb-1.5 last:border-0">
                              <div className="flex justify-between gap-2 items-center" title={bonusSources || undefined}>
                                <div className="flex flex-col min-w-0">
                                  <span className="text-slate-200 font-medium truncate text-[11px]">{empName}</span>
                                  {(() => {
                                    const tool = e?.toolItem;
                                    const toolStatus = e?.toolStatus;
                                    if (!tool) return null;
                                    const meta = tool.code ? (GAME_ITEMS[tool.code] || GAME_ITEMS[tool.code.toLowerCase()]) : null;
                                    const toolName = meta?.name || tool.code || 'Tool';
                                    const rarity = String(meta?.rarity || '').toLowerCase();
                                    const rarityColors: Record<string, string> = {
                                      common: 'text-slate-500',
                                      uncommon: 'text-emerald-500',
                                      rare: 'text-blue-500',
                                      epic: 'text-purple-500',
                                      legendary: 'text-orange-500',
                                      mythic: 'text-pink-500'
                                    };
                                    const color = rarityColors[rarity] || 'text-slate-500';
                                    return (
                                      <div className={`flex items-center gap-1 text-[8.5px] ${color}`} title={`${toolName}${rarity ? ` (${rarity})` : ''} · bonus +${toolStatus?.bonusPercent ?? 0}% · state ${tool.state?.toFixed(1)}%`}>
                                        <Wrench className="w-2.5 h-2.5" />
                                        <span className="truncate max-w-[120px]">{toolName}</span>
                                        <span className="text-emerald-500 font-mono">+{toolStatus?.bonusPercent ?? 0}%</span>
                                        <span className="opacity-60">{tool.state?.toFixed(1)}%</span>
                                      </div>
                                    );
                                  })()}
                                </div>
                                <span className="text-emerald-400 font-bold font-mono whitespace-nowrap text-[10px]">+{e.dailyPP.toFixed(1)} PP/hari</span>
                              </div>
                              <div className="flex justify-between gap-2 text-[9px] text-slate-500">
                                <span className="font-mono">
                                  P{e.statProduction} L{e.statLuck} R{e.statResponsibility} · {e?.age ?? '—'}th
                                  {(e?.potentialMax ?? 0) > 0 && <span className="text-slate-600"> · pot {e?.potential ?? 0}/{e.potentialMax}</span>}
                                  <span className="text-slate-600"> · exp {(e?.wageExpectation ?? 0).toFixed(2)}</span>
                                </span>
                                <span className="font-mono whitespace-nowrap">
                                  <span className="text-rose-400">−{e.dailyWage.toFixed(3)}/hari</span>
                                  {' '}<Heart className={`inline w-2.5 h-2.5 ${happyColor}`} />
                                  <span className={happyColor}>{e.happiness.toFixed(0)}</span>
                                </span>
                              </div>
                              {(e?.productionBonus?.contributions?.length ?? 0) > 0 && (
                                <div className="text-[8px] font-mono text-slate-600 mt-0.5 truncate" title={bonusSources}>
                                  {e.productionBonus.contributions.map((c: any, ci: number) => (
                                    <span key={ci} className="mr-1.5">
                                      {c.source} <span className={c.percent >= 0 ? 'text-emerald-600' : 'text-rose-500'}>{c.percent >= 0 ? '+' : ''}{Number(c.percent).toFixed(0)}%</span>
                                    </span>
                                  ))}
                                </div>
                              )}
                              {(Array.isArray(e?.traits) && e.traits.length > 0) && (
                                <div className="flex flex-wrap gap-1 mt-1">
                                  {e.traits.map((t: any, ti: number) => {
                                    const code = String(t?.code || t);
                                    const TraitIcon = TRAIT_ICON_COMPONENTS[getTraitIconName(code)] ?? Sparkles;
                                    return (
                                      <span key={ti} className={`flex items-center gap-0.5 text-[8.5px] font-medium border rounded px-1 py-[1px] cursor-help ${traitColor(code)}`} title={traitLabel(code)}>
                                        <TraitIcon className="w-2.5 h-2.5" />
                                        {traitLabel(code)}
                                      </span>
                                    );
                                  })}
                                </div>
                              )}
                              {warn.length > 0 && (
                                <div className="text-[8.5px] text-rose-400 font-bold mt-0.5">{warn.join(' · ')}</div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  {employeeBreakdowns.length > 0 && (
                    <div className="pt-1.5 border-t border-slate-900 mt-1.5 text-[9px] font-mono text-slate-500 flex flex-wrap gap-x-3">
                      <span>Σ karyawan <span className="text-emerald-400">+{employeesPPPerDay.toFixed(1)} PP/hari</span></span>
                      {toolboxesPerHour > 0 && <span>toolbox {(toolboxesPerHour * 24).toFixed(1)}/hari</span>}
                      <span>upah <span className="text-rose-400">−{(employeeWagesPerDay + managerWagesPerDay).toFixed(3)}/hari</span></span>
                    </div>
                  )}
                </div>

                {/* COLUMN 2: DAILY SUMMARY */}
                <div className="bg-[#090A0E] border border-slate-800/50 p-3 rounded-lg">
                  <div className="text-xs font-bold text-slate-300 mb-2 flex items-center justify-between border-b border-slate-900 pb-2">
                    <span className="flex items-center gap-1.5">
                      <TrendingUp className="w-3.5 h-3.5 text-[#e67e22]" />
                      Ringkasan Harian
                    </span>
                    <span className="text-[10px] font-mono font-normal text-slate-500">
                      Σ {totalPP.toFixed(1)} PP/hari
                    </span>
                  </div>
                  {/* Breakdown PP: engine + karyawan + self-work */}
                  <div className="text-[9px] font-mono text-slate-500 flex flex-wrap gap-x-2.5 gap-y-0.5 mb-2" title="Sumber PP per hari">
                    <span>Engine <span className="text-cyan-400">+{enginePPPerDay.toFixed(0)}</span></span>
                    <span>Karyawan <span className="text-indigo-400">+{employeesPPPerDay.toFixed(1)}</span></span>
                    <span>Self-work <span className="text-[#f5c542]">+{(Number(selfWorkPP) || 0).toFixed(0)}</span></span>
                  </div>
                  <div className="flex flex-col gap-1.5 mb-2 p-1.5 rounded bg-slate-900/40 border border-slate-800/50">
                    <div className="flex items-center justify-between text-[9px] font-mono text-slate-500">
                      <span title="PP per sesi kerja = skill Production value (30 lv0 → 60 lv10)">
                        PP/sesi <span className="text-emerald-400">{ppPerSession}</span>
                        <span className="text-slate-600"> (Prod Lv {productionLevel})</span>
                      </span>
                      <span title="Regen energi per jam × 24 = energi maksimum per hari">
                        regen <span className="text-slate-300">{energyRegenPerHour}/jam</span>
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="flex flex-col gap-0.5 flex-1" title="Energi yang dipakai self-work per hari (10 energi = 1 sesi).">
                        <span className="text-[9px] text-[#f5c542] uppercase font-bold">Energy/hari</span>
                        <input 
                          type="number" min={0} step={10}
                          value={ppPerSession > 0 ? Math.round(((Number(selfWorkPP) || 0) / ppPerSession) * 10) : 0}
                          onChange={e => { 
                            const eVal = Math.max(0, Number(e.target.value));
                            if(onSelfWorkChange) onSelfWorkChange((eVal / 10) * ppPerSession); 
                          }} 
                          className="w-full bg-slate-900 border border-slate-700 rounded px-1 py-0.5 text-xs font-mono text-white" 
                        />
                      </label>
                      <div className="text-[9px] font-mono text-slate-500 pt-3 whitespace-nowrap">
                        {ppPerSession > 0 ? Math.floor((Number(selfWorkPP) || 0) / ppPerSession) : 0} sesi
                        {' = '}<span className="text-emerald-400">+{Number(selfWorkPP || 0).toFixed(0)} PP</span>
                      </div>
                    </div>
                  </div>
                  {isRawCompany ? (
                    <>
                      <label
                        className="flex items-center justify-between gap-2 mb-2 py-1 px-2 bg-slate-900/40 border border-slate-800/50 rounded cursor-pointer select-none text-[10px]"
                        title="Centang: hasil produksi dipakai sebagai bahan baku pabrik internal (supply ke pabrik). Tidak dicentang: seluruh produksi dihitung terjual ke market."
                      >
                        <span className="text-slate-300 font-medium">Supply ke pabrik
                          <span className="text-slate-500 font-normal"> · {excludedFromInternal ? 'jual ke market' : 'bahan internal'}</span>
                        </span>
                        <input
                          type="checkbox"
                          checked={!excludedFromInternal}
                          onChange={onToggleExcludeFromInternal}
                          onClick={(e) => e.stopPropagation()}
                          className="accent-indigo-500 w-3.5 h-3.5 cursor-pointer shrink-0"
                        />
                      </label>

                      {excludedFromInternal ? (
                        <>
                          <DetailRow label="Units produced" value={`${shownDailyProduction} ${itemName}`} />
                          <DetailRow label="Market price / unit" value={<>{itemPrice.toFixed(3)} <CurrencyIcon /></>} />
                          <DetailRow label="Revenue" value={<>+{shownGrossRevenue.toFixed(3)} <CurrencyIcon /></>} valueColor="text-emerald-400" />
                        </>
                      ) : (
                        <>
                          <DetailRow label="Production" value={`${shownDailyProduction} ${itemName}/day`} />
                          {shownUsedInternallyQty > 0 && (
                            <DetailRow
                              label="→ Bahan yang dipakai untuk produksi pabrik internal"
                              value={`${shownUsedInternallyQty} units`}
                              valueColor="text-amber-400"
                            />
                          )}
                          {shownSoldQty > 0 && (
                            <DetailRow
                              label="→ Surplus Jika Dijual ke Market"
                              value={<>{shownSoldQty} units × {itemPrice.toFixed(3)} = <span className="text-emerald-400">+{shownGrossRevenue.toFixed(3)}</span> <CurrencyIcon /></>}
                            />
                          )}
                          {mfgRefund > 0.0001 && (
                            <DetailRow
                              label="→ MFG at-cost refund"
                              value={<>+{mfgRefund.toFixed(3)} <CurrencyIcon /></>}
                              valueColor="text-emerald-400"
                            />
                          )}
                        </>
                      )}

                      <DetailRow label="Wage Costs" value={<>-{wagesPerDay.toFixed(3)} <CurrencyIcon /></>} valueColor="text-rose-400" />
                      <div className="border-t border-slate-900 my-1.5"></div>
                      <DetailRow
                        label="Net Profit / day"
                        value={<>{shownNetProfit >= 0 ? '+' : ''}{shownNetProfit.toFixed(3)} <CurrencyIcon /></>}
                        valueColor={shownNetProfit >= 0 ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}
                        isBold={true}
                      />
                    </>
                  ) : (
                    <>
                      <DetailRow label="Units produced" value={`${shownDailyProduction} ${itemName}`} />
                      <DetailRow label="Market price / unit" value={<>{itemPrice.toFixed(3)} <CurrencyIcon /></>} />

                      {/* Finished goods: pilih supply internal atau market. */}
                      {Array.isArray(materialBreakdown) && materialBreakdown.length > 0 && (
                        <label
                          className="flex items-center justify-between gap-2 mt-1 mb-2 py-1 px-2 bg-slate-900/40 border border-slate-800/50 rounded cursor-pointer select-none text-[10px]"
                          title="ON: gunakan hasil produksi bahan mentah sendiri sebagai input bila tersedia. OFF: seluruh bahan mentah dihitung memakai harga market."
                        >
                          <span className="text-slate-300 font-medium">Supply Internal MFG
                            <span className="text-slate-500 font-normal"> · {supplyInternalMfg ? 'pakai internal' : 'beli market'}</span>
                          </span>
                          <input
                            type="checkbox"
                            checked={!!supplyInternalMfg}
                            onChange={onToggleInternalSupply}
                            onClick={(e) => e.stopPropagation()}
                            className="accent-indigo-500 w-3.5 h-3.5 cursor-pointer shrink-0"
                          />
                        </label>
                      )}

                      {shownUsedInternallyQty > 0 && (
                        <DetailRow label="Untuk Produksi" value={`-${shownUsedInternallyQty}/day`} valueColor="text-amber-400" />
                      )}

                      <div className="border-t border-slate-900 my-2"></div>
                      <DetailRow label="Revenue" value={<>+{shownGrossRevenue.toFixed(3)} <CurrencyIcon /></>} valueColor="text-emerald-400" />
                      <DetailRow label="Wage costs" value={<>-{wagesPerDay.toFixed(3)} <CurrencyIcon /></>} valueColor="text-rose-400" />

                      {materialBreakdown.length > 0 && (
                        <div className="mt-1 mb-1 px-2 py-1 rounded bg-slate-900/30 border border-slate-900/70">
                          <div className="flex justify-between text-[9px] font-mono text-slate-500 border-b border-slate-900/70 pb-0.5 mb-0.5">
                            <span className="uppercase tracking-wide">Material</span>
                            <span className="text-rose-400">Σ −{materialCost.toFixed(3)}</span>
                          </div>
                          {materialBreakdown.map((m: any) => (
                            <div
                              key={m.itemCode}
                              className="flex justify-between gap-2 items-center text-[9px] py-0.5 border-b border-slate-900/60 last:border-0"
                              title={`Market: ${m.marketPrice.toFixed(3)} · Internal: ${m.internalPrice.toFixed(3)} · Internal qty: ${m.internalQty.toFixed(1)} · Market qty: ${m.marketQty.toFixed(1)}`}
                            >
                              <span className="text-slate-400 truncate">
                                {(m.itemCode ? (GAME_ITEMS[m.itemCode] || GAME_ITEMS[m.itemCode.toLowerCase()])?.name : null) || m.itemCode}
                                <span className="text-slate-600 font-mono"> ×{m.qty.toFixed(1)}u</span>
                                {m.internalQty > 0.001 && <span className="text-emerald-600"> ✓int</span>}
                              </span>
                              <span className={m.cost > 0.001 ? 'text-rose-400 font-mono' : 'text-emerald-400 font-mono'}>
                                {m.cost > 0.001 ? `−${m.cost.toFixed(3)}` : 'Free'}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="border-t border-slate-900 my-1.5"></div>
                      <DetailRow 
                        label="Net Profit / day" 
                        value={<>{shownNetProfit >= 0 ? '+' : ''}{shownNetProfit.toFixed(3)} <CurrencyIcon /></>} 
                        valueColor={shownNetProfit >= 0 ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}
                        isBold={true}
                      />
                    </>
                  )}
                </div>

              </div>
            );
          })()}

        </div>
      )}

    </div>
  );
}

interface DetailRowProps {
  label: string;
  value: React.ReactNode;
  valueColor?: string;
  isBold?: boolean;
}

function DetailRow({ label, value, valueColor = 'text-slate-200', isBold = false }: DetailRowProps) {
  return (
    <div className="flex justify-between items-center text-[11px] py-1">
      <span className="text-slate-500">{label}</span>
      <span className={`font-mono flex items-center gap-1 ${isBold ? 'font-bold' : ''} ${valueColor}`}>{value}</span>
    </div>
  );
}