import type { WorkforceEmployee } from '../../types';
import {
  computeEmployeeDaily,
  HOURS_PER_DAY,
  PP_PER_PRODUCTION_POINT,
} from '../../components/production';

/** Asumsi saat angka pasti belum tersedia dari game. */
export const OPT_DAYS = 30;
export const MIN_PLAN_GAIN_BTC = 3;
export const MIN_PLAN_GAIN_PER_DAY = MIN_PLAN_GAIN_BTC / OPT_DAYS;
export const SPEC_POINT_PERCENT = 0.01;
export const SPEC_MAX = 20;

/**
 * Item yang bisa diproduksi dengan tiap keluarga tool.
 * Tool tidak terikat company/negara, tapi hanya aktif di item yang cocok.
 */
export const TOOL_ALLOWED_ITEMS: Record<string, string[]> = {
  hammer: ['steel', 'concrete'],
  caliper: ['lightAmmo', 'ammo', 'heavyAmmo'],
  skillet: ['bread', 'steak', 'cookedFish'],
  flask: ['oil', 'paper', 'cocain'], // cocain = pill
  pickaxe: ['limestone', 'iron', 'lead', 'oil'],
  sickle: ['grain', 'livestock', 'coca', 'wood', 'fish'], // coca = mysterious plant
};

export function toolFamily(toolCode: string | null | undefined): string {
  return String(toolCode || '').toLowerCase().replace(/[0-9]+$/, '');
}

export function toolAllowedItems(toolCode: string | null | undefined): string[] {
  return TOOL_ALLOWED_ITEMS[toolFamily(toolCode)] ?? [];
}

/** Biaya pindah company dari config game (`company.moveCost`). */
export const COMPANY_MOVE_COST = 5;
/** Bonus produksi flat region core (terlihat di productionBonus: coreRegion 5%). */
export const CORE_REGION_PERCENT = 5;

export type PlanStepKind = 'move' | 'swap' | 'tool';
export type EmployeeStatus = 'Bad' | 'Mediocre' | 'Good' | 'Excellent';

export interface PlanToolInfo {
  code: string;
  label: string;
  percent: number;
}

export interface PlanStep {
  order: number;
  kind: PlanStepKind;
  /** Nama karyawan yang pindah / menerima alat. */
  name?: string;
  /** Nama pasangan pada swap. */
  otherName?: string;
  from?: string;
  to?: string;
  /** ID company asal/tujuan untuk mencocokkan swap. */
  fromId?: string;
  toId?: string;
  fromItem?: string;
  toItem?: string;
  /** PP/hari di seat baru. */
  ppAfter?: number;
  /** Perubahan PP/hari dari langkah ini. */
  ppDelta?: number;
  /** Perubahan profit per hari (satuan gold/BTC). */
  goldDelta?: number;
  tool?: PlanToolInfo;
  toolAction?: 'handOver' | 'takeOff';
  giverName?: string;
}

export interface PlanEmployee {
  wareraId: string;
  name: string;
  countryCode: string;
  company: string;
  companyDisabled: boolean;
  status: EmployeeStatus;
  /** PP/hari tanpa spesialisasi & tool. */
  baseProductionPerDay: number;
  netProfitPerDay: number;
  trainingsLeft: number | null;
  productionPerDay: number;
  /** Potensi PP/hari bila pindah ke seat aktif (khusus karyawan pabrik paused). */
  potentialProductionPerDay: number;
  wagePerDay: number;
  toolCode: string | null;
}

export interface OptDiagnostics {
  companies: number;
  employees: number;
  fullCompanies: number;
  countries: number;
  pricedItems: number;
  zeroPPEmployees: number;
  candidateMoves: number;
  candidateSwaps: number;
  /** Pabrik nonaktif (paused) dan karyawannya. */
  pausedCompanies: number;
  pausedEmployees: number;
  /** PP/hari potensial karyawan pabrik paused bila seat-nya aktif. */
  pausedPPPerDay: number;
  /** Jumlah langkah rencana yang memindahkan karyawan keluar dari pabrik paused. */
  pausedMoves: number;
  /** Total kursi kosong di pabrik aktif (yang bisa menerima mutasi). */
  freeActiveSeats: number;
}

export interface PausedSwapPair {
  paused: PlanEmployee;
  active: PlanEmployee;
}

/** Data region minimum untuk menghitung trait geografis. */
export interface OptRegionInfo {
  countryId: string;
  countryCode: string;
  /** Nama region untuk tampilan opsi relokasi. */
  name?: string;
  /** Region inti: terhubung ke ibukota (`isLinkedToCapital`). */
  core: boolean;
}

