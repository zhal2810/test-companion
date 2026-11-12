import type { Flip } from '../../utils/fifo';

export interface KasWeek {
  yearWeek: string;
  incomes?: Record<string, number>;
  spending?: Record<string, number>;
  total?: number;
  balance?: number;
  updatedAt?: string;
}

export interface KasBreakdown {
  sumDev: number;
  partyBonus: number;
  partyLabel: string;
  resourcePercent: number;
  estimatePerDay: number;
}

export interface DonationDay {
  date: string;
  total: number;
  count: number;
}

export interface TopDonor {
  userId: string;
  username: string;
  avatarUrl: string;
  total: number;
  count: number;
  lastAt: string;
}

export interface DonationEvent {
  donorId: string;
  donorName: string;
  donorAvatar: string;
  money: number;
  at: string;
}

export interface DonationData {
  weekStart: string;
  fetchedAt: string;
  pagesUsed: number;
  week: { total: number; count: number; donors: number; daily: DonationDay[] };
  month: { month: string; total: number; count: number };
  topDonors: TopDonor[];
  recent: DonationEvent[];
}

export interface TopSeller {
  sellerId: string;
  name: string;
  avatarUrl: string;
  tx: number;
  volume: number;
  tax: number;
}

export interface TaxSale {
  txId: string;
  itemCode: string;
  money: number;
  tax: number;
  sellerId: string;
  sellerName: string;
  sellerAvatar: string;
  soldAt: string;
}

export interface TaxData {
  rate: number;
  citizenCount: number;
  citizenStale: boolean;
  aggregate: { totalTax: number; totalVolume: number; txCount: number; sellerCount: number; updatedAt: string | null };
  topSellers: TopSeller[];
  recent: TaxSale[];
  ingest: { done: boolean; nextCursor: string | null; scanned: number; newRows: number; oldestSeen: string | null };
  weeks: { weekStart: string; totalTax: number; txCount: number }[];
  fetchedAt: string;
}

export interface BattleOrder {
  battleId: string;
  side: string;
  priority: string;
  paper: number;
  discountReason: string;
  region: string;
  vsCountryId: string;
  vsCountryName: string;
  at: string;
}

export interface StateCosts {
  inputs: {
    averageDevelopment: number;
    activePopulation: number;
    citizenFactor: number;
    pactCount: number;
    enemyId: string;
    allianceId: string;
    allianceName: string;
    allianceAvgDev: number;
    allianceMembers: number;
    oilPrice: number;
  };
  oil: {
    perHour: number;
    perDay: number;
    goldPerDay: number;
    regions: {
      regionId: string;
      name: string;
      development: number;
      upgrades: Record<string, { level: number; runLevel?: number; status: string; running?: boolean; oilPerHour: number }>;
      oilPerHour: number;
    }[];
  };
  upkeep: {
    alliance: number;
    enemy: number;
    enemyDamages: number;
    fidelity: number;
    fidelityLive: boolean;
    pacts: number;
    pactUnit: number;
    pactDetail: { partnerId: string; partnerName: string; bonus: number; damages: number }[];
    total: number;
  };
  calculator: {
    orders: { low: number; medium: number; high: number; vsEnemyFactor: number };
    laws: { key: string; label: string; base: number | null; cost: number | null; estimatedBase?: boolean; unknownBase?: boolean; unit?: string; note?: string }[];
  };
  government: {
    presidentWagePercent: number;
    memberWagePercent: number;
    coreDevelopment: number;
    total: number;
    roles: { role: string; userId: string; username: string; percent: number; wage: number }[];
  };
  spend: {
    paper: number;
    coins: number;
    byKind: Record<string, { count: number; paper: number; coins: number }>;
    ordersPaper: number;
    ordersCount: number;
    events: { kind: string; paper: number | null; coins: number | null; at: string; detail: any }[];
  };
  war?: {
    total: number;
    bounty: number;
    contract: number;
    count: number;
    weeks: {
      label: string;
      total: number;
      count: number;
      days: {
        label: string;
        total: number;
        count: number;
        items: {
          region: string;
          bounty: number;
          contract: number;
          total: number;
          at: string;
          timeLabel: string;
        }[];
      }[];
    }[];
  };
  ingest: { done: boolean; nextCursor: string | null };
  fetchedAt: string;
}

export interface PnlItem {
  itemCode: string;
  buy: number;
  sell: number;
  net: number;
  tx: number;
}

export interface PnlTx {
  itemCode: string;
  money: number;
  quantity: number;
  unitPrice: number;
  side: string;
  counterpartyId: string;
  counterpartyName: string;
  at: string;
}

export interface PnlData {
  from: string;
  fetchedAt: string;
  totalBuy: number;
  buyCount: number;
  totalSell: number;
  sellCount: number;
  net: number;
  txCount: number;
  items: PnlItem[];
  recent: PnlTx[];
}

export interface OpenOrder {
  id: string;
  itemCode: string;
  quantity: number;
  price: number;
  total: number;
  side: string;
  at: string | null;
}

export type { Flip };
