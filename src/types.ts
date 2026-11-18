export type ItemType = 'raw' | 'product' | 'weapon' | 'equipment' | 'case' | 'tool';

export interface GameItem {
  code: string;
  name: string;
  type: ItemType;
  rarity: string;
  productionPoints: number;
  productionNeeds?: Record<string, number>;
  flatStats?: Record<string, number>;
  dynamicStats?: Record<string, number[]>;
  isConsumable?: boolean;
  isTradable?: boolean;
  iconImg?: string;
  usage?: string;
  skinSlot?: string;
}

export interface Company {
  id: string;
  name: string;
  itemCode: string;
  mode: 'manual' | 'automated' | 'both';
  manualActions: number; // how many manual actions per day
  engineLevel: number; // 0 (none) to 7
  workerCount: number; // 0 to 10
  workerActions: number; // how many actions each worker performs per day
  workerFidelity: number; // 0 to 10
  regionBonus: number; // percentage multiplier: 0, 0.25, 0.50, 1.00 etc.
  disabledAt?: string | null;
  isDisabled?: boolean;
}

export interface CompanyProductionResult {
  companyId: string;
  companyName: string;
  itemCode: string;
  itemType: ItemType;
  productionPoints: number;
  producedQty: number;
  inputsNeeded: { itemCode: string; qty: number }[];
}

export interface SupplyChainNode {
  itemCode: string;
  produced: number;
  consumed: number;
  net: number;
  sources: { companyId: string; qty: number }[];
  consumers: { companyId: string; qty: number }[];
  isDeficit: boolean;
  deficitQty: number;
}

export interface GlobalSettings {
  productionSkillLevel: number; // 0 to 10
  globalWorkerFidelity: number; // 0 to 10
  globalRegionBonus: number; // e.g. 0.25 for +25%
}

export interface MaterialCostLine {
  itemCode: string;
  qty: number;         // total qty needed for this input
  internalQty: number;  // portion supplied internally for free (from own/other companies)
  marketQty: number;    // portion that must be bought from market
  cost: number;          // marketQty * price
}

// ── Workforce v0.27 (karyawan NPC) ────────────────────────────────────────────

export interface WorkforceStatBreakdown {
  base?: number;
  trained?: number;
  contributions?: { code?: string; delta?: number; percent?: boolean }[];
  total?: number;
}

export interface WorkforceEmployee {
  _id: string;
  owner?: string;
  company?: string;
  name?: string;
  gender?: string;
  age?: number;
  base?: { production?: number; luck?: number; responsibility?: number };
  trained?: { production?: number; luck?: number; responsibility?: number };
  traits?: { code?: string; arg?: string }[];
  potential?: number;
  potentialMax?: number;
  wage?: number; // per jam, dibayar otomatis tiap jam oleh company
  wageExpectation?: number; // 0.7 .. 1.3 (bisa sampai 1.6 via event)
  nationality?: string;
  retireInDays?: number;
  specializations?: Record<string, number>;
  estimate?: { production?: number; wage?: number; itemCode?: string };
  breakdown?: Record<string, WorkforceStatBreakdown>;
  happinessBreakdown?: {
    base?: number;
    contributions?: { reason?: string; delta?: number }[];
    mitigated?: number;
    value?: number;
    quitChance?: number;
  };
  productionBonus?: { total?: number; contributions?: { source?: string; percent?: number }[] };
  toolItem?: {
    _id?: string;
    code?: string;
    state?: number;
    maxState?: number;
    skills?: Record<string, number>;
    [key: string]: unknown;
  } | null;
  toolStatus?: {
    isUsable?: boolean;
    isBroken?: boolean;
    bonusPercent?: number;
    rolledPercent?: number;
    [key: string]: unknown;
  } | null;
  trainingsPerDay?: number;
  trainingsToday?: number;
  companyDisabled?: boolean;
  [key: string]: unknown;
}

export interface CompanyRosterHourly {
  itemCode?: string;
  production?: number;    // total PP/jam seluruh karyawan (sudah termasuk semua boost)
  toolboxes?: number;     // toolbox ditemukan per jam
  wageCost?: number;      // biaya upah karyawan per jam
  managerCost?: number;   // biaya manager per jam
  cap?: number;           // kursi Break Room (level Break Room)
  engineMultiplier?: number; // 1 normal, 2 dengan trait Talks to Machines
}

export interface CompanyRoster {
  employees: WorkforceEmployee[];
  hourly?: CompanyRosterHourly | null;
}

export interface CompanyFinancials {
  companyId: string;
  itemCode: string;
  price: number;
  soldQty: number;         // portion of own output actually sold (not consumed internally by other companies)
  usedInternallyQty: number; // portion of own output consumed internally by other companies (not sold)
  grossRevenue: number;      // soldQty * price
  materialBreakdown: MaterialCostLine[];
  materialCost: number;       // sum of materialBreakdown[].cost
  netIncome: number;           // grossRevenue - materialCost
}