/**
 * Pilihan untuk karyawan yang trait-nya bergantung negara/region:
 * pindahkan pabrik ke homeland core, atau pecat karyawannya.
 */
export interface RelocationOption {
  companyId: string;
  companyName: string;
  itemCode: string;
  /** Kode negara tempat pabrik sekarang. */
  currentCountry: string;
  /** Kode negara asal karyawan yang memicu opsi. */
  homeCountry: string;
  targetRegion: string;
  /** Nama karyawan yang trait-nya berubah. */
  employees: string[];
  currentPPPerDay: number;
  targetPPPerDay: number;
  ppDelta: number;
  /** Gain pabrik per hari bila direlokasi (semua karyawan dihitung). */
  relocateGainPerDay: number;
  moveCost: number;
  /** Gain 30 hari setelah biaya pindah. */
  relocateNet30: number;
  /** Gain per hari bila karyawan terdampak dipecat. */
  fireGainPerDay: number;
  fireNet30: number;
  verdict: 'relocate' | 'fire' | 'keep';
  reason: string;
}

export interface OptResult {
  steps: PlanStep[];
  employees: PlanEmployee[];
  /** Opsi relokasi pabrik vs pecat karyawan bertrait geografis. */
  relocations: RelocationOption[];
  /** Gain per hari (satuan gold), asumsi spesialisasi tumbuh s.d. cap 30 hari. */
  gainPerDay: number;
  /** Perkiraan gain langsung dengan spesialisasi saat ini (tanpa pertumbuhan). */
  immediateGainPerDay: number;
  baselineProfitPerDay: number;
  finalProfitPerDay: number;
  baselinePPPerDay: number;
  finalPPPerDay: number;
  iterations: number;
  diagnostics: OptDiagnostics;
}

export interface OptCompany {
  id: string;
  name: string;
  itemCode: string;
  region: string;
  country: string;
  countryCode: string;
  /** ID negara (dibandingkan dengan `employee.nationality`). */
  countryId?: string;
  /** Region inti/terhubung ibukota. */
  isCoreRegion?: boolean;
  disabled: boolean;
  cap: number | null;
  employees: WorkforceEmployee[];
}

export interface OptContext {
  priceByItem: Record<string, number>;
  ppPerUnitByItem: Record<string, number>;
  countryByRegion: Record<string, string>;
  /** regionId → negara + status core. Dipakai trait patriot/expat/homesick. */
  regionInfo?: Record<string, OptRegionInfo>;
  /** Resep bahan baku per item (code → rasio per unit output). */
  needsByItem?: Record<string, Record<string, number>>;
}

interface EmpState {
  emp: WorkforceEmployee;
  companyId: string;
  companyName: string;
  itemCode: string;
  country: string;
  countryCode: string;
  companyDisabled: boolean;
  /** ID negara company + status core region. */
  countryId: string;
  isCoreRegion: boolean;
  /** Stat produksi total (termasuk kontribusi trait flat). */
  statProduction: number;
  /** Total bonus produksi persen saat ini (happiness, tool, trait persen, dll). */
  bonusTotal: number;
  happiness: number;
  /** Kode trait mentah (lowercase). */
  traits: string[];
  /** Negara asal karyawan (ID), kalau tersedia. */
  nationality: string | null;
  /** Produksi efektif sekarang — 0 kalau pabrik nonaktif (paused). */
  ppDay: number;
  /** Produksi bila seat aktif — dipakai untuk menghitung PP di seat tujuan. */
  refPPDay: number;
  basePPDay: number;
  wageDay: number;
  specByItem: Record<string, number>;
  quickStudy: boolean;
  toolCode: string | null;
  /** Bonus produksi tool dalam persen. */
  toolBonusPct: number;
  /** Item company tempat tool ini bisa aktif. */
  toolAllowedItems: string[];
}

function traitCodes(emp: WorkforceEmployee): string[] {
  return Array.isArray(emp.traits)
    ? emp.traits.map((t) => String(t?.code || '').toLowerCase()).filter(Boolean)
    : [];
}

/**
 * Efek trait yang bergantung negara/region.
 * - patriot: +2 produksi, +10 happiness di core region negara sendiri.
 * - expat: +2 produksi saat kerja di luar negara asal.
 * - homesick: -2 produksi, -10 happiness saat kerja di luar negara asal.
 * Efek flat masuk stat produksi; happiness dihitung sebagai +1% produksi/poin
 * oleh `productionBonus`, jadi disimpan terpisah.
 */
