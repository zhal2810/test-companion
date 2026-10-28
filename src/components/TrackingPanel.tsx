import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  RefreshCw,
  TrendingUp,
  Wallet,
  Package,
  History,
  AlertCircle,
  ChevronRight,
  ChevronLeft,
  Radar,
  Coins,
  HandCoins,
} from 'lucide-react';
import CurrencyIcon from './CurrencyIcon';
import ErrorBoundary from './ErrorBoundary';
import ItemIcon, { hasItemImage } from './ItemIcon';
import DonationIcon from './DonationIcon';
import { computeFifo, type Flip, type Position } from '../utils/fifo';
import { resolveUserNames } from '../utils/batchUsers';
import { fetchWarera } from '../api/apiClient';

const DEFAULT_COUNTRY_ID = '6813b6d546e731854c7ac829'; // Indonesia
const TRUNCATED_ID_RE = /^[0-9a-f]{8}$/i;

// ─── Util minggu: Senin 00:00 UTC (= Senin 07:00 WIB, yang ditulis di label)
function mondayOf(input: string | Date): string {
  const d = new Date(input);
  const diff = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diff))
    .toISOString()
    .slice(0, 10);
}

function groupWarItemsByRegion(warWeek) {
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

function shiftWeek(weekStart: string, delta: number): string {
  const d = new Date(`${weekStart}T00:00:00.000Z`).getTime() + delta * 7 * 86400000;
  return new Date(d).toISOString().slice(0, 10);
}

// Minggu game format ISO "2026-43" (Senin 00:00 UTC = awal minggu).
function isoWeekKey(monday: string): string {
  const d = new Date(`${monday}T00:00:00.000Z`);
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum); // Kamis di minggu yang sama
  const year = d.getUTCFullYear();
  const yearStart = new Date(Date.UTC(year, 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${year}-${String(week).padStart(2, '0')}`;
}

// Label baris income/spending — istilah persis panel game (fallback: camelCase → kata).
const KAS_INCOME_LABEL: Record<string, string> = {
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
const KAS_SPEND_LABEL: Record<string, string> = {
  governmentWage: 'Government Wage',
  tradingMarket: 'Trading Market',
  alliances: 'Alliances',
  enemy: 'Enemy',
  battleOrder: 'Battle Orders',
  battleBounty: 'Battle Bounty',
  battleMercenaryPool: 'Battle Mercenary Pool',
  mercenaryContractAuction: 'Mercenary Contract Auction',
  mercenaryContractCancellationPenalty: 'Merc. Contract Cancellation',
  lawEnacting: 'Law Enacting',
  transferToCountry: 'Transfer to Country',
  upgradeMaintenance: 'Upgrade Maintenance',
  construction: 'Construction',
  setOrders: 'Set Orders',
  regionBuy: 'Region Buy',
  startResistanceBattle: 'Start Resistance Battle',
  admin: 'Admin',
};

function kasLabel(map: Record<string, string>, key: string): string {
  return map[key] || key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
}

interface KasWeek {
  yearWeek: string;
  incomes?: Record<string, number>;
  spending?: Record<string, number>;
  total?: number;
  balance?: number;
  updatedAt?: string;
}

interface KasBreakdown {
  sumDev: number;
  partyBonus: number;
  partyLabel: string;
  resourcePercent: number;
  estimatePerDay: number;
}

const MONTH_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const DAY_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

function fmtWIB(utcIso: string): string {
  const d = new Date(utcIso);
  const wib = new Date(d.getTime() + 7 * 3600000);
  const hh = String(wib.getUTCHours()).padStart(2, '0');
  return `${DAY_ID[wib.getUTCDay()]}, ${wib.getUTCDate()} ${MONTH_ID[wib.getUTCMonth()]} ${hh}:00`;
}

function weekLabel(weekStart: string): string {
  const s = new Date(`${weekStart}T00:00:00.000Z`);
  const e = new Date(s.getTime() + 7 * 86400000);
  return `${fmtWIB(s.toISOString())} – ${fmtWIB(e.toISOString())} WIB`;
}

// Label ringkas untuk layar sempit: "5–12 Okt".
function compactWeekLabel(weekStart: string): string {
  const s = new Date(`${weekStart}T00:00:00.000Z`);
  const e = new Date(s.getTime() + 6 * 86400000);
  const sameMonth = s.getUTCMonth() === e.getUTCMonth();
  const left = sameMonth ? String(s.getUTCDate()) : `${s.getUTCDate()} ${MONTH_ID[s.getUTCMonth()]}`;
  return `${left}–${e.getUTCDate()} ${MONTH_ID[e.getUTCMonth()]}`;
}

function formatMoney(value: number): string {
  const n = Number(value);
  if (value === null || value === undefined || isNaN(n)) return '0';
  const absValue = Math.abs(n);
  if (absValue >= 1000) {
    return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'K';
  }
  return parseFloat(n.toFixed(2)).toString();
}

function formatFullMoney(value: number): string {
  const n = Number(value);
  if (value === null || value === undefined || isNaN(n)) return '0';
  return n.toLocaleString('id-ID', { maximumFractionDigits: 2 });
}

// Harga satuan: presisi penuh (0.085 tetap 0,085, bukan 0,09).
function formatUnitPrice(value: number): string {
  if (value === null || value === undefined || isNaN(value)) return '0';
  const rounded = Math.round(value * 1000000) / 1000000;
  return rounded.toLocaleString('id-ID', { maximumFractionDigits: 6 });
}

function formatDate(dateString: string | null): string {
  if (!dateString) return '-';
  const date = new Date(dateString);
  return date.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getItemName(itemCode: string): string {
  return itemCode || '—';
}

// Label jabatan pemerintahan untuk kartu "Gaji pemerintahan".
const GOV_ROLE_LABEL: Record<string, string> = {
  PRESIDENT: 'Presiden',
  VICE_PRESIDENT: 'Wakil Presiden',
  MIN_OF_DEFENSE: 'Menteri Pertahanan',
  MIN_OF_ECONOMY: 'Menteri Ekonomi',
  MIN_OF_FOREIGN_AFFAIRS: 'Menteri Luar Negeri',
};

// ─── Tipe data ───
interface DonationDay {
  date: string;
  total: number;
  count: number;
}
interface TopDonor {
  userId: string;
  username: string;
  avatarUrl: string;
  total: number;
  count: number;
  lastAt: string;
}
interface DonationEvent {
  donorId: string;
  donorName: string;
  donorAvatar: string;
  money: number;
  at: string;
}
interface DonationData {
  weekStart: string;
  fetchedAt: string;
  pagesUsed: number;
  week: { total: number; count: number; donors: number; daily: DonationDay[] };
  month: { month: string; total: number; count: number };
  topDonors: TopDonor[];
  recent: DonationEvent[];
}

interface TopSeller {
  sellerId: string;
  name: string;
  avatarUrl: string;
  tx: number;
  volume: number;
  tax: number;
}
interface TaxSale {
  txId: string;
  itemCode: string;
  money: number;
  tax: number;
  sellerId: string;
  sellerName: string;
  sellerAvatar: string;
  soldAt: string;
}
interface TaxData {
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

const MAX_POLLS = 80;

interface BattleOrder {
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

interface StateCosts {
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
      upgrades: Record<string, { level: number; status: string; oilPerHour: number }>;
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
  // Pengeluaran perang (bounty = damages/1000 * moneyPer1kDamages + kontrak
  // mercenary), dari battle_bounty + mercenary_contracts, dikelompokkan per minggu.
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

interface PnlItem {
  itemCode: string;
  buy: number;
  sell: number;
  net: number;
  tx: number;
}
interface PnlTx {
  itemCode: string;
  money: number;
  quantity: number;
  unitPrice: number;
  side: string;
  counterpartyId: string;
  counterpartyName: string;
  at: string;
}
interface PnlData {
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

// Avatar bulat + fallback inisial bila tidak ada/gagal load.
function Avatar({ url, name }: { url?: string; name: string }) {
  const [err, setErr] = useState(false);
  if (url && !err) {
    return (
      <img
        src={url}
        alt={name}
        loading="lazy"
        decoding="async"
        onError={() => setErr(true)}
        className="w-5 h-5 rounded-full object-cover shrink-0 bg-slate-800"
      />
    );
  }
  return (
    <span className="w-5 h-5 rounded-full bg-slate-700 text-slate-300 flex items-center justify-center text-[9px] font-bold shrink-0">
      {(name || '?').slice(0, 1).toUpperCase()}
    </span>
  );
}

export default function TrackingPanel() {
  // Terkunci Indonesia (dropdown negara disembunyikan).
  const [countryId] = useState(DEFAULT_COUNTRY_ID);
  const [weekStart, setWeekStart] = useState(() => mondayOf(new Date()));
  const isCurrentWeek = weekStart === mondayOf(new Date());
  const [sub, setSub] = useState<'rincian' | 'income' | 'spending'>('rincian');
  const show = (t: string) => `${sub === t ? 'block tab-enter' : 'hidden'} lg:block`;

  // Donasi
  const [donation, setDonation] = useState<DonationData | null>(null);
  const [donLoading, setDonLoading] = useState(true);
  const [donError, setDonError] = useState<string | null>(null);
  const [donorSearch, setDonorSearch] = useState('');

  // Pajak market
  const [tax, setTax] = useState<TaxData | null>(null);
  const [taxLoading, setTaxLoading] = useState(true);
  const [taxError, setTaxError] = useState<string | null>(null);
  const [ingesting, setIngesting] = useState(false);
  const [pollCount, setPollCount] = useState(0);
  const pollRef = useRef(0);

  // FIFO realized: hanya yang sudah laku dihitung (stok awal = 0).
  const [fifoFlips, setFifoFlips] = useState<Flip[]>([]);
  const [fifoRealized, setFifoRealized] = useState(0);
  const [fifoLoading, setFifoLoading] = useState(false);

  // ─── Load trading-txs untuk FIFO ───
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setFifoLoading(true);
      try {
        const res = await fetch(`/api/tracker/trading-txs?countryId=${countryId}&weekStart=${weekStart}`);
        const json = await res.json();
        const list = Array.isArray(json?.data?.txs) ? json.data.txs : [];
        if (!cancelled && list.length >= 0) {
          const r = computeFifo(
            list.map((t: any, i: number) => ({
              _id: String(i),
              itemCode: String(t.item || ''),
              side: t.side === 'sell' ? 'sell' : ('buy' as const),
              quantity: Number(t.qty) || 0,
              unitPrice: Number(t.price) || 0,
              time: new Date(t.at || 0).getTime(),
              counterpartyName: '',
            })),
          );
          setFifoFlips(r.flips);
          setFifoRealized(r.realizedProfit);
        }
      } catch {
        // abaikan — section Net kas tetap tampil
      } finally {
        if (!cancelled) setFifoLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [countryId, weekStart]);

  // Antrian order terbuka (live, tanpa simpan).
  interface OpenOrder {
    id: string;
    itemCode: string;
    quantity: number;
    price: number;
    total: number;
    side: string;
    at: string | null;
  }
  const [openBuys, setOpenBuys] = useState<OpenOrder[]>([]);
  const [openSells, setOpenSells] = useState<OpenOrder[]>([]);
  const [openBuyLocked, setOpenBuyLocked] = useState(0);
  const [openSellExpected, setOpenSellExpected] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/tracker/open-orders?countryId=${countryId}`);
        const json = await res.json();
        if (!cancelled && json.success && json.data) {
          setOpenBuys(Array.isArray(json.data.buys) ? json.data.buys : []);
          setOpenSells(Array.isArray(json.data.sells) ? json.data.sells : []);
          setOpenBuyLocked(Number(json.data.buyLocked) || 0);
          setOpenSellExpected(Number(json.data.sellExpected) || 0);
        }
      } catch {
        // abaikan — blok antrian disembunyikan bila kosong
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [countryId]);

  const fifoWinRate = useMemo(() => {
    if (fifoFlips.length === 0) return 0;
    return (fifoFlips.filter((f) => f.profit > 0).length / fifoFlips.length) * 100;
  }, [fifoFlips]);

  const fifoGross = useMemo(() => {
    let win = 0;
    let loss = 0;
    let winCount = 0;
    let lossCount = 0;
    for (const f of fifoFlips) {
      if (f.profit > 0) {
        win += f.profit;
        winCount++;
      } else if (f.profit < 0) {
        loss += -f.profit;
        lossCount++;
      }
    }
    return { win, loss, winCount, lossCount };
  }, [fifoFlips]);
  // 30 flip terbaru untuk tabel/card "Flip selesai (FIFO)".
  const fifoRecent = useMemo(
    () => [...fifoFlips].sort((a, b) => b.sellTime - a.sellTime).slice(0, 30),
    [fifoFlips],
  );
  const [pnl, setPnl] = useState<PnlData | null>(null);
  const [pnlLoading, setPnlLoading] = useState(true);
  const [pnlError, setPnlError] = useState<string | null>(null);

  const loadPnl = useCallback(
    async (force = false) => {
      setPnlLoading(true);
      setPnlError(null);
      try {
        const params = new URLSearchParams({ countryId, weekStart });
        if (force) params.set('_', String(Date.now()));
        const res = await fetch(`/api/tracker/trading-pnl?${params.toString()}`);
        const json = await res.json();
        if (!json.success || !json.data) throw new Error(json.error || 'Gagal memuat P&L');
        setPnl(json.data);
      } catch (err: any) {
        setPnlError(err.message || 'Terjadi kesalahan');
      } finally {
        setPnlLoading(false);
      }
    },
    [countryId, weekStart],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await loadPnl();
      if (cancelled) return;
      // Delta ingest ringan (5 halaman) lalu muat ulang bila ada data baru.
      try {
        const r = await fetch(`/api/tracker/trading-ingest?countryId=${countryId}&from=${weekStart}&pages=5`);
        const j = await r.json();
        if (!cancelled && j.success && (j.data?.newRows || 0) > 0) await loadPnl();
      } catch {
        // abaikan — data cache tetap tampil
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [countryId, weekStart, loadPnl]);

  // ─── Load donasi ───
  const [donationMonth, setDonationMonth] = useState<any>(null);
  const loadDonations = useCallback(
    async (force = false) => {
      setDonLoading(true);
      setDonError(null);
      try {
        const params = new URLSearchParams({ countryId, weekStart });
        if (force) params.set('_', String(Date.now()));
        const res = await fetch(`/api/tracker/donations?${params.toString()}`);
        const json = await res.json();
        if (!json.success || !json.data) throw new Error(json.error || 'Gagal memuat donasi');
        setDonation(json.data);

        // Fetch bulan ini (estimasi sederhana menggunakan awal bulan)
        const monthStart = weekStart.substring(0, 8) + '01';
        const pMonth = new URLSearchParams({ countryId, weekStart: monthStart });
        const rMonth = await fetch(`/api/tracker/donations?${pMonth.toString()}`);
        const jMonth = await rMonth.json();
        if (jMonth.success && jMonth.data) setDonationMonth(jMonth.data);
      } catch (err: any) {
        setDonError(err.message || 'Terjadi kesalahan');
      } finally {
        setDonLoading(false);
      }
    },
    [countryId, weekStart],
  );

  useEffect(() => {
    loadDonations();
  }, [loadDonations]);

  // ─── Load pajak market + poll ingest sampai done ───
  const fetchTaxPage = useCallback(
    async (cursor: string | null, week: string, cid: string, force = false) => {
      const params = new URLSearchParams({ countryId: cid, weekStart: week, pages: '25' });
      if (cursor) params.set('cursor', cursor);
      if (force) params.set('_', String(Date.now()));
      const res = await fetch(`/api/tracker/market-tax?${params.toString()}`);
      const json = await res.json();
      if (!json.success || !json.data) throw new Error(json.error || 'Gagal memuat pajak market');
      return json.data as TaxData;
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    pollRef.current += 1;
    const runId = pollRef.current;
    setTaxLoading(true);
    setTaxError(null);
    setPollCount(0);
    (async () => {
      try {
        let cursor: string | null = null;
        let rounds = 0;
        // eslint-disable-next-line no-constant-condition
        while (true) {
          if (cancelled || pollRef.current !== runId) return;
          const data = await fetchTaxPage(cursor, weekStart, countryId);
          if (cancelled || pollRef.current !== runId) return;
          setTax(data);
          setTaxLoading(false);
          rounds++;
          setPollCount(rounds);
          if (data.ingest.done || !data.ingest.nextCursor || rounds >= MAX_POLLS) {
            setIngesting(false);
            return;
          }
          setIngesting(true);
          cursor = data.ingest.nextCursor;
        }
      } catch (err: any) {
        if (!cancelled && pollRef.current === runId) {
          setTaxError(err.message || 'Terjadi kesalahan');
          setTaxLoading(false);
          setIngesting(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [countryId, weekStart, fetchTaxPage]);

  // Resolve username + avatar on-demand untuk baris yang namanya belum ada.
  const [usernameCache, setUsernameCache] = useState<Record<string, string>>({});
  const [avatarCache, setAvatarCache] = useState<Record<string, string>>({});
  const pendingRef = useRef<Set<string>>(new Set());
  // Id yang SUDAH pernah di-resolve tapi memang tidak punya avatar — jangan
  // diusahakan lagi. Tanpa ini effect balik-fetch → setState nama "baru" (objek
  // baru) → effect jalan lagi → infinite render loop (UI macet, kursor nyangkut).
  const noAvatarRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const ids = new Set<string>();
    const consider = (id: string, name: string, avatar: string) => {
      if (!id) return;
      const needName = !name || TRUNCATED_ID_RE.test(name);
      const needAvatar = !avatar && !noAvatarRef.current.has(id);
      if ((!needName || usernameCache[id]) && (!needAvatar || avatarCache[id])) return;
      if (needName && !usernameCache[id] && pendingRef.current.has(id)) return;
      if (!needName && needAvatar && !avatarCache[id] && pendingRef.current.has(id)) return;
      ids.add(id);
    };
    for (const d of donation?.topDonors || []) consider(d.userId, d.username, d.avatarUrl);
    for (const e of donation?.recent || []) consider(e.donorId, e.donorName, e.donorAvatar);
    for (const s of tax?.topSellers || []) consider(s.sellerId, s.name, s.avatarUrl);
    for (const t of tax?.recent || []) consider(t.sellerId, t.sellerName, t.sellerAvatar);
    for (const p of pnl?.recent || []) consider(p.counterpartyId, p.counterpartyName, '');
    if (ids.size === 0) return;
    ids.forEach((id) => pendingRef.current.add(id));
    // Batch 50/chunk via api2 + cache LS (bukan N request satu-satu).
    (async () => {
      try {
        const merged = await resolveUserNames(Array.from(ids));
        if (Object.keys(merged).length === 0) return;
        const names: Record<string, string> = {};
        const avatars: Record<string, string> = {};
        for (const [id, v] of Object.entries(merged)) {
          if (v.username && !TRUNCATED_ID_RE.test(v.username)) {
            names[id] = v.username;
            if (!v.avatarUrl) noAvatarRef.current.add(id); // sudah dicoba, tanpa avatar
          }
          if (v.avatarUrl) avatars[id] = v.avatarUrl;
        }
        // setState HANYA bila ada nilai benar-benar baru; objek baru walau isi
        // sama akan mengubah dep effect → jalan lagi → loop tak berujung.
        const newNames = Object.fromEntries(Object.entries(names).filter(([id, v]) => usernameCache[id] !== v));
        const newAvatars = Object.fromEntries(Object.entries(avatars).filter(([id, v]) => avatarCache[id] !== v));
        if (Object.keys(newNames).length > 0) setUsernameCache((prev) => ({ ...prev, ...newNames }));
        if (Object.keys(newAvatars).length > 0) setAvatarCache((prev) => ({ ...prev, ...newAvatars }));
      } finally {
        ids.forEach((id) => pendingRef.current.delete(id));
      }
    })();
  }, [donation, tax, pnl, usernameCache, avatarCache]);

  const donorName = useCallback(
    (id: string, fallback: string): string => {
      if (fallback && !TRUNCATED_ID_RE.test(fallback)) return fallback;
      return usernameCache[id] || (id ? id.slice(0, 8) : '—');
    },
    [usernameCache],
  );

  const avatarFor = useCallback(
    (id: string, fallback: string): string => avatarCache[id] || fallback || '',
    [avatarCache],
  );

  const filteredTopDonors = useMemo(() => {
    const q = donorSearch.trim().toLowerCase();
    const list = donation?.topDonors || [];
    if (!q) return list;
    return list.filter((d) => donorName(d.userId, d.username).toLowerCase().includes(q));
  }, [donation, donorSearch, donorName]);

  // Biaya negara (oil + paper upkeep + kalkulator + paper keluar)
  const [costs, setCosts] = useState<StateCosts | null>(null);
  const [costsLoading, setCostsLoading] = useState(true);
  const [costsError, setCostsError] = useState<string | null>(null);
  const [costsIngesting, setCostsIngesting] = useState(false);
  const costsPollRef = useRef(0);
  const [battleOrders, setBattleOrders] = useState<BattleOrder[]>([]);
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [openWeek, setOpenWeek] = useState<string | null>(null);
  const [warOpenWeek, setWarOpenWeek] = useState<string | null>(null);
  const [warOpenDay, setWarOpenDay] = useState<string | null>(null);
  const [oilOpen, setOilOpen] = useState(false);

  // Gabung law events + battle orders per tanggal (terbaru dulu).
  const spendDays = useMemo(() => {
    const avgDev = costs?.inputs?.averageDevelopment || 0;
    const factor = Math.max(1, Math.floor((costs?.inputs?.activePopulation || 0) / 5));
    const enemyId = costs?.inputs?.enemyId || '';
    type Row =
      | { at: string; kind: 'law'; title: string; sub: string; paper: number | null; coins: number | null }
      | { at: string; kind: 'order'; side: string; vs: string; region: string; priority: string; paper: number; calc: string };
    const rows: Row[] = [];
    for (const e of costs?.spend?.events || []) {
      const d = e.detail || {};
      if (e.kind === 'defensivePactFormed') {
        rows.push({ at: e.at, kind: 'law', title: 'Pact formed', sub: `10 × ${formatFullMoney(avgDev / 10)}`, paper: e.paper, coins: null });
      } else if (e.kind === 'warDeclared') {
        rows.push({ at: e.at, kind: 'law', title: `War declared (${d.side || '?'})`, sub: 'base TBD', paper: null, coins: null });
      } else if (e.kind === 'countryMoneyTransfer') {
        const rate = Number(d.feeRate ?? 1);
        const dir = d.direction === 'out' ? 'keluar' : 'masuk';
        rows.push({ at: e.at, kind: 'law', title: `Transfer ${formatFullMoney(Number(d.money) || 0)} (${dir})`, sub: d.direction === 'out' ? `fee ${rate * 100}%` : '', paper: e.paper, coins: null });
      } else if (e.kind === 'newPresident') {
        rows.push({ at: e.at, kind: 'law', title: 'Presiden baru', sub: '', paper: null, coins: e.coins });
      }
    }
    const baseOf = (p: string): number => {
      const v = parseFloat(String(p || ''));
      if (v >= 15) return 20;
      if (v >= 10) return 10;
      return 5;
    };
    for (const o of battleOrders) {
      const base = baseOf(o.priority);
      const vsE = !!enemyId && o.vsCountryId === enemyId;
      const pactSup = o.discountReason === 'pact-support';
      rows.push({
        at: o.at, kind: 'order',
        side: String(o.side || '').toUpperCase() === 'ATTACKER' ? 'ATK' : 'DEF',
        vs: o.vsCountryName || o.vsCountryId.slice(0, 6),
        region: o.region || '',
        priority: o.priority || '',
        paper: Number(o.paper) || 0,
        calc: `${base} × ${factor}${vsE ? ' × ½ enemy' : pactSup ? ' × ½ pact' : ''}`,
      });
    }
    const groups = new Map<string, { rows: Row[]; paper: number; coins: number }>();
    for (const r of rows) {
      const key = String(r.at).slice(0, 10);
      let g = groups.get(key);
      if (!g) {
        g = { rows: [], paper: 0, coins: 0 };
        groups.set(key, g);
      }
      g.rows.push(r);
      if (r.kind === 'law') {
        if (typeof r.paper === 'number') g.paper += r.paper;
        if (typeof r.coins === 'number') g.coins += r.coins;
      } else {
        g.paper += r.paper;
      }
    }
    return [...groups.entries()]
      .sort((a, b) => (a[0] < b[0] ? 1 : -1))
      .map(([day, g]) => ({
        day,
        label: (() => {
          const d = new Date(`${day}T00:00:00.000Z`);
          return `${DAY_ID[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTH_ID[d.getUTCMonth()]}`;
        })(),
        ...g,
        rows: g.rows.sort((a, b) => (a.at < b.at ? 1 : -1)),
      }));
  }, [costs, battleOrders]);

  // Accordion hari default TERTUTUP (buka manual per tanggal).

  const fetchCostsPage = useCallback(
    async (cursor: string | null, cid: string, force = false) => {
      const params = new URLSearchParams({ countryId: cid, from: '2026-10-01', pages: '15' });
      if (cursor) params.set('cursor', cursor);
      if (force) params.set('_', String(Date.now()));
      const res = await fetch(`/api/tracker/state-costs?${params.toString()}`);
      const json = await res.json();
      if (!json.success || !json.data) throw new Error(json.error || 'Gagal memuat biaya negara');
      return json.data as StateCosts;
    },
    [],
  );

  const startCostsPoll = useCallback(
    (force = false) => {
      costsPollRef.current += 1;
      const runId = costsPollRef.current;
      setCostsLoading(true);
      setCostsError(null);
      (async () => {
        try {
          let cursor: string | null = null;
          let rounds = 0;
          // eslint-disable-next-line no-constant-condition
          while (true) {
            if (costsPollRef.current !== runId) return;
            const data = await fetchCostsPage(cursor, countryId, force && rounds === 0);
            if (costsPollRef.current !== runId) return;
            setCosts(data);
            setCostsLoading(false);
            rounds++;
            if (data.ingest.done || !data.ingest.nextCursor || rounds >= MAX_POLLS) {
              setCostsIngesting(false);
              return;
            }
            setCostsIngesting(true);
            cursor = data.ingest.nextCursor;
          }
        } catch (err: any) {
          if (costsPollRef.current === runId) {
            setCostsError(err.message || 'Terjadi kesalahan');
            setCostsLoading(false);
            setCostsIngesting(false);
          }
        }
      })();
    },
    [countryId, fetchCostsPage],
  );

  useEffect(() => {
    startCostsPoll();
    return () => {
      costsPollRef.current += 1;
    };
  }, [startCostsPoll]);

  // Order kertas per battle + pengeluaran perang (bounty + kontrak).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/tracker/battle-orders?countryId=${countryId}`);
        const json = await res.json();
        if (!cancelled && json.success && Array.isArray(json.data?.orders)) {
          setBattleOrders(json.data.orders);
        }
      } catch {
        // abaikan — section order kosong
      }
      // Pengeluaran perang: isi bounty + mercenary dulu, lalu refresh costs.
      try {
        const bRes = await fetch(`/api/tracker/bounty-ingest?countryId=${countryId}`);
        const bJson = await bRes.json();
      } catch {
        // abaikan
      }
      try {
        const mRes = await fetch(`/api/tracker/mercenary-ingest?countryId=${countryId}&pages=8`);
        const mJson = await mRes.json();
      } catch {
        // abaikan
      }
      if (!cancelled) {
        startCostsPoll(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [countryId, startCostsPoll]);

  // ─── KAS NEGARA: income & spending mingguan ───
  const [kasWeeks, setKasWeeks] = useState<KasWeek[]>([]);
  const [kasLoading, setKasLoading] = useState(true);
  const [kasError, setKasError] = useState<string | null>(null);
  const [kasBreakdown, setKasBreakdown] = useState<KasBreakdown | null>(null);
  const [wageTaxData, setWageTaxData] = useState<any>(null);
  const kasRunRef = useRef(0);

  const loadKas = useCallback(async () => {
    const runId = ++kasRunRef.current;
    setKasLoading(true);
    setKasError(null);
    try {
      // Ringkasan pajak tenaga kerja dari Supabase (keyless).
      try {
        const wtRes = await fetch(`${import.meta.env.VITE_API_BASE || ''}/api/tracker/state-wage-tax?countryId=${countryId}`).then(r => r.ok ? r.json() : null);
        if (wtRes?.success) setWageTaxData(wtRes.data);
      } catch (e) {
        // Abaikan jika tidak tersedia
      }

      const res = await fetchWarera('inventoryAccount.getInventoryAccounts', { ownerId: countryId });
      if (kasRunRef.current !== runId) return;
      if (res.success && Array.isArray(res.data)) {
        setKasWeeks(res.data as KasWeek[]);
      }
    } catch (err: any) {
      // Data kas negara butuh login game; tanpa token bagian ini kosong.
    } finally {
      if (kasRunRef.current === runId) setKasLoading(false);
    }
  }, [countryId]);

  // Rincian formula Regions Development (opsional — disembunyikan bila gagal).
  useEffect(() => {
    let cancelled = false;
    setKasBreakdown(null);
    (async () => {
      try {
        const cRes = await fetchWarera('country.getCountryById', { countryId });
        if (cancelled || !cRes.success || !cRes.data) return;
        const c = cRes.data;
        const sumDev = Number(c.currentDevelopment) || 0;
        const resourcePercent = Number(c.strategicResources?.bonuses?.developmentPercent) || 0;
        let partyBonus = 0;
        let partyLabel = 'tanpa bonus development';
        if (c.rulingParty) {
          const pRes = await fetchWarera('party.getById', { partyId: c.rulingParty });
          const imp = Number(pRes.data?.ethics?.imperialism);
          if (imp === -1) {
            partyBonus = 0.5;
            partyLabel = 'Republican +50%';
          } else if (imp === -2) {
            partyBonus = 1.5;
            partyLabel = 'Fanatic Republican +150% (core only)';
          }
        }
        if (cancelled) return;
        setKasBreakdown({
          sumDev,
          partyBonus,
          partyLabel,
          resourcePercent,
          estimatePerDay: sumDev * (1 + partyBonus) * (1 + resourcePercent / 100),
        });
      } catch {
        // eksplinasi opsional — biarkan kosong
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [countryId]);

  useEffect(() => {
    loadKas();
  }, [loadKas]);

  const kasWeek = useMemo(
    () => kasWeeks.find((w) => w.yearWeek === isoWeekKey(weekStart)) || null,
    [kasWeeks, weekStart],
  );
  const kasPrevWeek = useMemo(
    () => kasWeeks.find((w) => w.yearWeek === isoWeekKey(shiftWeek(weekStart, -7))) || null,
    [kasWeeks, weekStart],
  );
  const kasIncomeTotal = useMemo(
    () => (kasWeek?.incomes ? Object.values(kasWeek.incomes).reduce((a, b) => a + (Number(b) || 0), 0) : 0),
    [kasWeek],
  );
  const kasSpendTotal = useMemo(
    () => (kasWeek?.spending ? Object.values(kasWeek.spending).reduce((a, b) => a + (Number(b) || 0), 0) : 0),
    [kasWeek],
  );
  // Kredit harian game masuk tiap 00:00 UTC sejak awal minggu.
  const kasCredits = useMemo(() => {
    const start = new Date(`${weekStart}T00:00:00.000Z`).getTime();
    const end = start + 7 * 86400000;
    const now = Date.now();
    return Math.max(1, Math.min(7, Math.floor((Math.min(now, end) - start) / 86400000) + 1));
  }, [weekStart]);

  const kasDaily = useMemo(() => {
    const daysSince = (fromIso?: string | null) => {
      const t = fromIso ? Date.parse(fromIso) : NaN;
      if (!Number.isFinite(t)) return 1;
      return Math.max(1, Math.floor((Date.now() - t) / 86400000) + 1);
    };
    
    // Gunakan jumlah hari dalam minggu ini (1-7) untuk total mingguan
    const wDays = Math.max(1, Number(wageTaxData?.coverage?.daysCollected) || 1);
    const pDays = daysSince(pnl?.from);

    const income: { label: string; value: number; ready: boolean }[] = [
      {
        label: 'Regions Development',
        value: (kasBreakdown?.estimatePerDay || 0) * kasCredits,
        ready: !!kasBreakdown,
      },
      {
        label: 'Transfer to Country',
        value: Number(kasWeek?.incomes?.transferToCountry) || 0,
        ready: !!kasWeek?.incomes?.transferToCountry,
      },
      {
        label: 'Foreign Citizen Work',
        value: (Number(wageTaxData?.foreignCitizenWork?.estimate) || 0),
        ready: !!wageTaxData,
      },
      {
        label: 'Donation',
        value: (Number(donation?.week?.total) || 0),
        ready: !!donation,
      },
      {
        label: 'Market Taxes',
        value: (Number(tax?.aggregate?.totalTax) || 0),
        ready: !!tax,
      },
      {
        label: 'Income Taxes',
        value: (Number(wageTaxData?.incomeTaxes?.estimate) || 0),
        ready: !!wageTaxData,
      },
      {
        label: 'Manager Income Taxes',
        value: (Number(wageTaxData?.managerIncomeTaxes?.estimate) || 0),
        ready: !!wageTaxData,
      },
      {
        label: 'Mercenary Contract Auction',
        value: Number(kasWeek?.incomes?.mercenaryContractAuction) || 0,
        ready: !!kasWeek?.incomes?.mercenaryContractAuction,
      },
      {
        label: 'Battle Bounty',
        value: Number(kasWeek?.incomes?.battleBounty) || 0,
        ready: !!kasWeek?.incomes?.battleBounty,
      },
      {
        label: 'Trading Market',
        value: (Number(pnl?.totalSell) || 0),
        ready: !!pnl,
      },
    ];

    const spending: { label: string; value: number; ready: boolean }[] = [
      {
        label: 'Government Wage',
        value: (Number(costs?.government?.total) || 0) * kasCredits,
        ready: !!costs,
      },
      {
        label: 'Transfer to Country',
        value: Number(kasWeek?.spending?.transferToCountry) || 0,
        ready: !!kasWeek?.spending?.transferToCountry,
      },
      {
        label: 'Battle Bounty',
        value: Number(kasWeek?.spending?.battleBounty) || 0,
        ready: !!kasWeek?.spending?.battleBounty,
      },
      {
        label: 'Mercenary Contract Auction',
        value: Number(kasWeek?.spending?.mercenaryContractAuction) || 0,
        ready: !!kasWeek?.spending?.mercenaryContractAuction,
      },
      {
        label: 'Merc. Contract Cancellation',
        value: Number(kasWeek?.spending?.mercenaryContractCancellationPenalty) || 0,
        ready: !!kasWeek?.spending?.mercenaryContractCancellationPenalty,
      },
      {
        label: 'Trading Market',
        value: (Number(pnl?.totalBuy) || 0),
        ready: !!pnl,
      },
    ];

    const incomeTotal = income.reduce((a, r) => a + (r.ready ? r.value : 0), 0);
    const spendTotal = spending.reduce((a, r) => a + (r.ready ? r.value : 0), 0);
    const hasAny = income.some((r) => r.ready) || spending.some((r) => r.ready);
    return { income, spending, incomeTotal, spendTotal, balance: incomeTotal - spendTotal, hasAny };
  }, [kasBreakdown, wageTaxData, donation, tax, pnl, costs, kasWeek, kasCredits]);

  // Group war data for compact display
  const warCompactRows = useMemo(() => {
    if (!costs?.war?.weeks?.length) return [];
    return costs.war.weeks.map((w) => {
      const groupedDays = w.days.map(d => ({
        ...d,
        grouped: groupWarItemsByRegion({ days: [d] })
      }));
      return { ...w, days: groupedDays };
    });
  }, [costs?.war?.weeks]);

  const kasIncomeRows = useMemo(() => {
    const rows = Object.entries(kasWeek?.incomes || {});
    return rows
      .filter(([, v]) => Math.abs(Number(v) || 0) > 0.0009)
      .sort((a, b) => Math.abs(Number(b[1])) - Math.abs(Number(a[1])));
  }, [kasWeek]);

  const kasSpendRows = useMemo(
    () =>
      Object.entries(kasWeek?.spending || {})
        .filter(([, v]) => Math.abs(Number(v) || 0) > 0.0009)
        .sort((a, b) => Math.abs(Number(b[1])) - Math.abs(Number(a[1]))),
    [kasWeek],
  );
  // Kredit harian game masuk tiap 00:00 UTC sejak awal minggu.
  // (Deklarasi ganda dihapus)
  const kasDevPerDay = kasWeek ? (Number(kasWeek.incomes?.regionsDevelopment) || 0) / kasCredits : 0;

  const refreshAll = () => {
    loadKas();
    loadDonations(true);
    loadPnl(true);
    startCostsPoll(true);
    pollRef.current += 1; // hentikan poll lama
    setTax(null);
    setTaxLoading(true);
    setTaxError(null);
    pollRef.current += 1;
    const runId = pollRef.current;
    (async () => {
      try {
        let cursor: string | null = null;
        let rounds = 0;
        // eslint-disable-next-line no-constant-condition
        while (true) {
          if (pollRef.current !== runId) return;
          const data = await fetchTaxPage(cursor, weekStart, countryId, rounds === 0);
          if (pollRef.current !== runId) return;
          setTax(data);
          setTaxLoading(false);
          rounds++;
          setPollCount(rounds);
          if (data.ingest.done || !data.ingest.nextCursor || rounds >= MAX_POLLS) {
            setIngesting(false);
            return;
          }
          setIngesting(true);
          cursor = data.ingest.nextCursor;
        }
      } catch (err: any) {
        if (pollRef.current === runId) {
          setTaxError(err.message || 'Terjadi kesalahan');
          setTaxLoading(false);
          setIngesting(false);
        }
      }
    })();
  };

  return (
    <div className="space-y-4">
      {/* HEADER: negara + navigator minggu + refresh */}
      <div className="bg-[#12141C] border border-slate-800 rounded-2xl p-3 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Tracking Negara</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="bg-[#0C0D13] border border-slate-800 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-300">
              Indonesia
            </span>
            <button
              onClick={refreshAll}
              disabled={donLoading}
              className="flex items-center gap-1.5 text-slate-400 hover:text-white text-xs px-2.5 py-1.5 rounded-lg border border-slate-800 hover:border-slate-700 transition duration-150 cursor-pointer disabled:text-slate-600 disabled:cursor-not-allowed"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${donLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>
        <div className="lg:hidden sticky top-0 z-10 -mx-1 px-1 py-1.5 bg-[#07080D]">
          <div className="flex gap-1 p-1 rounded-xl border border-slate-800/80 bg-[#0C0D13]">
            {([
              ['rincian', 'Rincian'],
              ['income', 'Income'],
              ['spending', 'Spending']
            ] as const).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setSub(id)}
                className={`flex-1 py-1.5 text-[11px] rounded-lg transition cursor-pointer ${sub === id ? 'bg-emerald-500/15 text-emerald-400 font-bold' : 'text-slate-400'
                  }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Navigator minggu Senin–Senin */}
        <div className="flex items-center justify-between gap-2 bg-[#08090C] border border-slate-800 rounded-xl px-2 py-1.5">
          <button
            onClick={() => setWeekStart((w) => shiftWeek(w, -1))}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/60 transition cursor-pointer"
            aria-label="Minggu sebelumnya"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="text-center min-w-0">
            <div className="text-xs font-bold text-slate-200 truncate hidden min-[420px]:block">{weekLabel(weekStart)}</div>
            <div className="text-xs font-bold text-slate-200 min-[420px]:hidden">{compactWeekLabel(weekStart)}</div>
            {!isCurrentWeek && (
              <button
                onClick={() => setWeekStart(mondayOf(new Date()))}
                className="text-[10px] text-sky-400 hover:text-sky-300 font-semibold transition cursor-pointer"
              >
                ← Kembali ke minggu ini
              </button>
            )}
          </div>
          <button
            onClick={() => !isCurrentWeek && setWeekStart((w) => shiftWeek(w, 1))}
            disabled={isCurrentWeek}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/60 transition cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
            aria-label="Minggu berikutnya"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Grid 2 kolom di desktop (hemat ruang vertikal), 1 kolom di mobile */}
      <div className="grid gap-4 lg:grid-cols-2 items-start">

        {/* ══════════ SECTION 1: DONASI MINGGUAN ══════════ */}
        <div className={`bg-[#0C0D13] border border-slate-800 rounded-2xl overflow-hidden min-w-0 ${sub === 'income' ? 'block' : 'hidden'} lg:block`}>
            <div className="px-3 py-2.5 border-b border-slate-800 flex items-center justify-between">
              <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                <DonationIcon className="w-3.5 h-3.5 text-amber-400" /> Donasi Mingguan
              </h3>
              <span className="text-[10px] text-slate-500">
                {donation ? `${formatFullMoney(donation.week.total)} minggu ini · ${formatFullMoney(donation.month.total)} bulan ini` : '…'}
              </span>
            </div>

            {donLoading && (
              <div className="p-8 flex flex-col items-center justify-center gap-2">
                <RefreshCw className="w-5 h-5 animate-spin text-sky-500" />
                <span className="text-xs text-slate-400">Memuat donasi…</span>
              </div>
            )}
            {donError && (
              <div className="m-3 bg-rose-950/20 border border-rose-500/30 rounded-xl p-4 flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                <div>
                  <h4 className="text-sm font-bold text-rose-400">Gagal memuat donasi</h4>
                  <p className="text-xs text-rose-300/70 mt-1">{donError}</p>
                </div>
              </div>
            )}

            {!donLoading && !donError && donation && (
              <div className="p-3 space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="bg-[#12141C] border border-slate-800 rounded-2xl p-3">
                    <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                      <Wallet className="w-3 h-3" /> Total
                    </div>
                    <div className="text-lg font-black font-mono text-slate-100 flex items-center gap-1 mt-1">
                      {formatMoney(donation.week.total)} <CurrencyIcon className="w-3.5 h-3.5" />
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">minggu ini</div>
                  </div>
                  <div className="bg-[#12141C] border border-slate-800 rounded-2xl p-3">
                    <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                      <History className="w-3 h-3" /> Donasi
                    </div>
                    <div className="text-lg font-black font-mono text-slate-100 mt-1">
                      {donation.week.count.toLocaleString('id-ID')}×
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">pemberian</div>
                  </div>
                  <div className="bg-[#12141C] border border-slate-800 rounded-2xl p-3">
                    <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                      <HandCoins className="w-3 h-3" /> Donatur
                    </div>
                    <div className="text-lg font-black font-mono text-slate-100 mt-1">
                      {donation.week.donors.toLocaleString('id-ID')}
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">unik minggu ini</div>
                  </div>
                  <div className="bg-[#12141C] border border-slate-800 rounded-2xl p-3">
                    <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                      <TrendingUp className="w-3 h-3" /> Bulan Ini
                    </div>
                    <div className="text-lg font-black font-mono text-slate-100 flex items-center gap-1 mt-1">
                      {formatMoney(donation.month.total)} <CurrencyIcon className="w-3.5 h-3.5" />
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">{donation.month.month}</div>
                  </div>
                </div>

                <div className="relative">
                  <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={donorSearch}
                    onChange={(e) => setDonorSearch(e.target.value)}
                    placeholder="Cari donatur…"
                    className="w-full bg-[#08090C] border border-slate-800 focus:border-sky-500/50 rounded-xl pl-9 pr-3 py-2 text-sm text-slate-200 outline-none placeholder:text-slate-600"
                  />
                </div>

                {filteredTopDonors.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    Belum ada donasi minggu ini.
                  </div>
                ) : (
                  <>
                    <div className="hidden sm:block overflow-x-auto max-h-80 overflow-y-auto rounded-xl border border-slate-800/60">
                      <table className="w-full text-left text-xs min-w-[520px]">
                        <thead className="sticky top-0 bg-[#12141C]">
                          <tr className="text-[9px] uppercase tracking-wider text-slate-500 border-b border-slate-800/60">
                            <th className="px-3 py-2 font-bold">Top Donatur</th>
                            <th className="px-3 py-2 font-bold text-right">Total</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredTopDonors.map((d) => (
                            <tr key={d.userId} className="border-b border-slate-800/40 hover:bg-slate-800/20">
                              <td className="px-3 py-2 font-semibold text-slate-200">
                                <div className="flex items-center gap-2">
                                  <Avatar url={avatarFor(d.userId, d.avatarUrl)} name={donorName(d.userId, d.username)} />
                                  <span>{donorName(d.userId, d.username)}</span>
                                </div>
                              </td>
                              <td className="px-3 py-2 text-right font-mono text-amber-300">
                                {formatFullMoney(d.total)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="sm:hidden max-h-80 overflow-y-auto space-y-1.5">
                      {filteredTopDonors.map((d) => (
                        <div key={d.userId} className="flex items-center gap-2.5 bg-[#12141C] border border-slate-800/60 rounded-xl px-2.5 py-2">
                          <Avatar url={avatarFor(d.userId, d.avatarUrl)} name={donorName(d.userId, d.username)} />
                          <span className="min-w-0 flex-1 truncate text-xs font-semibold text-slate-200">
                            {donorName(d.userId, d.username)}
                          </span>
                          <span className="shrink-0 font-mono text-xs text-amber-300">{formatFullMoney(d.total)}</span>
                        </div>
                      ))}
                    </div>

                    {(donation.recent?.length || 0) > 0 && (
                      <div className="mt-6 space-y-3">
                        <div className="flex items-center justify-between px-1">
                          <h4 className="text-[10px] font-bold text-slate-500 uppercase tracking-widest flex items-center gap-1.5">
                            <History className="w-3 h-3" /> Riwayat Donasi Terbaru
                          </h4>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-60 overflow-y-auto pr-1">
                          {donation.recent.map((e, i) => (
                            <div key={i} className="bg-[#12141C]/50 border border-slate-800/40 rounded-xl p-2.5 flex items-center gap-3">
                              <Avatar url={avatarFor(e.donorId, e.donorAvatar)} name={donorName(e.donorId, e.donorName)} />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[11px] font-bold text-slate-200 truncate">{donorName(e.donorId, e.donorName)}</span>
                                  <span className="text-[11px] font-black font-mono text-amber-400 shrink-0">+{formatMoney(e.money)}</span>
                                </div>
                                <div className="text-[9px] text-slate-500 mt-0.5">{fmtWIB(e.at)}</div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

        {/* ══════════ SECTION: PAJAK MARKET (1%) ══════════ */}
        <div className={`bg-[#0C0D13] border border-slate-800 rounded-2xl overflow-hidden min-w-0 ${show('income')}`}>
          <div className="px-3 py-2.5 border-b border-slate-800 flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
              <Coins className="w-3.5 h-3.5 text-emerald-400" /> Pajak Market
            </h3>
            <span className="text-[10px] text-slate-500">
              {tax ? `${tax.aggregate.txCount.toLocaleString('id-ID')} penjualan` : '…'}
            </span>
          </div>

          {taxLoading && (
            <div className="p-8 flex flex-col items-center justify-center gap-2">
              <RefreshCw className="w-5 h-5 animate-spin text-sky-500" />
              <span className="text-xs text-slate-400">Mengumpulkan data pajak…</span>
            </div>
          )}
          {taxError && (
            <div className="m-3 bg-rose-950/20 border border-rose-500/30 rounded-xl p-4 flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div>
                <h4 className="text-sm font-bold text-rose-400">Gagal memuat pajak market</h4>
                <p className="text-xs text-rose-300/70 mt-1">{taxError}</p>
              </div>
            </div>
          )}

          {!taxLoading && !taxError && tax && (
            <div className="p-3 space-y-3">
              {ingesting && (
                <div className="bg-[#12141C] border border-sky-500/20 rounded-xl p-3">
                  <div className="flex items-center justify-between text-[11px] mb-1.5">
                    <span className="text-sky-300 font-semibold flex items-center gap-1.5">
                      <RefreshCw className="w-3 h-3 animate-spin" /> Mengumpulkan transaksi…
                    </span>
                    <span className="text-slate-500 font-mono">
                      {tax.ingest.oldestSeen ? `sampai ${formatDate(tax.ingest.oldestSeen)}` : ''} · {pollCount} batch
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                    <div className="h-full bg-sky-500 rounded-full animate-pulse" style={{ width: '60%' }} />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="bg-[#12141C] border border-slate-800 rounded-2xl p-3">
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                    <Wallet className="w-3 h-3" /> Pajak Masuk
                  </div>
                  <div className="text-lg font-black font-mono text-emerald-400 flex items-center gap-1 mt-1">
                    {formatMoney(tax.aggregate.totalTax)} <CurrencyIcon className="w-3.5 h-3.5" />
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">1% kas negara</div>
                </div>
                <div className="bg-[#12141C] border border-slate-800 rounded-2xl p-3">
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                    <TrendingUp className="w-3 h-3" /> Volume
                  </div>
                  <div className="text-lg font-black font-mono text-slate-100 flex items-center gap-1 mt-1">
                    {formatMoney(tax.aggregate.totalVolume)} <CurrencyIcon className="w-3.5 h-3.5" />
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">nilai penjualan</div>
                </div>
                <div className="bg-[#12141C] border border-slate-800 rounded-2xl p-3">
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                    <Package className="w-3 h-3" /> Transaksi
                  </div>
                  <div className="text-lg font-black font-mono text-slate-100 mt-1">
                    {tax.aggregate.txCount.toLocaleString('id-ID')}
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">penjualan gear</div>
                </div>
                <div className="bg-[#12141C] border border-slate-800 rounded-2xl p-3">
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                    <Radar className="w-3 h-3" /> Penjual
                  </div>
                  <div className="text-lg font-black font-mono text-slate-100 mt-1">
                    {tax.aggregate.sellerCount.toLocaleString('id-ID')}
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">dari {tax.citizenCount} citizen</div>
                </div>
              </div>

              {tax.topSellers.length > 0 && (
                <>
                  <div className="hidden sm:block overflow-x-auto max-h-72 overflow-y-auto rounded-xl border border-slate-800/60">
                    <table className="w-full text-left text-xs min-w-[480px]">
                      <thead className="sticky top-0 bg-[#12141C]">
                        <tr className="text-[9px] uppercase tracking-wider text-slate-500 border-b border-slate-800/60">
                          <th className="px-3 py-2 font-bold">Top Seller</th>
                          <th className="px-3 py-2 font-bold text-right">Penjualan</th>
                          <th className="px-3 py-2 font-bold text-right">Pajak</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tax.topSellers.map((s) => (
                          <tr key={s.sellerId} className="border-b border-slate-800/40 hover:bg-slate-800/20">
                            <td className="px-3 py-2 font-semibold text-slate-200">
                              <div className="flex items-center gap-2">
                                <Avatar url={avatarFor(s.sellerId, s.avatarUrl)} name={s.name} />
                                <span>{s.name}</span>
                              </div>
                            </td>
                            <td className="px-3 py-2 text-right font-mono text-slate-300">{formatFullMoney(s.volume)}</td>
                            <td className="px-3 py-2 text-right font-mono font-bold text-emerald-400">
                              +{formatFullMoney(s.tax)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="sm:hidden max-h-72 overflow-y-auto space-y-1.5">
                    {tax.topSellers.map((s) => (
                      <div key={s.sellerId} className="flex items-center gap-2.5 bg-[#12141C] border border-slate-800/60 rounded-xl px-2.5 py-2">
                        <Avatar url={avatarFor(s.sellerId, s.avatarUrl)} name={s.name} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-semibold text-slate-200" title={s.name}>{s.name}</div>
                          <div className="font-mono text-[10px] text-slate-500">jual {formatFullMoney(s.volume)}</div>
                        </div>
                        <div className="shrink-0 text-right">
                          <div className="font-mono text-xs font-bold text-emerald-400">+{formatFullMoney(s.tax)}</div>
                          <div className="text-[9px] uppercase text-slate-600">pajak</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {tax.recent.length > 0 && (
                <div>
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider mb-1.5 flex items-center gap-1">
                    <History className="w-3 h-3" /> Penjualan kena pajak terbaru
                  </div>
                  <div className="hidden sm:block overflow-x-auto max-h-72 overflow-y-auto rounded-xl border border-slate-800/60">
                    <table className="w-full text-left text-xs min-w-[560px]">
                      <thead className="sticky top-0 bg-[#12141C]">
                        <tr className="text-[9px] uppercase tracking-wider text-slate-500 border-b border-slate-800/60">
                          <th className="px-3 py-2 font-bold">Waktu</th>
                          <th className="px-3 py-2 font-bold">Item</th>
                          <th className="px-3 py-2 font-bold">Seller</th>
                          <th className="px-3 py-2 font-bold text-right">Laku</th>
                          <th className="px-3 py-2 font-bold text-right">Pajak</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tax.recent.map((t) => (
                          <tr key={t.txId} className="border-b border-slate-800/40 hover:bg-slate-800/20">
                            <td className="px-3 py-2 text-slate-400 whitespace-nowrap">{formatDate(t.soldAt)}</td>
                            <td className="px-3 py-2">
                              <div className="flex items-center gap-2">
                                <div className="w-5 h-5 shrink-0 flex items-center justify-center">
                                  <ItemIcon itemCode={t.itemCode} size="sm" className="w-full h-full object-contain" />
                                </div>
                                <span className="font-semibold text-slate-200">{getItemName(t.itemCode)}</span>
                              </div>
                            </td>
                            <td className="px-3 py-2 text-slate-300">
                              <div className="flex items-center gap-2">
                                <Avatar url={avatarFor(t.sellerId, t.sellerAvatar)} name={t.sellerName} />
                                <span>{t.sellerName}</span>
                              </div>
                            </td>
                            <td className="px-3 py-2 text-right font-mono text-slate-300">{formatFullMoney(t.money)}</td>
                            <td className="px-3 py-2 text-right font-mono font-bold text-emerald-400">
                              +{formatFullMoney(t.tax)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="sm:hidden max-h-72 overflow-y-auto space-y-1.5">
                    {tax.recent.map((t) => (
                      <div key={t.txId} className="flex items-center gap-2.5 bg-[#12141C] border border-slate-800/60 rounded-xl px-2.5 py-2">
                        <div className="w-6 h-6 shrink-0 flex items-center justify-center">
                          <ItemIcon itemCode={t.itemCode} size="sm" className="w-full h-full object-contain" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-semibold text-slate-200" title={getItemName(t.itemCode)}>{getItemName(t.itemCode)}</div>
                          <div className="flex items-center gap-1.5 text-[10px] text-slate-500 min-w-0">
                            <Avatar url={avatarFor(t.sellerId, t.sellerAvatar)} name={t.sellerName} />
                            <span className="truncate">{t.sellerName}</span>
                            <span className="text-slate-600 shrink-0">· {formatDate(t.soldAt)}</span>
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          <div className="font-mono text-xs font-bold text-emerald-400">+{formatFullMoney(t.tax)}</div>
                          <div className="font-mono text-[9px] text-slate-500">laku {formatFullMoney(t.money)}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {tax.weeks.length > 0 && (
                <div>
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                    Arsip minggu
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {tax.weeks.map((w) => (
                      <button
                        key={w.weekStart}
                        onClick={() => setWeekStart(w.weekStart)}
                        className={`text-[11px] font-mono px-2.5 py-1 rounded-lg border transition cursor-pointer ${w.weekStart === weekStart
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : 'bg-[#12141C] text-slate-400 border-slate-800 hover:border-slate-600'
                          }`}
                      >
                        {w.weekStart.slice(8, 10)}/{(Number(w.weekStart.slice(5, 7)))} · {formatMoney(w.totalTax)}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

              {/* ══════════ SECTION: P&L TRADING  ══════════ */}
        <div className={`bg-[#0C0D13] border border-slate-800 rounded-2xl overflow-hidden min-w-0 ${show('rincian')}`}>
          <div className="px-3 py-2.5 border-b border-slate-800 flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
              <TrendingUp className="w-3.5 h-3.5 text-sky-400" /> Trading INDONESIA
            </h3>
            <span className="text-[10px] text-slate-500">
              {pnl ? `minggu ${new Date(weekStart).toLocaleDateString('id-ID', {day: 'numeric', month: 'short'})} · ${pnl.txCount.toLocaleString('id-ID')} transaksi` : '…'}
            </span>
          </div>

          {pnlLoading && (
            <div className="p-8 flex flex-col items-center justify-center gap-2">
              <RefreshCw className="w-5 h-5 animate-spin text-sky-500" />
              <span className="text-xs text-slate-400">Memuat P&amp;L…</span>
            </div>
          )}
          {pnlError && (
            <div className="m-3 bg-rose-950/20 border border-rose-500/30 rounded-xl p-4 flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div>
                <h4 className="text-sm font-bold text-rose-400">Gagal memuat P&amp;L</h4>
                <p className="text-xs text-rose-300/70 mt-1">{pnlError}</p>
              </div>
            </div>
          )}

          {!pnlLoading && !pnlError && pnl && (
            <div className="p-3 space-y-3">
              <div className="grid grid-cols-3 gap-2.5">
                <div className="bg-[#12141C] border border-slate-800 rounded-2xl p-3">
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                    <Wallet className="w-3 h-3" /> Belanja
                  </div>
                  <div className="text-lg font-black font-mono text-rose-400 flex items-center gap-1 mt-1">
                    {formatMoney(pnl.totalBuy)} <CurrencyIcon className="w-3.5 h-3.5" />
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">{pnl.buyCount.toLocaleString('id-ID')}× beli</div>
                </div>
                <div className="bg-[#12141C] border border-slate-800 rounded-2xl p-3">
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                    <TrendingUp className="w-3 h-3" /> Pendapatan
                  </div>
                  <div className="text-lg font-black font-mono text-emerald-400 flex items-center gap-1 mt-1">
                    {formatMoney(pnl.totalSell)} <CurrencyIcon className="w-3.5 h-3.5" />
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">{pnl.sellCount.toLocaleString('id-ID')}× jual</div>
                </div>
                <div className="bg-[#12141C] border border-slate-800 rounded-2xl p-3">
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                    <Package className="w-3 h-3" /> Net
                  </div>
                  <div className={`text-lg font-black font-mono mt-1 flex items-center gap-1 ${pnl.net >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {pnl.net >= 0 ? '+' : ''}{formatMoney(pnl.net)} <CurrencyIcon className="w-3.5 h-3.5" />
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">{pnl.net >= 0 ? 'surplus' : 'defisit'}</div>
                </div>
              </div>

              {/* FIFO REALIZED — hanya yang sudah laku (stok awal = 0) */}
              <div className="bg-[#12141C] border border-emerald-500/25 rounded-2xl p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div>
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Realized FIFO</div>
                  <div className={`text-xl font-black font-mono mt-0.5 ${fifoRealized >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {fifoLoading ? '…' : `${fifoRealized >= 0 ? '+' : ''}${formatMoney(fifoRealized)}`}
                  </div>
                </div>
                <div className="text-left sm:text-right text-[11px] font-mono space-y-0.5">
                  <div className="text-slate-400">{fifoFlips.length} flip · win {fifoWinRate.toFixed(0)}%</div>
                  <div className="text-slate-500">
                    <span className="text-emerald-400/80">+{formatMoney(fifoGross.win)} ({fifoGross.winCount})</span>
                    {' · '}
                    <span className="text-rose-400/80">-{formatMoney(fifoGross.loss)} ({fifoGross.lossCount})</span>
                  </div>
                </div>
              </div>

              {fifoFlips.length > 0 && (
                <div>
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                    Flip selesai (FIFO)
                  </div>
                  <div className="hidden sm:block overflow-x-auto max-h-30 overflow-y-auto rounded-xl border border-slate-800/60">
                    <table className="w-full text-left text-[11px] min-w-0">
                      <thead className="sticky top-0 bg-[#12141C]">
                        <tr className="text-[9px] uppercase tracking-wider text-slate-500 border-b border-slate-800/60">
                          <th className="px-2 py-1.5 font-bold">Item</th>
                          <th className="px-2 py-1.5 font-bold text-right">Beli</th>
                          <th className="px-2 py-1.5 font-bold text-right">Jual</th>
                          <th className="px-2 py-1.5 font-bold text-right">Qty</th>
                          <th className="px-2 py-1.5 font-bold text-right">Selesai</th>
                          <th className="px-2 py-1.5 font-bold text-right">Profit</th>
                        </tr>
                      </thead>
                      <tbody>
                        {fifoRecent.map((f, i) => (
                          <tr key={i} className="border-b border-slate-800/40 hover:bg-slate-800/20">
                            <td className="px-2 py-1.5">
                              <div className="flex items-center gap-1.5">
                                <div className="w-5 h-5 shrink-0 flex items-center justify-center">
                                  <ItemIcon itemCode={f.itemCode} size="sm" className="w-full h-full object-contain" />
                                </div>
                                <span className="font-semibold text-slate-200 truncate max-w-[110px]" title={getItemName(f.itemCode)}>{getItemName(f.itemCode)}</span>
                              </div>
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono text-amber-300 whitespace-nowrap">{formatUnitPrice(f.buyUnitPrice)}</td>
                            <td className="px-2 py-1.5 text-right font-mono text-sky-300 whitespace-nowrap">{formatUnitPrice(f.sellUnitPrice)}</td>
                            <td className="px-2 py-1.5 text-right font-mono text-slate-300 whitespace-nowrap">{f.buyQty.toLocaleString('id-ID')}</td>
                            <td className="px-2 py-1.5 text-right font-mono text-slate-400 whitespace-nowrap">{formatDate(new Date(f.sellTime).toISOString())}</td>
                            <td className={`px-2 py-1.5 text-right font-mono font-bold whitespace-nowrap ${f.profit >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {f.profit >= 0 ? '+' : ''}{formatFullMoney(f.profit)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="sm:hidden max-h-72 overflow-y-auto space-y-1.5">
                    {fifoRecent.map((f, i) => (
                      <div key={i} className="flex items-center gap-2.5 bg-[#12141C] border border-slate-800/60 rounded-xl px-2.5 py-2">
                        <div className="w-6 h-6 shrink-0 flex items-center justify-center">
                          <ItemIcon itemCode={f.itemCode} size="sm" className="w-full h-full object-contain" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-semibold text-slate-200" title={getItemName(f.itemCode)}>{getItemName(f.itemCode)}</div>
                          <div className="font-mono text-[10px] text-slate-500 truncate">
                            {f.buyQty.toLocaleString('id-ID')}u · <span className="text-amber-300">{formatUnitPrice(f.buyUnitPrice)}</span> → <span className="text-sky-300">{formatUnitPrice(f.sellUnitPrice)}</span>
                          </div>
                          <div className="font-mono text-[9px] text-slate-600">{formatDate(new Date(f.sellTime).toISOString())}</div>
                        </div>
                        <div className={`shrink-0 text-right font-mono text-xs font-bold ${f.profit >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {f.profit >= 0 ? '+' : ''}{formatFullMoney(f.profit)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {(openBuys.length > 0 || openSells.length > 0) && (
                <div>
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                    Antrian order
                  </div>
                  <div className="grid sm:grid-cols-2 gap-2.5 mb-2">
                    <div className="bg-[#12141C] border border-slate-800 rounded-xl p-2.5 flex items-center justify-between">
                      <span className="text-[11px] text-slate-400">Buy Orders Total :</span>
                      <span className="text-sm font-black font-mono text-sky-300">{formatFullMoney(openBuyLocked)}</span>
                    </div>
                    <div className="bg-[#12141C] border border-slate-800 rounded-xl p-2.5 flex items-center justify-between">
                      <span className="text-[11px] text-slate-400">Sell Orders Total : </span>
                      <span className="text-sm font-black font-mono text-slate-200">{formatFullMoney(openSellExpected)}</span>
                    </div>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-2.5">
                    {[
                      { title: 'Buy order', list: openBuys, accent: 'text-sky-400' },
                      { title: 'Sell order', list: openSells, accent: 'text-rose-400' },
                    ].map((tbl) => {
                      // Khusus blok ini: hanya tampilkan item yang punya gambar.
                      const rows = tbl.list.filter((o) => hasItemImage(o.itemCode)).slice(0, 20);
                      if (rows.length === 0) return null;
                      return (
                        <div key={tbl.title} className="overflow-x-auto max-h-64 overflow-y-auto rounded-xl border border-slate-800/60">
                          <table className="w-full text-left text-[11px] min-w-0">
                            <thead className="sticky top-0 bg-[#12141C]">
                              <tr className="text-[9px] uppercase tracking-wider text-slate-500 border-b border-slate-800/60">
                                <th className="px-2 py-1.5 font-bold" colSpan={3}>
                                  <span className={tbl.accent}>{tbl.title}</span>
                                  <span className="text-slate-600 font-mono"> · {rows.length}</span>
                                </th>
                              </tr>
                              <tr className="text-[9px] uppercase tracking-wider text-slate-600 border-b border-slate-800/60">
                                <th className="px-2 py-1 font-bold">Item</th>
                                <th className="px-2 py-1 font-bold text-right">Harga/u</th>
                                <th className="px-2 py-1 font-bold text-right">Qty</th>
                              </tr>
                            </thead>
                            <tbody>
                              {rows.map((o) => (
                                <tr key={o.id} className="border-b border-slate-800/40 hover:bg-slate-800/20">
                                  <td className="px-2 py-1.5">
                                    <div className="w-6 h-6 flex items-center justify-center" title={getItemName(o.itemCode)}>
                                      <ItemIcon itemCode={o.itemCode} size="sm" className="w-full h-full object-contain" />
                                    </div>
                                  </td>
                                  <td className="px-2 py-1.5 text-right font-mono text-slate-200 whitespace-nowrap">{formatUnitPrice(o.price)}</td>
                                  <td className="px-2 py-1.5 text-right font-mono text-slate-400 whitespace-nowrap">{o.quantity.toLocaleString('id-ID')}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {pnl.items.length > 0 && (
                <>
                  <div className="hidden sm:block overflow-x-auto max-h-30 overflow-y-auto rounded-xl border border-slate-800/60">
                    <table className="w-full text-left text-xs min-w-[520px]">
                      <thead className="sticky top-0 bg-[#12141C]">
                        <tr className="text-[9px] uppercase tracking-wider text-slate-500 border-b border-slate-800/60">
                          <th className="px-3 py-2 font-bold">Item</th>
                          <th className="px-3 py-2 font-bold text-right">Beli</th>
                          <th className="px-3 py-2 font-bold text-right">Jual</th>
                          <th className="px-3 py-2 font-bold text-right">Net</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pnl.items.map((it) => (
                          <tr key={it.itemCode} className="border-b border-slate-800/40 hover:bg-slate-800/20">
                            <td className="px-3 py-2">
                              <div className="flex items-center gap-2">
                                <div className="w-5 h-5 shrink-0 flex items-center justify-center">
                                  <ItemIcon itemCode={it.itemCode} size="sm" className="w-full h-full object-contain" />
                                </div>
                                <span className="font-semibold text-slate-200">{getItemName(it.itemCode)}</span>
                                <span className="text-[10px] text-slate-500 font-mono">{it.tx}×</span>
                              </div>
                            </td>
                            <td className="px-3 py-2 text-right font-mono text-rose-300">{formatFullMoney(it.buy)}</td>
                            <td className="px-3 py-2 text-right font-mono text-emerald-300">{formatFullMoney(it.sell)}</td>
                            <td className={`px-3 py-2 text-right font-mono font-bold ${it.net >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {it.net >= 0 ? '+' : ''}{formatFullMoney(it.net)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="sm:hidden max-h-72 overflow-y-auto space-y-1.5">
                    {pnl.items.map((it) => (
                      <div key={it.itemCode} className="flex items-center gap-2.5 bg-[#12141C] border border-slate-800/60 rounded-xl px-2.5 py-2">
                        <div className="w-6 h-6 shrink-0 flex items-center justify-center">
                          <ItemIcon itemCode={it.itemCode} size="sm" className="w-full h-full object-contain" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-semibold text-slate-200" title={getItemName(it.itemCode)}>{getItemName(it.itemCode)}</div>
                          <div className="font-mono text-[10px] text-slate-500">
                            {it.tx}× · beli <span className="text-rose-300">{formatFullMoney(it.buy)}</span> · jual <span className="text-emerald-300">{formatFullMoney(it.sell)}</span>
                          </div>
                        </div>
                        <div className={`shrink-0 text-right font-mono text-xs font-bold ${it.net >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {it.net >= 0 ? '+' : ''}{formatFullMoney(it.net)}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {(pnl.recent?.length || 0) > 0 && (
                <div>
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                    Riwayat transaksi
                  </div>
                  <div className="hidden sm:block overflow-x-auto max-h-30 overflow-y-auto rounded-xl border border-slate-800/60">
                    <table className="w-full text-left text-[11px] min-w-0">
                      <thead className="sticky top-0 bg-[#12141C]">
                        <tr className="text-[9px] uppercase tracking-wider text-slate-500 border-b border-slate-800/60">
                          <th className="px-2 py-1.5 font-bold">Waktu</th>
                          <th className="px-2 py-1.5 font-bold">Item</th>
                          <th className="px-2 py-1.5 font-bold">Tindakan</th>
                          <th className="px-2 py-1.5 font-bold">User</th>
                          <th className="px-2 py-1.5 font-bold text-right">Qty × Harga</th>
                          <th className="px-2 py-1.5 font-bold text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pnl.recent.map((t, i) => (
                          <tr key={`${t.at}-${i}`} className="border-b border-slate-800/40 hover:bg-slate-800/20">
                            <td className="px-2 py-1.5 text-slate-400 whitespace-nowrap">{formatDate(t.at)}</td>
                            <td className="px-2 py-1.5">
                              <div className="flex items-center gap-1.5">
                                <div className="w-5 h-5 shrink-0 flex items-center justify-center">
                                  <ItemIcon itemCode={t.itemCode} size="sm" className="w-full h-full object-contain" />
                                </div>
                                <span className="font-semibold text-slate-200 truncate max-w-[110px]" title={getItemName(t.itemCode)}>{getItemName(t.itemCode)}</span>
                              </div>
                            </td>
                            <td className="px-2 py-1.5">
                              {t.side === 'both' ? (
                                <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-slate-700 text-slate-200">B+J</span>
                              ) : t.side === 'sell' ? (
                                <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-rose-500/15 text-rose-400">JUAL</span>
                              ) : (
                                <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-emerald-500/15 text-emerald-400">BELI</span>
                              )}
                            </td>
                            <td className="px-2 py-1.5 text-slate-300 max-w-[110px] truncate" title={donorName(t.counterpartyId, t.counterpartyName)}>{donorName(t.counterpartyId, t.counterpartyName)}</td>
                            <td className="px-2 py-1.5 text-right font-mono text-slate-300 whitespace-nowrap">
                              {t.quantity.toLocaleString('id-ID')} × {formatUnitPrice(t.unitPrice)}
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono text-slate-200 whitespace-nowrap">{formatFullMoney(t.money)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="sm:hidden max-h-72 overflow-y-auto space-y-1.5">
                    {pnl.recent.map((t, i) => (
                      <div key={`${t.at}-${i}`} className="flex items-center gap-2.5 bg-[#12141C] border border-slate-800/60 rounded-xl px-2.5 py-2">
                        <div className="w-6 h-6 shrink-0 flex items-center justify-center">
                          <ItemIcon itemCode={t.itemCode} size="sm" className="w-full h-full object-contain" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="truncate text-xs font-semibold text-slate-200" title={getItemName(t.itemCode)}>{getItemName(t.itemCode)}</span>
                            {t.side === 'both' ? (
                              <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-slate-700 text-slate-200 shrink-0">B+J</span>
                            ) : t.side === 'sell' ? (
                              <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-rose-500/15 text-rose-400 shrink-0">JUAL</span>
                            ) : (
                              <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-emerald-500/15 text-emerald-400 shrink-0">BELI</span>
                            )}
                          </div>
                          <div className="truncate text-[10px] text-slate-500" title={donorName(t.counterpartyId, t.counterpartyName)}>{donorName(t.counterpartyId, t.counterpartyName)} · {formatDate(t.at)}</div>
                          <div className="font-mono text-[9px] text-slate-600">{t.quantity.toLocaleString('id-ID')} × {formatUnitPrice(t.unitPrice)}</div>
                        </div>
                        <span className="shrink-0 font-mono text-xs text-slate-200">{formatFullMoney(t.money)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* ══════════ SECTION: BIAYA NEGARA (oil + paper) ══════════ */}
        <div className={`bg-[#0C0D13] border border-slate-800 rounded-2xl overflow-hidden min-w-0 ${show('spending')}`}>
          <div className="px-3 py-2.5 border-b border-slate-800 flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
              <Coins className="w-3.5 h-3.5 text-orange-400" /> Biaya Negara
            </h3>
            <span className="text-[10px] text-slate-500">
              {costs ? `upkeep ${formatMoney(costs.upkeep.total)}/hari` : '…'}
            </span>
          </div>

          {costsLoading && (
            <div className="p-8 flex flex-col items-center justify-center gap-2">
              <RefreshCw className="w-5 h-5 animate-spin text-sky-500" />
              <span className="text-xs text-slate-400">Memuat biaya negara…</span>
            </div>
          )}
          {costsError && (
            <div className="m-3 bg-rose-950/20 border border-rose-500/30 rounded-xl p-4 flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div>
                <h4 className="text-sm font-bold text-rose-400">Gagal memuat biaya negara</h4>
                <p className="text-xs text-rose-300/70 mt-1">{costsError}</p>
              </div>
            </div>
          )}

          {!costsLoading && !costsError && costs && (
            <div className="p-3 space-y-3">
              {/* TOTAL PAPER HARI INI + kumulatif sejak 1 Okt */}
              {(() => {
                const todayKey = new Date().toISOString().slice(0, 10);
                const tg = spendDays.find((g) => g.day === todayKey);
                let todayLaw = 0;
                let todayOrder = 0;
                for (const r of tg?.rows || []) {
                  if (r.kind === 'law') {
                    if (typeof r.paper === 'number') todayLaw += r.paper;
                  } else {
                    todayOrder += r.paper;
                  }
                }
                const todaySpend = todayLaw + todayOrder;
                const todayTotal = costs.upkeep.total + todaySpend;
                const cumLaw = costs.spend.paper;
                const cumOrder = costs.spend.ordersPaper || 0;
                return (
                  <div className="bg-[#12141C] border border-amber-500/25 rounded-2xl p-3">
                    <div className="flex flex-col sm:flex-row items-center justify-between gap-3 text-center sm:text-left">

                      {/* Kolon Kiri: Info Utama */}
                      <div className="w-full sm:w-auto">
                        <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider flex items-center justify-center sm:justify-start">
                          Total paper hari ini
                        </div>
                        <div className="text-xl font-black font-mono text-amber-300 mt-0.5">
                          {formatMoney(todayTotal)}
                        </div>
                        <div className="text-[10px] text-slate-500 mt-0.5 truncate">
                          sejak 1 Okt: {formatMoney(cumLaw + cumOrder)}
                        </div>
                      </div>

                      {/* Kolom Kanan: Rincian Angka */}
                      <div className="w-full sm:w-auto text-center sm:text-right text-[11px] font-mono space-y-0.5 border-t sm:border-t-0 border-slate-800 pt-2 sm:pt-0">
                        <div className="text-slate-400">
                          upkeep <span className="text-slate-200 font-bold">{formatMoney(costs.upkeep.total)}/hari</span>
                        </div>
                        <div className="text-slate-400">
                          order hari ini <span className="text-slate-200 font-bold">{formatMoney(todaySpend)}</span>
                        </div>
                        <div className="text-slate-600 text-[10px]">
                          law {formatMoney(todayLaw)} + order {formatMoney(todayOrder)}
                        </div>
                      </div>

                    </div>
                  </div>

                );
              })()}
              {costsIngesting && (
                <div className="bg-[#12141C] border border-sky-500/20 rounded-xl p-3">
                  <div className="flex items-center gap-1.5 text-[11px] text-sky-300 font-semibold">
                    <RefreshCw className="w-3 h-3 animate-spin" /> Mengumpulkan event law…
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="bg-[#12141C] border border-slate-800 rounded-2xl p-3">
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Upkeep treaty</div>
                  <div className="text-lg font-black font-mono text-amber-300 flex items-center gap-1 mt-1">
                    {formatMoney(costs.upkeep.total)} <DonationIcon className="w-3.5 h-3.5" />
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">per hari</div>
                </div>
                <div className="bg-[#12141C] border border-slate-800 rounded-2xl p-3">
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Oil maintenance</div>
                  <div className="text-lg font-black font-mono text-slate-100 mt-1">
                    {formatMoney(costs.oil.perHour)}/jam
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">{formatMoney(costs.oil.perDay)}/hari</div>
                </div>
                <div className="bg-[#12141C] border border-slate-800 rounded-2xl p-3">
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Paper law (1 Okt)</div>
                  <div className="text-lg font-black font-mono text-slate-100 flex items-center gap-1 mt-1">
                    {formatMoney(costs.spend.paper)} <DonationIcon className="w-3.5 h-3.5" />
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">+ {formatMoney(costs.spend.coins)} coins</div>
                </div>
                <div className="bg-[#12141C] border border-slate-800 rounded-2xl p-3">
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Dev / Pop</div>
                  <div className="text-lg font-black font-mono text-slate-100 mt-1">
                    {formatMoney(costs.inputs.averageDevelopment)}
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">{costs.inputs.activePopulation} aktif</div>
                </div>
              </div>

              {costs.government && (
                <div className="bg-[#12141C] border border-amber-500/25 rounded-2xl p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Gaji pemerintahan</div>
                    <div className="flex items-baseline gap-1">
                      <span className="text-lg font-black font-mono text-amber-300">{formatMoney(costs.government.total)}</span>
                      <span className="text-[10px] text-slate-500">/hari</span>
                    </div>
                  </div>
                  <div className="text-[9px] text-slate-600 mt-0.5">
                    core dev {formatMoney(costs.government.coreDevelopment)}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 mt-2.5">
                    {costs.government.roles.map((r) => (
                      <div key={r.role} className="bg-[#0C0D13] border border-slate-800 rounded-xl p-2 min-w-0">
                        <div className="text-[9px] text-slate-500 uppercase font-bold truncate">{GOV_ROLE_LABEL[r.role] || r.role}</div>
                        <div className="text-[11px] font-semibold text-slate-200 truncate mt-0.5" title={r.username || '—'}>
                          {r.userId ? r.username || r.userId.slice(0, 8) : 'kosong'}
                        </div>
                        <div className={`text-[11px] font-mono mt-0.5 ${r.userId ? 'text-amber-300' : 'text-slate-600'}`}>
                          {r.userId ? formatMoney(r.wage) : '—'}
                        </div>
                        <div className="text-[9px] text-slate-600 font-mono">{r.percent}% dev</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-3 gap-2.5 text-center">
                <div className="bg-[#12141C] border border-slate-800 rounded-xl p-2">
                  <div className="text-[9px] text-slate-500 uppercase font-bold">Aliansi</div>
                  <div className="text-sm font-black font-mono text-slate-200">{formatMoney(costs.upkeep.alliance)}</div>
                </div>
                <div className="bg-[#12141C] border border-slate-800 rounded-xl p-2">
                  <div className="text-[9px] text-slate-500 uppercase font-bold">Enemy</div>
                  <div className="text-sm font-black font-mono text-slate-200">{formatMoney(costs.upkeep.enemy)}</div>
                  <div className="text-[9px] text-slate-600 font-mono">fidelity {costs.upkeep.fidelity}%{costs.upkeep.fidelityLive ? ' · live' : ''}</div>
                </div>
                <div className="bg-[#12141C] border border-slate-800 rounded-xl p-2">
                  <div className="text-[9px] text-slate-500 uppercase font-bold">Pact ({costs.inputs.pactCount})</div>
                  <div className="text-sm font-black font-mono text-slate-200">{formatMoney(costs.upkeep.pacts)}</div>
                </div>
              </div>

              {costs.oil.regions.length > 0 && (
                <div className="rounded-xl border border-slate-800/60 overflow-hidden">
                  <button
                    onClick={() => setOilOpen(!oilOpen)}
                    className="w-full flex items-center justify-between gap-2 px-3 py-2 bg-[#12141C] hover:bg-slate-800/30 transition cursor-pointer"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <ChevronRight className={`w-3.5 h-3.5 text-slate-500 transition-transform ${oilOpen ? 'rotate-90' : ''}`} />
                      <span className="text-xs font-bold text-slate-200">Maintenance Oil</span>
                      <span className="text-[10px] text-slate-500">{costs.oil.regions.length} region</span>
                    </span>
                    <span className="text-xs font-black font-mono text-orange-300 shrink-0">
                      {formatMoney(costs.oil.perHour)}/jam
                    </span>
                  </button>
                  {oilOpen && (
                    <div className="hidden sm:block overflow-x-auto max-h-72 overflow-y-auto">
                      <table className="w-full text-left text-xs min-w-[520px]">
                        <thead className="sticky top-0 bg-[#12141C]">
                          <tr className="text-[9px] uppercase tracking-wider text-slate-500 border-b border-slate-800/60">
                            <th className="px-3 py-2 font-bold">Region</th>
                            <th className="px-3 py-2 font-bold text-right">Dev</th>
                            <th className="px-3 py-2 font-bold text-right">Bunker</th>
                            <th className="px-3 py-2 font-bold text-right">Base</th>
                            <th className="px-3 py-2 font-bold text-right">PC</th>
                            <th className="px-3 py-2 font-bold text-right">Oil/jam</th>
                          </tr>
                        </thead>
                        <tbody>
                          {costs.oil.regions.map((r) => {
                            const cell = (u: { level: number; runLevel: number; status: string; running: boolean; oilPerHour: number } | null | undefined) => {
                              if (!u || (!u.level && !u.runLevel)) return <span className="text-slate-600">—</span>;
                              const on = !!u.running;
                              const lv = on ? u.runLevel : u.level;
                              return (
                                <span className="inline-flex items-center gap-1" title={on ? 'Upkeep jalan' : `Terbangun Lv${u.level}, upkeep mati (${u.status})`}>
                                  <span className={`w-1.5 h-1.5 rounded-full ${on ? 'bg-emerald-400' : 'bg-slate-600'}`} />
                                  Lv{lv} · {formatFullMoney(u.oilPerHour)}
                                </span>
                              );
                            };
                            return (
                              <tr key={r.regionId} className="border-b border-slate-800/40 hover:bg-slate-800/20">
                                <td className="px-3 py-2 font-semibold text-slate-200">{r.name}</td>
                                <td className="px-3 py-2 text-right font-mono text-slate-400">{formatFullMoney(r.development)}</td>
                                <td className="px-3 py-2 text-right font-mono text-slate-300">{cell(r.upgrades.bunker)}</td>
                                <td className="px-3 py-2 text-right font-mono text-slate-300">{cell(r.upgrades.base)}</td>
                                <td className="px-3 py-2 text-right font-mono text-slate-300">{cell(r.upgrades.pacificationCenter)}</td>
                                <td className="px-3 py-2 text-right font-mono font-bold text-orange-300">{formatFullMoney(r.oilPerHour)}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {oilOpen && (
                    <div className="sm:hidden max-h-72 overflow-y-auto space-y-1.5 p-2">
                      {costs.oil.regions.map((r) => {
                        const cell = (u: { level: number; runLevel: number; status: string; running: boolean; oilPerHour: number } | null | undefined) => {
                          if (!u || (!u.level && !u.runLevel)) return <span className="text-slate-600">—</span>;
                          const on = !!u.running;
                          const lv = on ? u.runLevel : u.level;
                          return (
                            <span className="inline-flex items-center gap-1" title={on ? 'Upkeep jalan' : `Terbangun Lv${u.level}, upkeep mati (${u.status})`}>
                              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${on ? 'bg-emerald-400' : 'bg-slate-600'}`} />
                              Lv{lv} · {formatFullMoney(u.oilPerHour)}
                            </span>
                          );
                        };
                        return (
                          <div key={r.regionId} className="bg-[#12141C] border border-slate-800/60 rounded-xl px-2.5 py-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="min-w-0 truncate text-xs font-semibold text-slate-200">{r.name}</span>
                              <span className="shrink-0 font-mono text-xs font-bold text-orange-300">{formatFullMoney(r.oilPerHour)}/jam</span>
                            </div>
                            <div className="mt-0.5 font-mono text-[10px] text-slate-500">Dev <span className="text-slate-400">{formatFullMoney(r.development)}</span></div>
                            <div className="mt-1 grid grid-cols-3 gap-1 text-[10px] font-mono text-slate-300">
                              <div><div className="text-[9px] uppercase text-slate-600">Bunker</div>{cell(r.upgrades.bunker)}</div>
                              <div><div className="text-[9px] uppercase text-slate-600">Base</div>{cell(r.upgrades.base)}</div>
                              <div><div className="text-[9px] uppercase text-slate-600">PC</div>{cell(r.upgrades.pacificationCenter)}</div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <div className="grid sm:grid-cols-2 gap-2.5">
                <div className="bg-[#12141C] border border-slate-800 rounded-2xl p-3">
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider mb-2">Harga order (paper)</div>
                  <div className="grid grid-cols-[1fr_auto_auto_auto] gap-x-3 gap-y-1 items-center text-[11px]">
                    <span />
                    <span className="text-[9px] text-slate-500 uppercase font-bold text-right">Normal</span>
                    <span className="text-[9px] text-slate-500 uppercase font-bold text-right">Vs enemy</span>
                    <span className="text-[9px] text-slate-500 uppercase font-bold text-right">Pact</span>
                    {[
                      { label: 'Low', value: costs.calculator.orders.low },
                      { label: 'Medium', value: costs.calculator.orders.medium },
                      { label: 'High', value: costs.calculator.orders.high },
                    ].map((o) => (
                      <React.Fragment key={o.label}>
                        <span className="text-slate-400">{o.label}</span>
                        <span className="font-mono text-amber-300 text-right">{formatFullMoney(o.value)}</span>
                        <span className="font-mono text-emerald-300 text-right">{formatFullMoney(o.value * costs.calculator.orders.vsEnemyFactor)}</span>
                        <span className="font-mono text-sky-300 text-right">{formatFullMoney(o.value * costs.calculator.orders.vsEnemyFactor)}</span>
                      </React.Fragment>
                    ))}
                  </div>
                </div>
                <div className="bg-[#12141C] border border-slate-800 rounded-2xl p-3">
                  <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider mb-2">Harga law (paper)</div>
                  <div className="space-y-1">
                    {costs.calculator.laws.map((l) => (
                      <div key={l.key} className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-400 truncate">{l.label}</span>
                        <span className="font-mono text-amber-300 shrink-0 ml-2">
                          {l.note ? <span className="text-sky-300 text-[10px]">{l.note}</span>
                            : l.unit === 'coins' ? `${l.cost} coins`
                              : l.cost === null || l.cost === undefined ? '?' : formatFullMoney(l.cost)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid lg:grid-cols-2 gap-3 items-start">
                <div>
                  {spendDays.length > 0 && (
                    <ErrorBoundary label="Paper keluar">
                      <div>
                        <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                          Paper keluar sejak 1 Okt
                        </div>
                        <div className="space-y-1.5">
                          {(() => {
                            // Kelompokkan harian per minggu (Senin 00:00 UTC).
                            const mondayOf = (day: string): string => {
                              const d = new Date(`${day}T00:00:00.000Z`);
                              const diff = (d.getUTCDay() + 6) % 7;
                              return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diff)).toISOString().slice(0, 10);
                            };
                            const weekLabel = (ws: string): string => {
                              const s = new Date(`${ws}T00:00:00.000Z`);
                              const e = new Date(s.getTime() + 6 * 86400000);
                              const f = (d: Date) => `${d.getUTCDate()} ${MONTH_ID[d.getUTCMonth()]}`;
                              return `${f(s)}–${f(e)}`;
                            };
                            const byWeek = new Map<string, typeof spendDays>();
                            for (const g of spendDays) {
                              const w = mondayOf(g.day);
                              const arr = byWeek.get(w);
                              if (arr) arr.push(g);
                              else byWeek.set(w, [g]);
                            }
                            const weeks = [...byWeek.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));
                            return weeks.map(([ws, days]) => {
                              const wOpen = openWeek === ws || (openWeek === null && ws === mondayOf(new Date().toISOString().slice(0, 10)));
                              const wTotal = days.reduce((s, g) => s + g.paper, 0);
                              const wCount = days.reduce((s, g) => s + g.rows.length, 0);
                              return (
                                <div key={ws} className="rounded-xl border border-slate-800/60 overflow-hidden">
                                  <button
                                    onClick={() => setOpenWeek(wOpen && openWeek === ws ? null : ws)}
                                    className="w-full flex items-center justify-between gap-2 px-3 py-2 bg-[#0E1017] hover:bg-slate-800/30 transition cursor-pointer"
                                  >
                                    <span className="flex items-center gap-2 min-w-0">
                                      <ChevronRight className={`w-3.5 h-3.5 text-slate-500 transition-transform ${wOpen ? 'rotate-90' : ''}`} />
                                      <span className="text-xs font-black text-slate-100">{weekLabel(ws)}</span>
                                      <span className="text-[10px] text-slate-500">{wCount} aktifitas</span>
                                    </span>
                                    <span className="text-xs font-black font-mono text-amber-300 shrink-0">
                                      {formatMoney(wTotal)}
                                    </span>
                                  </button>
                                  {wOpen && (
                                    <div className="space-y-1 p-1.5 border-t border-slate-800/40">
                                      {days.map((g) => {
                                        const open = openDay === g.day;
                                        return (
                                          <div key={g.day} className="rounded-xl border border-slate-800/60 overflow-hidden">
                                            <button
                                              onClick={() => setOpenDay(open ? null : g.day)}
                                              className="w-full flex items-center justify-between gap-2 px-3 py-2 bg-[#12141C] hover:bg-slate-800/30 transition cursor-pointer"
                                            >
                                              <span className="flex items-center gap-2 min-w-0">
                                                <ChevronRight className={`w-3.5 h-3.5 text-slate-500 transition-transform ${open ? 'rotate-90' : ''}`} />
                                                <span className="text-xs font-bold text-slate-200 truncate">{g.label}</span>
                                                <span className="text-[10px] text-slate-500">{g.rows.length} aktifitas</span>
                                              </span>
                                              <span className="text-xs font-black font-mono text-amber-300 shrink-0">
                                                {formatMoney(g.paper)}
                                                {g.coins ? <span className="text-slate-500 font-normal"> +{g.coins}c</span> : null}
                                              </span>
                                            </button>
                                            {open && (
                                              <div className="divide-y divide-slate-800/40">
                                                {g.rows.map((r, i) => (
                                                  <div key={i} className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-slate-800/20">
                                                    {r.kind === 'law' ? (
                                                      <div className="flex items-center gap-2 min-w-0">
                                                        <DonationIcon className="w-4 h-4 text-amber-400 shrink-0" />
                                                        <div className="min-w-0">
                                                          <div className="text-xs font-semibold text-slate-200 truncate">{r.title}</div>
                                                          <div className="text-[10px] text-slate-500 font-mono">
                                                            {formatDate(r.at)}{r.sub ? ` · ${r.sub}` : ''}
                                                          </div>
                                                        </div>
                                                      </div>
                                                    ) : (
                                                      <div className="flex items-center gap-2 min-w-0">
                                                        <span className={`text-[9px] font-black px-1.5 py-0.5 rounded ${r.side === 'ATK' ? 'bg-rose-500/15 text-rose-400' : 'bg-emerald-500/15 text-emerald-400'}`}>
                                                          {r.side}
                                                        </span>
                                                        <div className="min-w-0">
                                                          <div className="text-xs font-semibold text-slate-200 truncate">{r.vs}</div>
                                                          <div className="text-[10px] text-slate-500 font-mono truncate">
                                                            {r.region ? `${r.region} · ` : ''}{formatDate(r.at)}
                                                          </div>
                                                        </div>
                                                      </div>
                                                    )}
                                                    <div className="text-right shrink-0">
                                                      <div className="text-xs font-black font-mono text-amber-300">
                                                        {r.kind === 'law'
                                                          ? r.paper === null || r.paper === undefined
                                                            ? '?'
                                                            : `+${formatFullMoney(r.paper)}`
                                                          : `+${formatFullMoney(r.paper)}`}
                                                        {r.kind === 'law' && r.coins ? <span className="text-slate-500 font-normal"> (+{r.coins}c)</span> : null}
                                                      </div>
                                                      {r.kind === 'order' && (
                                                        <div className="text-[10px] text-slate-600 font-mono">{r.calc}</div>
                                                      )}
                                                    </div>
                                                  </div>
                                                ))}
                                              </div>
                                            )}
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}
                                </div>
                              );
                            });
                          })()}
                        </div>
                      </div>
                    </ErrorBoundary>
                  )}
                </div>
                <div>
                  <div className="rounded-xl border border-slate-800/60 overflow-hidden bg-[#12141C]">
                    <div className="px-3 py-2 border-b border-slate-800/60 flex items-center justify-between gap-2">
                      <span className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Pengeluaran Perang sejak 1 Okt</span>
                      <span className="text-[10px] text-slate-500 shrink-0">{costs?.war?.count || 0} aktifitas</span>
                    </div>
                    <div className="px-3 py-2.5">
                      <div className={`text-xl font-black font-mono ${(costs?.war?.total || 0) > 0 ? 'text-rose-400' : 'text-slate-600'}`}>
                        {formatMoney(costs?.war?.total || 0)}
                      </div>
                      <div className="text-[9px] mt-0.5 flex items-center gap-2 flex-wrap">
                        <span className="text-rose-500">bounty {formatMoney(costs?.war?.bounty || 0)}</span>
                        <span className="text-slate-600">+</span>
                        <span className="text-blue-400">contract {formatMoney(costs?.war?.contract || 0)}</span>
                      </div>
                    </div>
                    {(costs?.war?.weeks?.length || 0) > 0 && (
                      <div className="border-t border-slate-800/40 space-y-1 p-1.5">
                        {warCompactRows.map((w: any, wi: number) => {
                          const wOpen = warOpenWeek === null ? wi === 0 : warOpenWeek === w.label;
                          return (
                            <div key={w.label} className="rounded-xl border border-slate-800/60 overflow-hidden">
                              <button
                                onClick={() => setWarOpenWeek(wOpen ? '__none__' : w.label)}
                                className="w-full flex items-center justify-between gap-2 px-3 py-2 bg-[#12141C] hover:bg-slate-800/30 transition cursor-pointer"
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <ChevronRight className={`w-3.5 h-3.5 text-slate-500 transition-transform ${wOpen ? 'rotate-90' : ''}`} />
                                  <span className="text-xs font-black text-slate-100">{w.label}</span>
                                  <span className="text-[10px] text-slate-500">{w.count} aktifitas</span>
                                </span>
                                <span className="text-xs font-black font-mono text-rose-400 shrink-0">
                                  {formatMoney(w.total)}
                                </span>
                              </button>
                                  {wOpen && (
                                <div className="space-y-1 p-1.5 border-t border-slate-800/40">
                                  {w.days.map((d: any) => {
                                    const dOpen = warOpenDay === `${w.label}|${d.label}`;
                                    const grouped = d.grouped || [];
                                    return (
                                      <div key={d.label} className="rounded-xl border border-slate-800/60 overflow-hidden">
                                        <button
                                          onClick={() => setWarOpenDay(dOpen ? null : `${w.label}|${d.label}`)}
                                          className="w-full flex items-center justify-between gap-2 px-3 py-2 bg-[#12141C] hover:bg-slate-800/30 transition cursor-pointer"
                                        >
                                          <span className="flex items-center gap-2 min-w-0">
                                            <ChevronRight className={`w-3.5 h-3.5 text-slate-500 transition-transform ${dOpen ? 'rotate-90' : ''}`} />
                                            <span className="text-xs font-bold text-slate-200 truncate">{d.label}</span>
                                            <span className="text-[10px] text-slate-500">{grouped.length} lokasi · {d.count} aktifitas</span>
                                          </span>
                                          <span className="text-xs font-black font-mono text-rose-400 shrink-0">
                                            {formatMoney(d.total)}
                                          </span>
                                        </button>
                                        {dOpen && (
                                          <div className="divide-y divide-slate-800/40">
                                            {grouped.map((g: any, gi: number) => (
                                              <div key={gi} className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-slate-800/20">
                                                <div className="min-w-0">
                                                  <div className="text-xs font-semibold text-slate-200 truncate">{g.region}</div>
                                                  <div className="text-[10px] text-slate-500 font-mono flex items-center gap-1.5 flex-wrap">
                                                    <span className="text-rose-400">bounty {formatMoney(g.bounty)}</span>
                                                    <span className="text-slate-600">·</span>
                                                    <span className="text-blue-400">contract {formatMoney(g.contract)}</span>
                                                    <span className="text-slate-600">· {g.count}x</span>
                                                  </div>
                                                </div>
                                                <div className={`font-mono text-[11px] font-bold shrink-0 ${g.total > 0 ? 'text-rose-400' : 'text-slate-600'}`}>
                                                  {formatMoney(g.total)}
                                                </div>
                                              </div>
                                            ))}
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* ══════════ SECTION: KAS NEGARA (income & spending mingguan) ══════════ */}
        {sub === 'rincian' && (
        <div className="bg-[#0C0D13] border border-slate-800 rounded-2xl overflow-hidden min-w-0 lg:col-span-2">
          <div className="px-3 py-2.5 border-b border-slate-800 flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
              <Wallet className="w-3.5 h-3.5 text-emerald-400" /> Kas Negara — Income & Spendings
            </h3>
            <span className="text-[10px] text-slate-500">
              {kasWeek
                ? `minggu ${kasWeek.yearWeek} · ${formatFullMoney(kasDaily.incomeTotal - kasDaily.spendTotal)} net · saldo ${formatFullMoney(Number(kasWeek.balance) || 0)}`
                : kasLoading
                  ? '…'
                  : ''}
            </span>
          </div>

          {kasLoading && (
            <div className="p-8 flex flex-col items-center justify-center gap-2">
              <RefreshCw className="w-5 h-5 animate-spin text-sky-500" />
              <span className="text-xs text-slate-400">Memuat kas negara…</span>
            </div>
          )}
          {kasError && (
            <div className="m-3 bg-rose-950/20 border border-rose-500/30 rounded-xl p-4 flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div>
                <h4 className="text-sm font-bold text-rose-400">Gagal memuat kas negara</h4>
                <p className="text-xs text-rose-300/70 mt-1">{kasError}</p>
              </div>
            </div>
          )}
          {!kasLoading && !kasError && !kasWeek && !kasDaily.hasAny && (
            <div className="p-8 text-center text-xs text-slate-500">
              Belum ada data untuk minggu ini — riwayat kas tersedia sejak 2025-01, atau minggu ini belum tercatat.
            </div>
          )}

          {!kasLoading && !kasError && !kasWeek && kasDaily.hasAny && (
            <div className="p-3 space-y-3">
              <div className="bg-[#12141C] border border-slate-800 rounded-2xl overflow-hidden">
                <div className="px-3 py-2 border-b border-slate-800 text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                  Income
                </div>
                {kasDaily.income.map((r, i) => (
                  <div
                    key={`${r.label}-${i}`}
                    className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-slate-800/40 last:border-0"
                  >
                    <span className="text-xs text-slate-300">{r.label}</span>
                    <span className="text-xs font-mono text-emerald-400">
                      {r.ready ? formatFullMoney(r.value) : '—'}
                    </span>
                  </div>
                ))}
                <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-t border-slate-700 bg-emerald-500/5">
                  <span className="text-xs font-bold text-slate-200">Total</span>
                  <span className="text-xs font-bold font-mono text-emerald-400">
                    {formatFullMoney(kasDaily.incomeTotal)}
                  </span>
                </div>
              </div>

              <div className="bg-[#12141C] border border-slate-800 rounded-2xl overflow-hidden">
                <div className="px-3 py-2 border-b border-slate-800 text-[10px] font-bold uppercase tracking-wider text-rose-400">
                  Spendings
                </div>
                {kasDaily.spending.map((r, i) => (
                  <div
                    key={`${r.label}-${i}`}
                    className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-slate-800/40 last:border-0"
                  >
                    <span className="text-xs text-slate-300">{r.label}</span>
                    <span className="text-xs font-mono text-rose-400">
                      {r.ready ? `-${formatFullMoney(r.value)}` : '—'}
                    </span>
                  </div>
                ))}
                <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-t border-slate-700 bg-rose-500/5">
                  <span className="text-xs font-bold text-slate-200">Total</span>
                  <span className="text-xs font-bold font-mono text-rose-400">
                    -{formatFullMoney(kasDaily.spendTotal)}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 px-3 py-2 bg-[#12141C] border border-slate-800 rounded-2xl">
                <span className="text-xs font-bold text-slate-300">Weekly balance</span>
                <span
                  className={`text-sm font-bold font-mono ${kasDaily.balance >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}
                >
                  {formatFullMoney(kasDaily.balance)}
                </span>
              </div>

              <div className="text-[10px] text-slate-600">
                Angka total per minggu · pajak wage {wageTaxData?.coverage?.daysCollected ?? 0} hari data ·{' '}
                {wageTaxData?.coverage?.factoriesCount ?? 0} pabrik terpetakan
              </div>
            </div>
          )}

          {!kasLoading && !kasError && kasWeek && (
            <div className="p-3 space-y-3">
              {/* KPI */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="bg-[#12141C] border border-slate-800 rounded-2xl p-3">
                  <div className="text-[10px] text-slate-500 uppercase tracking-wider">Total Income</div>
                  <div className="text-sm font-bold text-emerald-400 font-mono mt-0.5">{formatFullMoney(kasIncomeTotal)}</div>
                </div>
                <div className="bg-[#12141C] border border-slate-800 rounded-2xl p-3">
                  <div className="text-[10px] text-slate-500 uppercase tracking-wider">Total Spendings</div>
                  <div className="text-sm font-bold text-rose-400 font-mono mt-0.5">-{formatFullMoney(kasSpendTotal)}</div>
                </div>
                <div className="bg-[#12141C] border border-slate-800 rounded-2xl p-3">
                  <div className="text-[10px] text-slate-500 uppercase tracking-wider">Saldo Minggu Ini</div>
                  <div className={`text-sm font-bold font-mono mt-0.5 ${(Number(kasWeek.balance) || 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {formatFullMoney(Number(kasWeek.balance) || 0)}
                  </div>
                </div>
                <div className="bg-[#12141C] border border-slate-800 rounded-2xl p-3">
                  <div className="text-[10px] text-slate-500 uppercase tracking-wider">Total</div>
                  <div className="text-sm font-bold text-slate-200 font-mono mt-0.5">{formatFullMoney(Number(kasWeek.total) || 0)}</div>
                  {kasPrevWeek && (
                    <div className="text-[10px] text-slate-600 mt-0.5">
                      Δ saldo: {formatFullMoney((Number(kasWeek.balance) || 0) - (Number(kasPrevWeek.balance) || 0))}
                    </div>
                  )}
                </div>
              </div>

              {/* Rincian formula Regions Development */}
              {kasBreakdown && (
                <div className="bg-[#12141C] border border-slate-800 rounded-xl px-3 py-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-500">
                  <span className="font-bold text-slate-400 uppercase tracking-wider">Rincian Regions Development</span>
                  <span>
                    Σ dev <b className="text-slate-300 font-mono">{formatFullMoney(kasBreakdown.sumDev)}</b>
                  </span>
                  <span>· {kasBreakdown.partyLabel}</span>
                  <span>· Rare Earths +{kasBreakdown.resourcePercent}%</span>
                  <span>
                    · estimasi{' '}
                    <b className="text-slate-300 font-mono">{formatFullMoney(kasBreakdown.estimatePerDay)}</b>/hari
                  </span>
                  <span>
                    · aktual{' '}
                    <b className="text-sky-300 font-mono">{formatFullMoney(kasDevPerDay)}</b>/hari ({kasCredits} kredit 00:00 UTC)
                  </span>
                </div>
              )}

              {/* Tabel income + spending (desktop 2 kolom, mobile menumpuk) */}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="bg-[#12141C] border border-slate-800 rounded-2xl overflow-hidden">
                  <div className="px-3 py-2 border-b border-slate-800 text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                    Income · {formatFullMoney(kasIncomeTotal)}
                  </div>
                  {kasIncomeRows.length === 0 && (
                    <div className="px-3 py-4 text-xs text-slate-600">Belum ada pemasukan minggu ini.</div>
                  )}
                  {kasIncomeRows.map(([k, v]) => (
                    <div key={k} className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-slate-800/40 last:border-0">
                      <span className="text-xs text-slate-300 truncate">
                        {kasLabel(KAS_INCOME_LABEL, k)}
                      </span>
                      <span className="text-xs font-mono font-bold text-emerald-400 shrink-0">
                        {formatFullMoney(Number(v) || 0)}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="bg-[#12141C] border border-slate-800 rounded-2xl overflow-hidden">
                  <div className="px-3 py-2 border-b border-slate-800 text-[10px] font-bold uppercase tracking-wider text-rose-400">
                    Spendings · -{formatFullMoney(kasSpendTotal)}
                  </div>
                  {kasSpendRows.length === 0 && (
                    <div className="px-3 py-4 text-xs text-slate-600">Belum ada pengeluaran minggu ini.</div>
                  )}
                  {kasSpendRows.map(([k, v]) => (
                    <div key={k} className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-slate-800/40 last:border-0">
                      <span className="text-xs text-slate-300 truncate">{kasLabel(KAS_SPEND_LABEL, k)}</span>
                      <span className="text-xs font-mono font-bold text-rose-400 shrink-0">
                        -{formatFullMoney(Math.abs(Number(v) || 0))}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="text-[10px] text-slate-600">
                Sumber: inventoryAccount.getInventoryAccounts (riwayat sejak 2025-01) · minggu game = Senin 00:00 UTC (Senin
                07:00 WIB) · update terakhir {kasWeek.updatedAt ? formatDate(kasWeek.updatedAt) : '-'}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  </div>
);
}

