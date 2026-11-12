import type { CompanyRoster, WorkforceEmployee } from '../types';
import {
  EMPTY_STRATEGIC_BONUS,
  StrategicBonus,
  energyPoolWithBonus,
  managementPercentFromBonus,
  selfWorkPPWithBonus,
} from '../data/strategicResources';

export { selfWorkPPWithBonus, energyPoolWithBonus, managementPercentFromBonus };

export const MAX_AE_LEVEL = 7;
export const AE_PP_PER_DAY: Record<number, number> = Object.fromEntries(
  Array.from({ length: MAX_AE_LEVEL + 1 }, (_, level) => [level, level * 24])
);

// ── Konstanta Workforce v0.27 (official patch notes + client config) ──────────
export const HOURS_PER_DAY = 24;
// Base output: Production ÷ 4 PP per jam, roll ±10% per jam (expected = flat).
export const PP_PER_PRODUCTION_POINT = 0.25;
// Management: +2% per poin (owner & manager), gabungan keduanya cap +44%.
export const MANAGEMENT_PERCENT_PER_POINT = 2;
export const MANAGEMENT_BONUS_CAP_PERCENT = 44;
// Core region: +5% per karyawan apapun kewarganegaraannya.
export const CORE_REGION_PERCENT_PER_EMPLOYEE = 5;
// Happiness: baseline 50, +1% output per poin di atas 50 (−1% di bawah).
export const HAPPINESS_BASELINE = 50;
// Self-work: 10 energi, 30 PP (+3 per level skill Production).
export const SELF_WORK_ENERGY_COST = 10;
export const SELF_WORK_BASE_PP = 30;
export const SELF_WORK_PP_PER_LEVEL = 3;

// Trait code -> label. 53 trait di game; yang lain tampil sebagai kode mentah.
export const TRAIT_LABELS: Record<string, string> = {
  //tools
  handy: 'Handy',
  improviser: 'Improviser',
  //coworkers
  comic: 'Comic',
  mentor: 'Mentor',
  forman: 'Foreman',
  nationalist: 'Nationalist',
  cosmopolitan: 'Cosmopolitan',
  loner: 'Loner',
  sociable: 'Sociable',
  rival: 'Rival',
  primadonna: 'Prima donna',
  oldFriends: 'Old Friends',
  sweethearts: 'Sweethearts',
  girlPower: 'Girl Power',
  bandOfBrothers: 'Band of Brothers',
  xenophobe: 'Xenophobe',
  bully: 'Bully',
  envious: 'Envious',
  nemesis: 'Nemesis',
  misandrist: 'Misandrist',
  misogynist: 'Misogynist',
  //work
  quickStudy: 'Quick Study',
  stockPiller: 'Stock Piller',
  talkToMachines: 'Talks to Machines',
  specialist: 'Specialist',
  craftman: 'Craftsman',
  laborer: 'Laborer',
  claustraphobe: 'Claustrophobe',
  //age and tenure
  veteran: 'Veteran',
  diamondInTheRough: 'Diamond in the Rough',
  lateBloomer: 'Late Bloomer',
  earlyBloomer: 'Early Bloomer',
  cretureOfHabit: 'Creature of Habit',
  burnout: 'Burnout',
  wornOut: 'Worn Out',
  //geography
  patriot: 'Patriot',
  expat: 'Expat',
  homesick: 'Homesick',
  //politics
  statist: 'Statist',
  taxShy: 'Tax Shy',
  //wage
  modest: 'Modest',
  greedy: 'Greedy',
  climber: 'Climber',
  //staying or leaving
  loyal: 'Loyal',
  anchor: 'Anchor',
  flightRisk: 'Flight Risk',
  //loot
  salvager: 'Salvager',
  luckyCharm: 'Lucky Charm',
  scavenger: 'Scavenger',
  gambler: 'Gambler',
  jinx: 'Jinx',
  //support
  recruiter: 'Recruiter',
  trainer: 'Trainer',


};

export function traitLabel(code: string): string {
  return TRAIT_LABELS[code] ?? code;
}