function regionTraitEffect(
  traits: string[],
  nationality: string | null,
  workCountryId: string,
  workCore: boolean,
): { flat: number; happy: number } {
  let flat = 0;
  let happy = 0;
  if (!nationality || !workCountryId) return { flat, happy };

  const abroad = nationality !== workCountryId;
  if (abroad) {
    if (traits.includes('expat')) flat += 2;
    if (traits.includes('homesick')) {
      flat -= 2;
      happy -= 10;
    }
  } else if (workCore && traits.includes('patriot')) {
    flat += 2;
    happy += 10;
  }
  return { flat, happy };
}

/** PP/hari bila karyawan dipindah ke negara/region lain (trait region saja). */
function ppForRegion(s: EmpState, countryId: string, isCore: boolean): number {
  const cur = regionTraitEffect(s.traits, s.nationality, s.countryId, s.isCoreRegion);
  const tgt = regionTraitEffect(s.traits, s.nationality, countryId, isCore);
  const stat = Math.max(0, s.statProduction - cur.flat + tgt.flat);
  const bonus =
    s.bonusTotal +
    (tgt.happy - cur.happy) +
    ((isCore ? CORE_REGION_PERCENT : 0) - (s.isCoreRegion ? CORE_REGION_PERCENT : 0));
  return PP_PER_PRODUCTION_POINT * stat * (1 + bonus / 100) * HOURS_PER_DAY;
}

function specEnd(start: number, quickStudy: boolean, days = OPT_DAYS): number {
  return Math.min(SPEC_MAX, start + days * (quickStudy ? 2 : 1));
}

function specFactor(points: number): number {
  return 1 + Math.max(0, points) * SPEC_POINT_PERCENT;
}

function makeState(emp: WorkforceEmployee, company: OptCompany): EmpState {
  const d = computeEmployeeDaily(emp);
  const traits = traitCodes(emp);
  const specRaw = (emp.specializations || {}) as Record<string, number>;
  const specByItem: Record<string, number> = {};
  for (const [code, val] of Object.entries(specRaw)) {
    const n = Number(val);
    if (Number.isFinite(n)) specByItem[code] = n;
  }

  // Tool punya keluarga (hammer/caliper/skillet/flask/pickaxe/sickle) dan hanya
  // aktif di item company yang cocok. Tool bisa dipakai lintas company/negara.
  const tool = emp.toolItem || null;
  const toolCode = tool?.code ? String(tool.code) : null;
  const allowedItems = toolAllowedItems(toolCode);
  const bonus = Number(emp.toolStatus?.bonusPercent ?? emp.toolStatus?.rolledPercent ?? 0) || 0;
  const toolActiveHere = Boolean(toolCode) && allowedItems.includes(company.itemCode);

  // API mengosongkan estimate.production saat pabrik paused. Pakai stat
  // produksi sebagai potensi supaya karyawannya tetap bisa dihitung pindah.
  // refPPDay disimpan TANPA bonus tool supaya bisa dikalikan ulang sesuai
  // kecocokan tool dengan item company tujuan.
  const statPP = d.statProduction * PP_PER_PRODUCTION_POINT * HOURS_PER_DAY;
  const noToolDailyPP = d.dailyPP / (toolActiveHere ? 1 + bonus / 100 : 1);
  const potentialPP =
    company.disabled && !(d.dailyPP > 0) ? statPP : noToolDailyPP;

  return {
    emp,
    companyId: company.id,
    companyName: company.name,
    itemCode: company.itemCode,
    country: company.country,
    countryCode: company.countryCode,
    countryId: String(company.countryId || ''),
    isCoreRegion: Boolean(company.isCoreRegion),
    statProduction: d.statProduction,
    bonusTotal: Number(emp.productionBonus?.total) || 0,
    happiness: d.happiness,
    traits,
    nationality: emp.nationality ? String(emp.nationality) : null,
    companyDisabled: company.disabled,
    // Pabrik nonaktif tidak memproduksi & tidak membayar upah, jadi kontribusi
    // sekarang nol. refPPDay menyimpan potensi produksi bila seat-nya aktif.
    ppDay: company.disabled ? 0 : d.dailyPP,
    refPPDay: potentialPP,
    // PP tanpa spesialisasi & tool: production stat × 0.25 × 24.
    basePPDay: d.statProduction * 0.25 * 24,
    wageDay: d.dailyWage,
    specByItem,
    quickStudy: traits.includes('quickstudy'),
    toolCode,
    toolBonusPct: bonus,
    toolAllowedItems: allowedItems,
  };
}

