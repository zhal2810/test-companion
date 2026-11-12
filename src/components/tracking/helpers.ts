export const DEFAULT_COUNTRY_ID = '6813b6d546e731854c7ac829';
export const TRUNCATED_ID_RE = /^[0-9a-f]{8}$/i;
export const MAX_POLLS = 80;

export const MONTH_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
export const DAY_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

export const KAS_INCOME_LABEL: Record<string, string> = {
  regionsDevelopment: 'Regions Development',
  hijackedRegionsDevelopment: 'Hijacked Regions Dev.',
  foreignCitizenWork: 'Foreign Citizen Work',
  incomeTaxes: 'Income Taxes',
  imperialismBonusTaxes: 'Imperialism Bonus Taxes',
  hijackedIncomeTaxes: 'Hijacked Income Taxes',
  donation: 'Donation',
  marketTaxes: 'Market Taxes',
  tradingMarket: 'Trading Market',
  transferToCountry: 'Transfer to Country',
  battleBounty: 'Battle Bounty',
  battleMercenaryPool: 'Battle Mercenary Pool',
  mercenaryContractAuction: 'Mercenary Contract Auction',
  mercenaryContractProposal: 'Mercenary Contract Proposal',
  regionBuy: 'Region Buy',
  admin: 'Admin',
};

export const KAS_SPEND_LABEL: Record<string, string> = {
  governmentWage: 'Government Wage',
  tradingMarket: 'Trading Market',
  alliances: 'Alliances',
  enemy: 'Enemy',
  battleOrder: 'Battle Orders',
  battleBounty: 'Battle Bounty',
  battleMercenaryPool: 'Battle Mercenary Pool',
  mercenaryContractAuction: 'Mercenary Contract Auction',
  mercenaryContractCancellationPenalty: 'Mercenary Contract Auction',
  lawEnacting: 'Law Enacting',
  transferToCountry: 'Transfer to Country',
  upgradeMaintenance: 'Upgrade Maintenance',
  construction: 'Construction',
  setOrders: 'Set Orders',
  regionBuy: 'Region Buy',
  startResistanceBattle: 'Start Resistance Battle',
  admin: 'Admin',
};

export const GOV_ROLE_LABEL: Record<string, string> = {
  PRESIDENT: 'Presiden',
  VICE_PRESIDENT: 'Wakil Presiden',
  MIN_OF_DEFENSE: 'Menteri Pertahanan',
  MIN_OF_ECONOMY: 'Menteri Ekonomi',
  MIN_OF_FOREIGN_AFFAIRS: 'Menteri Luar Negeri',
};

export function mondayOf(input: string | Date): string {
  const date = new Date(input);
  const diff = (date.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - diff))
    .toISOString()
    .slice(0, 10);
}

export function groupWarItemsByRegion(warWeek: { days: Array<{ items: any[] }> }) {
  const regionGroups: Record<string, { region: string; bounty: number; contract: number; total: number; count: number; items: Array<{ region: string; bounty: number; contract: number; total: number; at: string }> }> = {};

  for (const day of warWeek.days) {
    for (const item of day.items) {
      const region = item.region || 'Region tak diketahui';
      if (!regionGroups[region]) {
        regionGroups[region] = { region, bounty: 0, contract: 0, total: 0, count: 0, items: [] };
      }
      const group = regionGroups[region];
      group.bounty += item.bounty;
      group.contract += item.contract;
      group.total += item.total;
      group.count += 1;
      group.items.push(item);
    }
  }

  return Object.values(regionGroups).sort((a, b) => b.total - a.total);
}

export function shiftWeek(weekStart: string, delta: number): string {
  const time = new Date(`${weekStart}T00:00:00.000Z`).getTime() + delta * 7 * 86400000;
  return new Date(time).toISOString().slice(0, 10);
}

export function isoWeekKey(monday: string): string {
  const date = new Date(`${monday}T00:00:00.000Z`);
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const year = date.getUTCFullYear();
  const yearStart = new Date(Date.UTC(year, 0, 1));
  const week = Math.ceil(((date.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${year}-${String(week).padStart(2, '0')}`;
}

export function kasLabel(map: Record<string, string>, key: string): string {
  return map[key] || key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
}

export function fmtWIB(utcIso: string): string {
  const date = new Date(utcIso);
  const wib = new Date(date.getTime() + 7 * 3600000);
  const hh = String(wib.getUTCHours()).padStart(2, '0');
  return `${DAY_ID[wib.getUTCDay()]}, ${wib.getUTCDate()} ${MONTH_ID[wib.getUTCMonth()]} ${hh}:00`;
}

export function weekLabel(weekStart: string): string {
  const start = new Date(`${weekStart}T00:00:00.000Z`);
  const end = new Date(start.getTime() + 7 * 86400000);
  return `${fmtWIB(start.toISOString())} – ${fmtWIB(end.toISOString())} WIB`;
}

export function compactWeekLabel(weekStart: string): string {
  const start = new Date(`${weekStart}T00:00:00.000Z`);
  const end = new Date(start.getTime() + 6 * 86400000);
  const sameMonth = start.getUTCMonth() === end.getUTCMonth();
  const left = sameMonth ? String(start.getUTCDate()) : `${start.getUTCDate()} ${MONTH_ID[start.getUTCMonth()]}`;
  return `${left}–${end.getUTCDate()} ${MONTH_ID[end.getUTCMonth()]}`;
}

export function formatMoney(value: number): string {
  const n = Number(value);
  if (value === null || value === undefined || isNaN(n)) return '0';
  const absValue = Math.abs(n);
  if (absValue >= 1000) {
    return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'K';
  }
  return parseFloat(n.toFixed(2)).toString();
}

export function formatFullMoney(value: number): string {
  const n = Number(value);
  if (value === null || value === undefined || isNaN(n)) return '0';
  return n.toLocaleString('id-ID', { maximumFractionDigits: 2 });
}

export function formatUnitPrice(value: number): string {
  if (value === null || value === undefined || isNaN(value)) return '0';
  const rounded = Math.round(value * 1000000) / 1000000;
  return rounded.toLocaleString('id-ID', { maximumFractionDigits: 6 });
}

export function formatDate(dateString: string | null): string {
  if (!dateString) return '-';
  const date = new Date(dateString);
  return date.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function getItemName(itemCode: string): string {
  return itemCode || '—';
}