/**
 * Warna trait berdasarkan kodenya.
 * Lu bisa edit string Tailwind di sini.
 */
export function traitColor(code: string): string {
  const c = code.toLowerCase();
  
  // Trait Buruk (Merah)
  if (['xenophobe', 'bully', 'envious', 'nemesis', 'misandrist', 'misogynist', 'claustrophobe', 'creatureofhabit','burnout','wornout','homesick','  taxshy', 'greedy', 'climber','flightrisk','jinx',].includes(c)) {
    return 'text-rose-300 bg-rose-950/40 border-rose-900/50';
  }
  
  // Trait Spesial/Langka (Emas/Kuning)
  if (['handy','improviser','nationalist','cosmopolitan','loner','sociable','rival','primadonna','oldfriends','sweethearts','bandofbrothers'].includes(c)) {
    return 'text-amber-300 bg-amber-950/40 border-amber-900/50';
  }
  if (['quickstudy', 'stockpiller', 'talkstomachines', 'veteran', 'diamondinthetrough', 'latebloomer','earlybloomer','modest','salvager','luckycharm','recruiter','trainer'].includes(c)) {
    return 'text-green-300 bg-green-950/40 border-green-900/50';
  }

  // Default (biru)
  return 'text-blue-300 bg-blue-950/40 border-blue-900/50';
}

/**
 * Icon per trait — nama icon lucide-react (CamelCase).
 * Edit/tambah mapping di sini. Trait tak terdaftar pakai 'Sparkles'.
 */
export const TRAIT_ICONS: Record<string, string> = {
  // Merah (buruk)
  xenophobe: 'user-lock',
  bully: 'hand-fist',
  envious: 'angry',
  nemesis: 'user-round-x',
  misandrist: 'mars',
  misogynist: 'venus',
  claustrophobe: 'minimize-2',
  creatureofhabit: 'repeat-2',
  burnout: 'shield-off',
  wornout: 'angry',
  homesick: 'house',
  taxShy: 'banknote-x',
  greedy: 'banknote',
  climber: 'TrendingUp',
  flightRisk: 'door-open',
  jinx: 'cat',
  // Emas (spesial)
  handy: 'hammer',
  improviser: 'Lightbulb',
  nationalist: 'Flag',
  cosmopolitan: 'Globe',
  loner: 'User',
  sociable: 'user-round-group',
  rival: 'Swords',
  primadonna: 'chess-queen',
  oldFriends: 'user-round-plus',
  sweethearts: 'Heart',
  bandofbrothers: 'Handshake',
  girlPower: 'coffee',
  patriot: 'Flag',
  expat: 'plane',
  // Hijau (bagus)
  quickStudy: 'BookOpen',
  stockpiller: 'warehouse',
  talksToMachines: 'Bot',
  veteran: 'Medal',
  diamondInTheTrough: 'Gem',
  lateBloomer: 'flower-2',
  earlyBloomer: 'Sprout',
  modest: 'piggy-bank',
  salvager: 'Recycle',
  luckyCharm: 'magnet',
  recruiter: 'user-search',
  trainer: 'whistle',
  // Lain
  comic: 'FaceSmile',
  mentor: 'users',
  formen: 'UserCheck',
  loyal: 'heart-handshake',
  anchor: 'Anchor',
  scavenger: 'square-padding-top',
  gambler: 'Dices',
  specialist: 'Award',
};

export function getTraitIconName(code: string): string {
  return TRAIT_ICONS[code] ?? TRAIT_ICONS[code.toLowerCase()] ?? 'Sparkles';
}