function ppForCompanyAt(s: EmpState, itemCode: string, days: number): number {
  const curSpec = s.specByItem[s.itemCode] ?? 0;
  const tgtSpec = s.specByItem[itemCode] ?? 0;

  const curPts = specEnd(curSpec, s.quickStudy, days);
  const tgtPts = specEnd(tgtSpec, s.quickStudy, days);

  // refPPDay = produksi tanpa bonus tool. Bonus hanya aktif kalau tool cocok
  // dengan item company tujuan.
  const toolFactor =
    s.toolCode && s.toolAllowedItems.includes(itemCode)
      ? 1 + s.toolBonusPct / 100
      : 1;

  return s.refPPDay * (specFactor(tgtPts) / specFactor(curPts)) * toolFactor;
}

function ppForCompany(s: EmpState, itemCode: string): number {
  return ppForCompanyAt(s, itemCode, OPT_DAYS);
}

/** PP di company sekarang, termasuk tool bila item-nya cocok. */
function ppAtHome(s: EmpState): number {
  const toolFactor =
    s.toolCode && s.toolAllowedItems.includes(s.itemCode)
      ? 1 + s.toolBonusPct / 100
      : 1;
  return s.refPPDay * toolFactor;
}

function valuePerPP(itemCode: string, ctx: OptContext): number {
  const price = ctx.priceByItem[itemCode] ?? 0;
  const ppu = ctx.ppPerUnitByItem[itemCode] ?? 1;
  // Kurangi biaya bahan resep supaya mendekati profit in-game.
  let material = 0;
  const needs = ctx.needsByItem?.[itemCode];
  if (needs) {
    for (const [rawCode, ratio] of Object.entries(needs)) {
      material += (Number(ratio) || 0) * (ctx.priceByItem[rawCode] ?? 0);
    }
  }
  return ppu > 0 ? (price - material) / ppu : 0;
}

function statusBuckets(rows: PlanEmployee[]): PlanEmployee[] {
  if (rows.length === 0) return rows;
  const values = rows.map((r) => r.netProfitPerDay).sort((a, b) => a - b);
  const q = (p: number) => values[Math.min(values.length - 1, Math.max(0, Math.floor(p * values.length)))];
  const q25 = q(0.25);
  const q50 = q(0.5);
  const q75 = q(0.75);
  return rows.map((r) => {
    const v = r.netProfitPerDay;
    const status: EmployeeStatus =
      v >= q75 ? 'Excellent' : v >= q50 ? 'Good' : v >= q25 ? 'Mediocre' : 'Bad';
    return { ...r, status };
  });
}

const GEO_TRAITS = new Set(['patriot', 'expat', 'homesick']);

/**
 * Bandingkan: pindahkan pabrik ke core region negara asal karyawan, atau pecat
 * karyawan yang trait geografisnya tidak aktif. Gain relokasi dihitung untuk
 * seluruh karyawan company (bukan cuma yang terdampak), karena trait karyawan
 * lain juga berubah saat negara pabrik berubah.
 */
