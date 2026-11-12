export interface CountryRef {
  id: string;
  name: string | null;
  code: string | null;
  coreDevelopment?: number | null;
  averageDevelopment?: number | null;
  suspended?: boolean;
}

export interface CountryResourceRegion {
  id: string;
  name: string | null;
}

export interface CountryResource {
  name: string;
  regions: CountryResourceRegion[];
}

export interface CountryRanking {
  value: number | null;
  rank: number | null;
  tier: string | null;
}

export interface CountryIncome {
  development: number | null;
  strategicResourcesBonus: number | null;
  employeeIncomeTax: number | null;
  managerIncomeTax: number | null;
  govType: number | null;
  total: number | null;
}

export interface AllianceInfo {
  id: string;
  name: string;
  avatarUrl: string | null;
  scheme: string | null;
  mapAccent: string | null;
  leader: string | null;
  currentDevelopment: number | null;
  coreDevelopment: number | null;
  averageDevelopment: number | null;
  lootChance: number | null;
  developmentPercent: number | null;
  createdAt: string | null;
  updatedAt: string | null;
  memberCount: number;
  members: CountryRef[];
}

export interface CountryPrev {
  wealth: number | null;
  dev: number | null;
  pop: number | null;
  active: number | null;
}

export interface CountryEntry {
  id: string;
  name: string;
  code: string | null;
  money: number | null;
  govType: string | null;
  taxIncome: number | null;
  taxMarket: number | null;
  taxSelf: number | null;
  item: string | null;
  resources: CountryResource[];
  bonus: number | null;
  dev: number | null;
  coreDev: number | null;
  currentDev: number | null;
  pop: number | null;
  active: number | null;
  wealth: number | null;
  wealthRank: number | null;
  wealthPerCapita: number | null;
  alliance: AllianceInfo | null;
  mates: CountryRef[];
  enemy: CountryRef | null;
  pactCount: number;
  pacts: CountryRef[];
  warsWith: CountryRef[];
  allies: CountryRef[];
  orgs: string[];
  rankings: Record<string, CountryRanking>;
  income: CountryIncome | null;
  unrest: Record<string, unknown> | null;
  rulingParty: string | null;
  scheme: string | null;
  mapAccent: string | null;
  nonAggressionUntil: string | null;
  updatedAt: string | null;
  capturedAt: string | null;
  raw: Record<string, unknown> | null;
  prev: CountryPrev | null;
  change: CountryPrev | null;
}

export interface RegionRow {
  region_id: string;
  code: string | null;
  name: string | null;
  country_id?: string | null;
  country_code?: string | null;
  development: number | null;
  base_development: number | null;
  deposit_type: string | null;
  deposit_bonus_percent: number | null;
  current_population: number | null;
  population?: number | null;
  residents?: number | null;
  company_count?: number | null;
  employee_count?: number | null;
  lvl_base: number | null;
  lvl_bunker: number | null;
  lvl_pacification_center: number | null;
  has_active_battle: boolean | null;
  main_city?: string | null;
  biome?: string | null;
  climate?: string | null;
  resistance?: number | null;
  resistance_max?: number | null;
  is_capital?: boolean;
  is_linked_to_capital?: boolean;
  longitude?: number | null;
  latitude?: number | null;
  income?: CountryIncome | null;
  last_ownership_change_at?: string | null;
  raw?: Record<string, unknown> | null;
}