// Terjemahan nama item ke Bahasa Indonesia (fallback: nama Inggris).
// Tambah/edit sesuka hati di sini.
export const ITEM_NAMES_ID: Record<string, string> = {
  // Raw
  iron: 'Besi',
  wood: 'Kayu',
  fish: 'Ikan',
  coal: 'Batu bara',
  copper: 'Tembaga',
  oil: 'Minyak',
  petroleum: 'Petroleum',
  lead: 'Timbal',
  limestone: 'Batu kapur',
  mysterious: 'Tanaman Misterius',
  coca: 'Tanaman Misterius',
  cocain: 'Pil',
  pill: 'Pil',
  grain: 'Gandum',
  livestock: 'Ternak',
  gold: 'Emas',
  uranium: 'Uranium',
  diamonds: 'Berlian',
  lithium: 'Litium',
  rareEarths: 'Tanah jarang',
  // Produk
  paper: 'Kertas',
  steel: 'Baja',
  concrete: 'Beton',
  cookedFish: 'Ikan matang',
  lightAmmo: 'Amunisi ringan',
  ammo: 'Amunisi',
  heavyAmmo: 'Amunisi berat',
  bread: 'Roti',
  meat: 'Daging',
  jerrycan: 'Jeriken',
  petroleumBarrel: 'Barel petroleum',
  rifle: 'Senapan',
  tank: 'Tank',
  siegeEngine: 'Mesin kepung',
  warplane: 'Pesawat tempur',
  // Tool
  pickaxe: 'Beliung',
  pickaxe2: 'Beliung II',
  axe: 'Kapak',
  rod: 'Pancing',
  shovel: 'Sekop',
  saw: 'Gergaji',
  wrench: 'Kunci pas',
};

export function itemNameId(code: string, fallback?: string): string {
  return ITEM_NAMES_ID[code] ?? fallback ?? code;
}

// ── Kalkulasi per karyawan ────────────────────────────────────────────────────

function statTotal(emp: WorkforceEmployee, stat: 'production' | 'luck' | 'responsibility'): number {
  const bd = emp?.breakdown?.[stat];
  if (bd && typeof bd.total === 'number') return bd.total;
  return (emp?.base?.[stat] ?? 0) + (emp?.trained?.[stat] ?? 0);
}

/**
 * PP/jam satu karyawan.
 * Pakai `estimate.production` dari API — angka otoritatif yang SUDAH termasuk
 * semua boost (Management, core region, happiness, specialization, trait).
 * Fallback: Production total ÷ 4.
 */
export function employeeHourlyPP(emp: WorkforceEmployee): number {
  const est = emp?.estimate?.production;
  if (typeof est === 'number' && est >= 0) return est;
  return statTotal(emp, 'production') * PP_PER_PRODUCTION_POINT;
}

export function employeeDailyPP(emp: WorkforceEmployee): number {
  return employeeHourlyPP(emp) * HOURS_PER_DAY;
}

/** Upah per hari = wage per jam × 24 (dibayar otomatis tiap jam oleh company). */
export function employeeDailyWage(emp: WorkforceEmployee): number {
  const hourly = emp?.wage ?? emp?.estimate?.wage ?? 0;
  return hourly * HOURS_PER_DAY;
}

export function employeeHappiness(emp: WorkforceEmployee): number {
  return emp?.happinessBreakdown?.value ?? HAPPINESS_BASELINE;
}

export function employeeQuitChance(emp: WorkforceEmployee): number {
  return emp?.happinessBreakdown?.quitChance ?? 0;
}

export interface EmployeeDailyBreakdown extends WorkforceEmployee {
  statProduction: number;
  statLuck: number;
  statResponsibility: number;
  hourlyPP: number;
  dailyPP: number;
  dailyWage: number;
  happiness: number;
  quitChance: number;
}

export function computeEmployeeDaily(emp: WorkforceEmployee): EmployeeDailyBreakdown {
  return {
    ...emp,
    statProduction: statTotal(emp, 'production'),
    statLuck: statTotal(emp, 'luck'),
    statResponsibility: statTotal(emp, 'responsibility'),
    hourlyPP: employeeHourlyPP(emp),
    dailyPP: employeeDailyPP(emp),
    dailyWage: employeeDailyWage(emp),
    happiness: employeeHappiness(emp),
    quitChance: employeeQuitChance(emp),
  };
}

// ── Kalkulasi per company ────────────────────────────────────────────────────