function buildRelocationOptions(
  companies: OptCompany[],
  states: EmpState[],
  ctx: OptContext,
): RelocationOption[] {
  const coreByCountry: Record<string, { id: string; name: string }[]> = {};
  for (const [regionId, info] of Object.entries(ctx.regionInfo || {})) {
    if (!info?.core || !info.countryId) continue;
    (coreByCountry[info.countryId] ||= []).push({
      id: regionId,
      name: info.name || regionId,
    });
  }

  const statesByCompany: Record<string, EmpState[]> = {};
  for (const s of states) (statesByCompany[s.companyId] ||= []).push(s);

  const options: RelocationOption[] = [];
  for (const comp of companies) {
    if (comp.disabled) continue;
    const rows = statesByCompany[comp.id] || [];
    if (rows.length === 0) continue;

    const groups: Record<string, EmpState[]> = {};
    for (const s of rows) {
      if (!s.nationality || !s.countryId) continue;
      if (!s.traits.some((t) => GEO_TRAITS.has(t))) continue;
      const abroad = s.nationality !== s.countryId;
      // Di luar negeri: expat/homesick aktif, patriot bisa aktif kalau pulang.
      // Di dalam negeri tapi region non-core: hanya patriot yang terpengaruh.
      const affected = abroad
        ? s.traits.some((t) => t === 'expat' || t === 'homesick' || t === 'patriot')
        : !s.isCoreRegion && s.traits.includes('patriot');
      if (!affected) continue;
      (groups[s.nationality] ||= []).push(s);
    }

    const valuePP = valuePerPP(comp.itemCode, ctx);
    for (const [homeCountry, affectedStates] of Object.entries(groups)) {
      if (comp.countryId === homeCountry && comp.isCoreRegion) continue;
      const target = coreByCountry[homeCountry]?.[0];
      if (!target) continue;

      let currentPP = 0;
      let targetPP = 0;
      for (const s of rows) {
        currentPP += s.companyDisabled ? 0 : s.ppDay;
        targetPP += ppForRegion(s, homeCountry, true);
      }
      const gainPerDay = (targetPP - currentPP) * valuePP;
      const fireGainPerDay = affectedStates.reduce(
        (sum, s) => sum + (s.wageDay - s.ppDay * valuePP),
        0,
      );
      const relocateNet30 = gainPerDay * OPT_DAYS - COMPANY_MOVE_COST;
      const fireNet30 = fireGainPerDay * OPT_DAYS;

      const verdict: RelocationOption['verdict'] =
        relocateNet30 > 0 && relocateNet30 >= fireNet30
          ? 'relocate'
          : fireNet30 > 0
            ? 'fire'
            : 'keep';

      const targetCode =
        ctx.regionInfo?.[target.id]?.countryCode ||
        affectedStates[0]?.nationality ||
        '';
      const reason =
        verdict === 'relocate'
          ? `Relokasi ke ${target.name} menambah ${gainPerDay.toFixed(2)} G/hari untuk seluruh pabrik, lebih baik dari pecat (${fireGainPerDay.toFixed(2)} G/hari).`
          : verdict === 'fire'
            ? `Pecat karyawan menghemat ${fireGainPerDay.toFixed(2)} G/hari; relokasi hanya ${gainPerDay.toFixed(2)} G/hari sebelum biaya pindah ${COMPANY_MOVE_COST} G.`
            : `Tidak ada opsi yang untung dalam ${OPT_DAYS} hari.`;

      options.push({
        companyId: comp.id,
        companyName: comp.name,
        itemCode: comp.itemCode,
        currentCountry: comp.countryCode || comp.country,
        homeCountry: targetCode,
        targetRegion: target.name,
        employees: affectedStates.map((s) => String(s.emp.name || 'Tanpa nama')),
        currentPPPerDay: currentPP,
        targetPPPerDay: targetPP,
        ppDelta: targetPP - currentPP,
        relocateGainPerDay: gainPerDay,
        moveCost: COMPANY_MOVE_COST,
        relocateNet30,
        fireGainPerDay,
        fireNet30,
        verdict,
        reason,
      });
    }
  }

  return options
    .sort(
      (a, b) =>
        Math.max(b.relocateNet30, b.fireNet30) - Math.max(a.relocateNet30, a.fireNet30),
    )
    .slice(0, 12);
}

export function getPausedActivePairs(
  roster: PlanEmployee[],
  limit = 5,
): PausedSwapPair[] {
  const pausedList = roster
    .filter((e) => e.companyDisabled && e.potentialProductionPerDay > 0)
    .sort((a, b) => b.potentialProductionPerDay - a.potentialProductionPerDay);
  const activeList = roster
    .filter((e) => !e.companyDisabled)
    .sort((a, b) => a.netProfitPerDay - b.netProfitPerDay);
  const used = new Set<string>();
  const pairs: PausedSwapPair[] = [];
  for (const paused of pausedList) {
    const active = activeList.find(
      (e) => !used.has(e.wareraId) && e.countryCode === paused.countryCode,
    );
    if (!active) continue;
    used.add(active.wareraId);
    pairs.push({ paused, active });
    if (pairs.length >= limit) break;
  }
  return pairs;
}

export function optimizeLabor(
  companies: OptCompany[],
  ctx: OptContext,
  baselineProfitPerDay: number,
): OptResult {
  const states: EmpState[] = [];
  for (const comp of companies) {
    for (const emp of comp.employees) {
      states.push(makeState(emp, comp));
    }
  }

  const countByCompany: Record<string, number> = {};
  for (const s of states) countByCompany[s.companyId] = (countByCompany[s.companyId] || 0) + 1;

  const companyById: Record<string, OptCompany> = {};
  for (const c of companies) companyById[c.id] = c;

  const profitAt = (s: EmpState, itemCode: string) =>
    s.ppDay * valuePerPP(itemCode, ctx);

  const baselinePPPerDay = states.reduce((sum, s) => sum + s.ppDay, 0);
  const applied: PlanStep[] = [];
  let immediateGainPerDay = 0;
  const iterations = Math.min(200, Math.max(10, states.length * 2));

  const diagnostics: OptDiagnostics = {
    companies: companies.length,
    employees: states.length,
    fullCompanies: companies.filter(
      (c) => c.cap != null && (countByCompany[c.id] || 0) >= c.cap,
    ).length,
    countries: new Set(companies.map((c) => c.country)).size,
    pricedItems: Object.values(ctx.priceByItem).filter((v) => v > 0).length,
    zeroPPEmployees: states.filter((s) => !s.companyDisabled && !(s.ppDay > 0)).length,
    candidateMoves: 0,
    candidateSwaps: 0,
    pausedCompanies: companies.filter((c) => c.disabled).length,
    pausedEmployees: states.filter((s) => s.companyDisabled).length,
    pausedPPPerDay: states
      .filter((s) => s.companyDisabled)
      .reduce((sum, s) => sum + ppAtHome(s), 0),
    pausedMoves: 0,
    freeActiveSeats: companies
      .filter((c) => !c.disabled && c.cap != null)
      .reduce((sum, c) => sum + Math.max(0, (c.cap || 0) - (countByCompany[c.id] || 0)), 0),
  };

  // Hitung dulu dari kondisi awal; states di bawah dimutasi oleh rencana.
  const relocations = buildRelocationOptions(companies, states, ctx);

  for (let step = 0; step < iterations; step++) {
    let best: { s: EmpState; target: OptCompany; gain: number; newPP: number } | null = null;

    for (const s of states) {
      for (const target of companies) {
        if (target.id === s.companyId) continue;
        if (target.country !== s.country) continue;
        if (target.disabled) continue;
        if (target.cap != null && (countByCompany[target.id] || 0) >= target.cap) continue;

        const newPP = ppForCompany(s, target.itemCode);
        const dailyDelta =
          newPP * valuePerPP(target.itemCode, ctx) - profitAt(s, s.itemCode);
        if (dailyDelta <= 0) continue;
        if (step === 0) diagnostics.candidateMoves += 1;
        if (!best || dailyDelta > best.gain) best = { s, target, gain: dailyDelta, newPP };
      }
    }

    // Swap: tukar dua karyawan antar company. Paused ↔ aktif juga sah:
    // karyawan paused pindah ke company aktif, karyawan aktif pindah ke pabrik
    // paused (produksinya jadi 0, jadi tidak butuh kursi kosong).
    let bestSwap: {
      a: EmpState;
      b: EmpState;
      gain: number;
      aPP: number;
      bPP: number;
    } | null = null;

    for (let i = 0; i < states.length; i++) {
      for (let j = i + 1; j < states.length; j++) {
        let a = states[i];
        let b = states[j];
        if (a.companyId === b.companyId) continue;
        if (a.country !== b.country) continue;
        let aHome = companyById[a.companyId];
        let bHome = companyById[b.companyId];
        if (!aHome || !bHome || (aHome.disabled && bHome.disabled)) continue;

        // Normalisasi: a selalu karyawan pabrik paused bila ada yang paused.
        if (!aHome.disabled && bHome.disabled) {
          [a, b] = [b, a];
          [aHome, bHome] = [bHome, aHome];
        }

        const aPP = bHome.disabled ? 0 : ppForCompany(a, b.itemCode);
        const bPP = aHome.disabled ? 0 : ppForCompany(b, a.itemCode);
        const gain =
          aPP * valuePerPP(b.itemCode, ctx) +
          bPP * valuePerPP(a.itemCode, ctx) -
          profitAt(a, a.itemCode) -
          profitAt(b, b.itemCode);
        if (gain <= 1e-9) continue;
        if (step === 0) diagnostics.candidateSwaps += 1;
        if (!bestSwap || gain > bestSwap.gain) bestSwap = { a, b, gain, aPP, bPP };
      }
    }

    const swapWins = bestSwap && (!best || bestSwap.gain > best.gain);

    if (swapWins && bestSwap) {
      const { a, b, gain, aPP, bPP } = bestSwap;
      const aHome = companyById[a.companyId];
      const bHome = companyById[b.companyId];

      const aImm = bHome.disabled ? 0 : ppForCompanyAt(a, b.itemCode, 0);
      const bImm = aHome.disabled ? 0 : ppForCompanyAt(b, a.itemCode, 0);
      immediateGainPerDay +=
        aImm * valuePerPP(b.itemCode, ctx) +
        bImm * valuePerPP(a.itemCode, ctx) -
        profitAt(a, a.itemCode) -
        profitAt(b, b.itemCode);

      applied.push({
        order: applied.length + 1,
        kind: 'swap',
        name: String(a.emp.name || 'Tanpa nama'),
        otherName: String(b.emp.name || 'Tanpa nama'),
        from: a.companyName,
        to: b.companyName,
        fromId: a.companyId,
        toId: b.companyId,
        fromItem: a.itemCode,
        toItem: b.itemCode,
        ppAfter: aPP + bPP,
        ppDelta: aPP - a.ppDay + (bPP - b.ppDay),
        goldDelta: gain,
      });

      a.ppDay = aPP;
      a.companyId = bHome.id;
      a.companyName = bHome.name;
      a.itemCode = bHome.itemCode;
      a.companyDisabled = bHome.disabled;

      b.ppDay = bPP;
      b.companyId = aHome.id;
      b.companyName = aHome.name;
      b.itemCode = aHome.itemCode;
      b.companyDisabled = aHome.disabled;
      continue;
    }

    if (!best) break;

    const { s, target, gain, newPP } = best;
    const immPP = ppForCompanyAt(s, target.itemCode, 0);
    immediateGainPerDay +=
      immPP * valuePerPP(target.itemCode, ctx) - profitAt(s, s.itemCode);
    applied.push({
      order: applied.length + 1,
      kind: 'move',
      name: String(s.emp.name || 'Tanpa nama'),
      from: s.companyName,
      to: target.name,
      fromId: s.companyId,
      toId: target.id,
      fromItem: s.itemCode,
      toItem: target.itemCode,
      ppAfter: newPP,
      ppDelta: newPP - s.ppDay,
      goldDelta: gain,
    });

    countByCompany[s.companyId] = Math.max(0, (countByCompany[s.companyId] || 0) - 1);
    countByCompany[target.id] = (countByCompany[target.id] || 0) + 1;

    s.ppDay = newPP;
    s.companyId = target.id;
    s.companyName = target.name;
    s.itemCode = target.itemCode;
    s.companyDisabled = target.disabled;
  }

  // Pasangkan dua move yang saling bertukar company menjadi satu langkah swap.
  const steps: PlanStep[] = [];
  const used = new Set<number>();
  for (let i = 0; i < applied.length; i++) {
    if (used.has(i)) continue;
    const a = applied[i];
    const j = applied.findIndex(
      (b, idx) =>
        idx !== i &&
        !used.has(idx) &&
        b.kind === 'move' &&
        b.fromId === a.toId &&
        b.toId === a.fromId,
    );
    if (j >= 0) {
      const b = applied[j];
      used.add(i);
      used.add(j);
      steps.push({
        order: steps.length + 1,
        kind: 'swap',
        name: a.name,
        otherName: b.name,
        from: a.from,
        to: a.to,
        fromId: a.fromId,
        toId: a.toId,
        fromItem: a.fromItem,
        toItem: a.toItem,
        ppAfter: (a.ppAfter || 0) + (b.ppAfter || 0),
        ppDelta: (a.ppDelta || 0) + (b.ppDelta || 0),
        goldDelta: (a.goldDelta || 0) + (b.goldDelta || 0),
      });
    } else {
      used.add(i);
      steps.push({ ...a, order: steps.length + 1 });
    }
  }

  // Handover tool: pindahkan dari pemegang dengan kontribusi rendah ke karyawan
  // tanpa tool yang lebih produktif DAN company-nya cocok dengan keluarga tool.
  // Bisa lintas company/negara; yang berpindah hanya tool, bukan karyawan.
  // Hitung juga kehilangan produksi pemegang lama bila tool aktif di sana.
  type ToolMove = { holder: EmpState; receiver: EmpState; gain: number; ppDelta: number };
  const toolCandidates: ToolMove[] = [];
  for (const holder of states) {
    if (!holder.toolCode || !(holder.toolBonusPct > 0)) continue;
    const bonus = holder.toolBonusPct / 100;
    const holderActiveHere = holder.toolAllowedItems.includes(holder.itemCode);
    const holderLossPP = holderActiveHere ? holder.ppDay * (bonus / (1 + bonus)) : 0;
    const holderLossGold = holderLossPP * valuePerPP(holder.itemCode, ctx);

    for (const receiver of states) {
      if (receiver === holder) continue;
      if (receiver.toolCode) continue;
      if (!holder.toolAllowedItems.includes(receiver.itemCode)) continue;
      // Tool di karyawan pabrik paused tidak menghasilkan apa pun sekarang.
      if (receiver.companyDisabled || !(receiver.ppDay > 0)) continue;

      const receiverGainPP = receiver.ppDay * bonus;
      const gain =
        receiverGainPP * valuePerPP(receiver.itemCode, ctx) - holderLossGold;
      if (gain <= 1e-9) continue;

      toolCandidates.push({
        holder,
        receiver,
        gain,
        ppDelta: receiverGainPP - holderLossPP,
      });
    }
  }

  toolCandidates.sort((a, b) => b.gain - a.gain);
  const usedToolHolders = new Set<EmpState>();
  const usedToolReceivers = new Set<EmpState>();
  const tools: PlanStep[] = [];
  for (const c of toolCandidates) {
    if (usedToolHolders.has(c.holder) || usedToolReceivers.has(c.receiver)) continue;
    usedToolHolders.add(c.holder);
    usedToolReceivers.add(c.receiver);
    tools.push({
      order: 0,
      kind: 'tool',
      name: String(c.receiver.emp.name || 'Tanpa nama'),
      from: c.holder.companyName,
      to: c.receiver.companyName,
      fromId: c.holder.companyId,
      toId: c.receiver.companyId,
      fromItem: c.holder.itemCode,
      toItem: c.receiver.itemCode,
      tool: {
        code: c.holder.toolCode!,
        label: c.holder.toolCode!,
        percent: c.holder.toolBonusPct,
      },
      toolAction: 'handOver',
      giverName: String(c.holder.emp.name || 'Tanpa nama'),
      ppDelta: c.ppDelta,
      goldDelta: c.gain,
    });
    // Handover langsung terasa (tidak menunggu spesialisasi tumbuh).
    immediateGainPerDay += c.gain;
  }

  // Ambang 3 BTC/30 hari diterapkan pada total rencana, bukan per langkah —
  // banyak langkah kecil (mis. 0.02 gold/hari) tetap berharga bila dijumlahkan.
  const ordered: PlanStep[] = [...steps, ...tools]
    .filter(s => (s.goldDelta || 0) > 0 || s.kind !== 'tool') // Buang tool take-off yang ga guna
    .map((s, i) => ({ ...s, order: i + 1 }));
  diagnostics.pausedMoves = ordered.filter(
    (s) => s.kind !== 'tool' && s.fromId && companyById[String(s.fromId)]?.disabled,
  ).length;
  const totalGainPerDay = ordered.reduce((sum, s) => sum + (s.goldDelta || 0), 0);
  const totalPPDelta = ordered.reduce((sum, s) => sum + (s.ppDelta || 0), 0);

  // Distribusi akhir untuk tabel karyawan (pakai state terbaru).
  const rawEmployees: PlanEmployee[] = states.map((s) => {
    // Pabrik paused: tidak ada output & upah, jadi net 0 (bukan minus upah).
    const wageDay = s.companyDisabled ? 0 : s.wageDay;
    return {
      wareraId: String(s.emp._id || ''),
      name: String(s.emp.name || 'Tanpa nama'),
      countryCode: s.countryCode,
      company: s.companyName,
      companyDisabled: s.companyDisabled,
      status: 'Mediocre',
      baseProductionPerDay: s.basePPDay,
      netProfitPerDay: s.ppDay * valuePerPP(s.itemCode, ctx) - wageDay,
      trainingsLeft:
        typeof s.emp.potential === 'number' && typeof s.emp.potentialMax === 'number'
          ? Math.max(0, s.emp.potentialMax - s.emp.potential)
          : null,
      productionPerDay: s.ppDay,
      potentialProductionPerDay: ppAtHome(s),
      wagePerDay: wageDay,
      toolCode: s.toolCode,
    };
  });

  const materiallyPositive = totalGainPerDay >= MIN_PLAN_GAIN_PER_DAY;

  return {
    steps: materiallyPositive ? ordered : [],
    relocations,
    employees: statusBuckets(rawEmployees),
    gainPerDay: materiallyPositive ? totalGainPerDay : 0,
    immediateGainPerDay: materiallyPositive ? immediateGainPerDay : 0,
    baselineProfitPerDay,
    finalProfitPerDay: baselineProfitPerDay + (materiallyPositive ? totalGainPerDay : 0),
    baselinePPPerDay,
    finalPPPerDay: baselinePPPerDay + (materiallyPositive ? totalPPDelta : 0),
    iterations,
    diagnostics,
  };
}