/**
 * Hitung dailyProduction (unit/hari) 1 company dari Engine + Karyawan + Self-work,
 * dikonversi ke unit pakai productionPoints item-nya (BUKAN 1:1).
 *
 * Mekanik v0.27:
 * - Automated Engine: AE_PP_PER_DAY × engineMultiplier (trait Talks to Machines = ×2).
 * - Karyawan NPC: estimate.production (PP/jam, sudah termasuk boost) × 24.
 * - Upah: (wage karyawan + managerCost) × 24 per hari.
 * - Self-work: 10 energi per sesi = 30 PP (+3/skill lvl) — input manual user.
 * - Entrepreneurship & Leadership dihapus game; bonus deposit negara dihapus.
 */
export function computeCompanyDailyProduction({
  comp,
  roster,
  itemsConfig = {},
  selfWorkPP = 0,
  strategicBonus = EMPTY_STRATEGIC_BONUS,
}: {
  comp: any;
  roster?: CompanyRoster | null;
  itemsConfig?: Record<string, any>;
  selfWorkPP?: number;
  strategicBonus?: StrategicBonus;
}) {
  const isDisabled = Boolean(comp?.disabledAt || comp?.isDisabled || comp?.disabled);
  const employees = Array.isArray(roster?.employees) ? roster!.employees : [];
  const hourly = roster?.hourly ?? null;

  const aeLevel = Number(comp?.activeUpgradeLevels?.automatedEngine ?? comp?.automatedEngine ?? 0);
  const engineMultiplier = Number(hourly?.engineMultiplier) || 1;
  const basePP = isDisabled ? 0 : (AE_PP_PER_DAY[aeLevel] ?? 0);
  const enginePPPerDay = basePP * engineMultiplier;

  // Bonus strategic resource: Management (+2% output/poin).
  // `estimate.production` dari API dianggap sudah termasuk bonus yang aktif;
  // persen ini hanya dipakai kalau user memasukkan bonus secara manual.
  const managementPercent = managementPercentFromBonus(strategicBonus) / 100;
  const strategicMultiplier = 1 + managementPercent;

  const employeeBreakdowns = employees.map(computeEmployeeDaily);
  const employeesPPPerDay = isDisabled
    ? 0
    : employeeBreakdowns.reduce((sum, e) => sum + e.dailyPP, 0) * strategicMultiplier;
  // Upah: pakai `hourly.wageCost` (otoritatif dari API) bila ada, fallback Σ wage karyawan.
  const hourlyWageCost = Number(hourly?.wageCost);
  const employeeWagesPerDay = isDisabled
    ? 0
    : (hourlyWageCost > 0 ? hourlyWageCost * HOURS_PER_DAY : employeeBreakdowns.reduce((sum, e) => sum + e.dailyWage, 0));
  const managerWagesPerDay = isDisabled ? 0 : (Number(hourly?.managerCost) || 0) * HOURS_PER_DAY;
  const wagesPerDay = employeeWagesPerDay + managerWagesPerDay;
  const selfWork = isDisabled ? 0 : (Number(selfWorkPP) || 0);
  const totalPP = isDisabled
    ? 0
    : (enginePPPerDay * strategicMultiplier + employeesPPPerDay + selfWork);

  const itemCode = comp?.itemCode;
  const itemMeta = itemsConfig?.[itemCode] || {};
  const ppPerUnit = itemMeta.productionPoints || 1;
  const dailyProduction = isDisabled ? 0 : (ppPerUnit > 0 ? totalPP / ppPerUnit : 0);

  return {
    isDisabled,
    aeLevel,
    engineMultiplier,
    basePP,
    enginePPPerDay,
    strategicManagementPercent: managementPercent * 100,
    employeeBreakdowns,
    employeesPPPerDay,
    employeeWagesPerDay,
    managerWagesPerDay,
    wagesPerDay,
    selfWorkPP: selfWork,
    totalPP,
    employeeCount: employees.length,
    employeeCap: typeof hourly?.cap === 'number' ? hourly.cap : null,
    toolboxesPerHour: Number(hourly?.toolboxes) || 0,
    itemCode,
    itemType: itemMeta.type || 'raw',
    productionNeeds: itemMeta.productionNeeds || null,
    ppPerUnit,
    dailyProduction,
  };
}
