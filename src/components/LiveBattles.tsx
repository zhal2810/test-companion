import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { fetchWarera, fetchWareraBatch, fetchGevechtenBattles } from '../api/apiClient';
import {
  cleanupContractBaseline,
  fetchContractBaseline,
  upsertContractBaseline,
} from '../api/contractBaseline';
import { isLiveBattle, isTournamentBattle } from '../utils/battleStatus';
import {
  buildContractSummary,
  toContractAuctionRow,
  type BattleSide,
  type ContractAuctionRow,
  type ContractDamageSummary,
  type MuRankMap,
  type PrivateMercenaryDamage,
} from '../utils/contractDamage';
import ContractDamagePanel from './battles/ContractDamagePanel';
import { Swords, RefreshCw, AlertCircle, Shield, Crosshair, Clock, X, ChevronRight, Target, Pin } from 'lucide-react';

const INDONESIA_COUNTRY_ID = '6813b6d546e731854c7ac829';
const POLL_BATTLES_MS = 30_000;
const POLL_DETAIL_MS = 5_000;
const POLL_PACTS_MS = 30_000;
const MAX_HITS_PER_SIDE = 12;

interface CountryMeta {
  name: string;
  code: string;
}

type SharedMeta = { countries: any[]; regions: any[] };

const toArray = (v: any): any[] =>
  Array.isArray(v) ? v : Array.isArray(v?.items) ? v.items : Array.isArray(v?.data) ? v.data : [];

let sharedMetaPromise: Promise<SharedMeta> | null = null;
const muNameCache = new Map<string, string>();

// country + region diambil dalam satu HTTP request, lalu dipakai ulang.
function loadSharedMeta(): Promise<SharedMeta> {
  if (!sharedMetaPromise) {
    sharedMetaPromise = (async () => {
      const res = await fetchWareraBatch([
        { procedure: 'country.getAllCountries', input: {} },
        { procedure: 'region.getAll', input: {} },
      ]);
      return {
        countries: toArray(res.results[0]),
        regions: toArray(res.results[1]),
      };
    })();
  }
  return sharedMetaPromise;
}

async function getCountryMeta(): Promise<Record<string, CountryMeta>> {
  const { countries } = await loadSharedMeta();
  const map: Record<string, CountryMeta> = {};
  for (const c of countries) {
    if (c?._id) map[c._id] = { name: c.name || '', code: c.code || '' };
  }
  return map;
}

async function getCountryMap(): Promise<Record<string, string>> {
  const meta = await getCountryMeta();
  const map: Record<string, string> = {};
  for (const [id, m] of Object.entries(meta)) {
    if (m.name) map[id] = m.name;
  }
  return map;
}

async function getRegionMap(): Promise<Record<string, string>> {
  const { regions } = await loadSharedMeta();
  const map: Record<string, string> = {};
  for (const r of regions) {
    if (r?._id && r?.code) map[r._id] = r.code;
  }
  return map;
}

function prettifyRegion(code: string): string {
  if (!code) return '—';
  const parts = code.split('-');
  const rest = /^[a-z]{2}$/.test(parts[0] || '') ? parts.slice(1) : parts;
  return rest
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ');
}

function shortId(id?: string): string {
  if (!id) return '—';
  return id.length > 8 ? id.slice(0, 8) : id;
}

function flagEmoji(code?: string): string {
  if (!code || code.length !== 2) return '';
  const c = code.toUpperCase();
  return (
    String.fromCodePoint(0x1f1e6 + c.charCodeAt(0) - 65) +
    String.fromCodePoint(0x1f1e6 + c.charCodeAt(1) - 65)
  );
}

function formatNum(n: number | undefined | null): string {
  return (Number(n) || 0).toLocaleString('id-ID');
}

function timeAgo(iso: string | undefined): string {
  if (!iso) return '—';
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '—';
  const diff = Date.now() - t;
  const s = Math.max(0, Math.floor(diff / 1000));
  if (s < 60) return `${s}d`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}j`;
  return `${Math.floor(h / 24)}h`;
}

function formatCountdown(targetIso: string | undefined, now: number): string {
  if (!targetIso) return '—';
  const t = new Date(targetIso).getTime();
  if (!Number.isFinite(t)) return '—';
  const diff = t - now;
  if (diff <= 0) return 'Tick!';
  const s = Math.floor(diff / 1000);
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

interface BattleListItem {
  id: string;
  type: string;
  isActive: boolean;
  region: string;
  attackerName: string;
  defenderName: string;
  attackerCountryId: string;
  defenderCountryId: string;
  attackerFlag: string;
  defenderFlag: string;
  attackerDamage: number;
  defenderDamage: number;
  attackerHits: number;
  defenderHits: number;
  attackerWon: number;
  defenderWon: number;
  rounds: number;
  roundsToWin: number;
  hitCount: number;
  updatedAt: string;
  involvesIndonesia: boolean;
  hasIndonesiaOrder: boolean;
  countryOrders: string[];
  muOrders: string[];
}

interface RoundHistory {
  wonBy: string;
  attackerPoints: number;
  defenderPoints: number;
  attackerDamages: number;
  defenderDamages: number;
}

interface LastHit {
  side: 'attacker' | 'defender';
  userId: string;
  mu: string;
  damages: number;
  isCriticalHit: boolean;
  isMissed: boolean;
  hitAt: string;
  weaponCode?: string;
}

interface BattleDetail {
  battleId: string;
  region: string;
  attackerName: string;
  defenderName: string;
  attackerCountryId: string;
  defenderCountryId: string;
  attacker: { damages: number; points: number; hitCount: number; wonRoundsCount: number };
  defender: { damages: number; points: number; hitCount: number; wonRoundsCount: number };
  roundNumber: number;
  roundId: string;
  roundStartAt: string;
  isActive: boolean;
  nextTickAt: string | null;
  ticksCount: number;
  actualTickPoints: number;
  roundsToWin: number;
  roundsHistory: RoundHistory[];
  lastHits: LastHit[];
}

interface PactEvent {
  eventId: string;
  type: string;
  countries: string[];
  countryNames: string[];
  createdAt: string;
}

interface MyBattleOrder {
  id: string;
  side: 'attacker' | 'defender';
  countryId: string;
  supportedCountryId: string;
  muId: string;
  priority: string;
  rank: number;
  isActive: boolean;
  text: string;
  createdAt: string;
}

interface MyBattleRanking {
  side: 'attacker' | 'defender';
  rank: number;
  damage: number;
  total: number;
}

interface BonusRow {
  group: string;
  home: string;
  enemy: string;
  pact: string;
  alliance: string;
  order: string;
  mu_order: string;
  mu_hq: string;
  upgrade: string;
  upgrade_label: string;
  max_est: number;
}

interface GevechtenSide {
  country_id: string;
  country_name: string;
  flag_code: string;
  won_rounds: number;
  order_details: { country_id: string; priority: string }[];
  alliance_id: string | null;
  ally_ids: string[];
}

interface GevechtenBattle {
  id: string;
  type: string;
  is_resistance: boolean;
  attacker: GevechtenSide;
  defender: GevechtenSide;
  current_round: { number: number; att_pts: number; def_pts: number } | null;
  rounds_to_win: number;
  region_id: string;
  region_name: string;
  bunker_pct: number;
  mil_base_pct: number;
  def_linked_to_cap: boolean;
  upgrades_fetched: boolean;
  att_order_cost: number;
  def_order_cost: number;
  att_bonus_rows: BonusRow[];
  def_bonus_rows: BonusRow[];
}

function sideName(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

// Order dianggap "milik kita" kalau country atau MU-nya sama dengan
// negara / MU akun yang login (bukan berdasarkan field user).
// sideCountry = negara sisi pertempuran yang didukung order, BUKAN pemilik order.
function orderMatchesProfile(
  o: any,
  profile: { countryId: string; muId: string } | null,
): boolean {
  if (!profile) return false;
  return (
    (!!profile.countryId && o?.country === profile.countryId) ||
    (!!profile.muId && o?.mu === profile.muId)
  );
}

export default function LiveBattles({ userId = '' }: { userId?: string }) {
  const [battles, setBattles] = useState<BattleListItem[]>([]);
  const [gMap, setGMap] = useState<Record<string, GevechtenBattle>>({});
  const [countryNames, setCountryNames] = useState<Record<string, string>>({});
  const [countryFlags, setCountryFlags] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState<'war' | 'tournament'>('war');
  const [filter, setFilter] = useState<'all' | 'indonesia' | 'saya'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<BattleDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [pacts, setPacts] = useState<PactEvent[]>([]);
  const [pactsLoading, setPactsLoading] = useState(true);
  const [muNames, setMuNames] = useState<Record<string, string>>({});
  const [myProfile, setMyProfile] = useState<{ countryId: string; muId: string } | null>(null);
  const [myOrders, setMyOrders] = useState<MyBattleOrder[]>([]);
  const [myOrdersLoading, setMyOrdersLoading] = useState(false);
  const [myRanking, setMyRanking] = useState<MyBattleRanking[]>([]);
  const [myRankingLoading, setMyRankingLoading] = useState(false);
  const [myOrderBattleIds, setMyOrderBattleIds] = useState<Set<string>>(new Set());
  const lastOrderScanRef = useRef<{ key: string; at: number }>({ key: '', at: 0 });
  const [contractSummary, setContractSummary] = useState<ContractDamageSummary | null>(null);
  const [contractLoading, setContractLoading] = useState(false);
  const [baselineSince, setBaselineSince] = useState<string | null>(null);
  const baselineSinceRef = useRef<string | null>(null);
  const muDamageSnapshotRef = useRef<Record<string, number>>({});
  const muContractEndValueRef = useRef<Record<string, number>>({});
  const contractBaselineRef = useRef<Record<string, number>>({});
  const baselineSourceRef = useRef<Record<string, 'poll' | 'chain'>>({});
  const baselineLoadedKeyRef = useRef<string>('');
  const baselineUpsertedRef = useRef<Record<string, string>>({});
  const chainUpsertedRef = useRef<Record<string, string>>({});
  const baselineCleanupRef = useRef<Set<string>>(new Set());
  const seenActiveContractsRef = useRef<Set<string>>(new Set());
  const detailRef = useRef<BattleDetail | null>(null);
  const [now, setNow] = useState(Date.now());

  // Timer detik — untuk countdown next tick
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Negara & MU milik user login — dipakai filter "Saya".
  useEffect(() => {
    if (!userId) {
      setMyProfile(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const res = await fetchWarera('user.getUserById', { userId });
      if (cancelled || !res.success) return;
      setMyProfile({
        countryId: res.data?.country || '',
        muId: res.data?.mu || '',
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  // Cari battle yang punya order dari negara / MU user login (untuk di-pin).
  // API tidak punya procedure berdasarkan user → scan per battle, konkurensi dibatasi.
  const scanMyOrderBattles = useCallback(async (ids: string[]) => {
    if (!myProfile) {
      setMyOrderBattleIds(new Set());
      return;
    }
    const pinned = new Set<string>();
    const queue = [...ids];
    const worker = async () => {
      while (queue.length) {
        const id = queue.shift();
        if (!id) continue;
        try {
          const res = await fetchWareraBatch([
            { procedure: 'battleOrder.getByBattle', input: { battleId: id, side: 'attacker' } },
            { procedure: 'battleOrder.getByBattle', input: { battleId: id, side: 'defender' } },
          ]);
          const rows = [
            ...(Array.isArray(res.results[0]) ? res.results[0] : []),
            ...(Array.isArray(res.results[1]) ? res.results[1] : []),
          ];
          if (rows.some((o: any) => orderMatchesProfile(o, myProfile))) pinned.add(id);
        } catch {
          // battle diabaikan kalau order API gagal
        }
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    setMyOrderBattleIds(pinned);
  }, [myProfile]);

  const loadBattles = useCallback(async () => {
    try {
      const [battlesRes, meta, gevechtenRes] = await Promise.all([
        fetchWarera('battle.getBattles', { isActive: true, limit: 100 }),
        loadSharedMeta(),
        fetchGevechtenBattles(),
      ]);

      const countryMeta: Record<string, CountryMeta> = {};
      for (const c of meta.countries) {
        if (c?._id) countryMeta[c._id] = { name: c.name || '', code: c.code || '' };
      }
      const regionMap: Record<string, string> = {};
      for (const r of meta.regions) {
        if (r?._id && r?.code) regionMap[r._id] = r.code;
      }

      const gbattles = Array.isArray(gevechtenRes.data?.battles) ? gevechtenRes.data.battles : [];
      const gNext: Record<string, GevechtenBattle> = {};
      for (const gb of gbattles) {
        if (gb?.id) gNext[gb.id] = gb;
      }
      setGMap(gNext);
      const names: Record<string, string> = gevechtenRes.data?.country_names || {};
      const flags: Record<string, string> = gevechtenRes.data?.country_flags || {};
      const apiNames: Record<string, string> = {};
      const apiFlags: Record<string, string> = {};
      for (const [id, m] of Object.entries(countryMeta)) {
        if (m.name) apiNames[id] = m.name;
        if (m.code) apiFlags[id] = m.code;
      }
      const allNames = { ...apiNames, ...names };
      const allFlags = { ...apiFlags, ...flags };
      setCountryNames(allNames);
      setCountryFlags(allFlags);

      const items = Array.isArray(battlesRes.data?.items) ? battlesRes.data.items : [];
      const list: BattleListItem[] = items
        .filter((b: any) => b?.attacker && b?.defender && isLiveBattle(b, gNext[b?._id || '']))
        .map((b: any) => {
          const attackerCountryId = b.attacker?.country || '';
          const defenderCountryId = b.defender?.country || '';
          const gb = gNext[b._id || ''];
          const attOrders = gb?.attacker?.order_details || [];
          const defOrders = gb?.defender?.order_details || [];
          const hasIndonesiaOrder =
            attOrders.some((o: any) => o.country_id === INDONESIA_COUNTRY_ID) ||
            defOrders.some((o: any) => o.country_id === INDONESIA_COUNTRY_ID);
          const countryOrders = [
            ...(Array.isArray(b.attacker?.countryOrders) ? b.attacker.countryOrders : []),
            ...(Array.isArray(b.defender?.countryOrders) ? b.defender.countryOrders : []),
            ...attOrders.map((o: any) => o.country_id),
            ...defOrders.map((o: any) => o.country_id),
          ].filter(Boolean).map(String);
          const muOrders = [
            ...(Array.isArray(b.attacker?.muOrders) ? b.attacker.muOrders : []),
            ...(Array.isArray(b.defender?.muOrders) ? b.defender.muOrders : []),
          ].filter(Boolean).map(String);
          return {
            id: b._id || '',
            type: b.type || 'war',
            isActive: b.isActive !== false,
            region: prettifyRegion(regionMap[b.attacker?.region || b.defender?.region || ''] || ''),
            attackerName: allNames[attackerCountryId] || shortId(attackerCountryId),
            defenderName: allNames[defenderCountryId] || shortId(defenderCountryId),
            attackerCountryId,
            defenderCountryId,
            attackerFlag: gb?.attacker?.flag_code || allFlags[attackerCountryId] || '',
            defenderFlag: gb?.defender?.flag_code || allFlags[defenderCountryId] || '',
            attackerDamage: Number(b.attacker?.damages) || 0,
            defenderDamage: Number(b.defender?.damages) || 0,
            attackerHits: Number(b.attacker?.hitCount) || 0,
            defenderHits: Number(b.defender?.hitCount) || 0,
            attackerWon: Number(b.attacker?.wonRoundsCount) || 0,
            defenderWon: Number(b.defender?.wonRoundsCount) || 0,
            rounds: Array.isArray(b.rounds) ? b.rounds.length : 0,
            roundsToWin: Number(b.roundsToWin) || 2,
            hitCount: Number(b.stats?.hitCount) || 0,
            updatedAt: b.updatedAt || b.createdAt || '',
            involvesIndonesia:
              attackerCountryId === INDONESIA_COUNTRY_ID || defenderCountryId === INDONESIA_COUNTRY_ID,
            hasIndonesiaOrder,
            countryOrders,
            muOrders,
          };
        })
        .sort((a: BattleListItem, b: BattleListItem) => {
          const ta = new Date(a.updatedAt).getTime() || 0;
          const tb = new Date(b.updatedAt).getTime() || 0;
          return tb - ta;
        });

      setBattles(list);
      setError(null);

      // Scan order negara/MU saya maksimal tiap 2 menit (30 battle x 2 sisi = 60 request).
      const key = myProfile ? `${myProfile.countryId}|${myProfile.muId}` : '';
      const last = lastOrderScanRef.current;
      if (key && (last.key !== key || Date.now() - last.at > 120_000)) {
        lastOrderScanRef.current = { key, at: Date.now() };
        scanMyOrderBattles(list.map((b) => b.id));
      } else if (!key && last.key) {
        lastOrderScanRef.current = { key: '', at: 0 };
        setMyOrderBattleIds(new Set());
      }
    } catch (e: any) {
      setError(e?.message || 'Gagal memuat daftar pertempuran');
    } finally {
      setLoading(false);
    }
  }, [myProfile, scanMyOrderBattles]);

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    setDetailError(null);
    try {
      const [liveBatch, countryMap, regionMap] = await Promise.all([
        fetchWareraBatch([
          { procedure: 'battle.getById', input: { battleId: id } },
          { procedure: 'battle.getLiveBattleData', input: { battleId: id } },
        ]),
        getCountryMap(),
        getRegionMap(),
      ]);

      const b = liveBatch.results[0];
      if (!b) throw new Error('Pertempuran tidak ditemukan');
      const liveRound = liveBatch.results[1]?.round || null;

      const attackerCountryId = b.attacker?.country || '';
      const defenderCountryId = b.defender?.country || '';

      let round: any = null;
      const roundId =
        liveRound?.roundId || b.currentRound || (Array.isArray(b.rounds) ? b.rounds[b.rounds.length - 1] : null);
      if (roundId) {
        const roundRes = await fetchWarera('round.getById', { roundId });
        if (roundRes.success) round = roundRes.data;
      }

      const hits: LastHit[] = [];
      if (round) {
        const pushHits = (arr: any[], side: 'attacker' | 'defender') => {
          (arr || []).slice(0, MAX_HITS_PER_SIDE).forEach((h: any) => {
            hits.push({
              side,
              userId: h?.user || '',
              mu: h?.mu || '',
              damages: Number(h?.damages) || 0,
              isCriticalHit: Boolean(h?.isCriticalHit),
              isMissed: Boolean(h?.isMissed),
              hitAt: h?.hitAt || '',
              weaponCode: h?.weapon?.code || '',
            });
          });
        };
        pushHits(round.attacker?.lastHits, 'attacker');
        pushHits(round.defender?.lastHits, 'defender');
        hits.sort((a, b) => new Date(b.hitAt).getTime() - new Date(a.hitAt).getTime());
      }

      const detail: BattleDetail = {
        battleId: id,
        region: prettifyRegion(regionMap[b.attacker?.region || b.defender?.region || ''] || ''),
        attackerName: countryMap[attackerCountryId] || shortId(attackerCountryId),
        defenderName: countryMap[defenderCountryId] || shortId(defenderCountryId),
        attackerCountryId,
        defenderCountryId,
        attacker: {
          damages: Number(liveRound?.attackerDamages ?? b.attacker?.damages) || 0,
          points: Number(liveRound?.attackerPoints ?? round?.attacker?.points) || 0,
          hitCount: Number(b.attacker?.hitCount) || 0,
          wonRoundsCount: Number(b.attacker?.wonRoundsCount) || 0,
        },
        defender: {
          damages: Number(liveRound?.defenderDamages ?? b.defender?.damages) || 0,
          points: Number(liveRound?.defenderPoints ?? round?.defender?.points) || 0,
          hitCount: Number(b.defender?.hitCount) || 0,
          wonRoundsCount: Number(b.defender?.wonRoundsCount) || 0,
        },
        roundNumber: Number(round?.number) || 0,
        roundId: String(roundId || ''),
        roundStartAt: String(round?.createdAt || liveRound?.createdAt || b.createdAt || ''),
        isActive: b.isActive !== false,
        nextTickAt: liveRound?.nextTickAt || round?.live?.nextTickAt || null,
        ticksCount: Number(liveRound?.ticksCount ?? round?.live?.ticksCount) || 0,
        actualTickPoints: Number(liveRound?.actualTickPoints ?? round?.live?.actualTickPoints) || 0,
        roundsToWin: Number(b.roundsToWin) || 2,
        roundsHistory: Array.isArray(b.roundsHistory)
          ? b.roundsHistory.map((r: any) => ({
              wonBy: r?.wonBy || '',
              attackerPoints: Number(r?.attackerPoints) || 0,
              defenderPoints: Number(r?.defenderPoints) || 0,
              attackerDamages: Number(r?.attackerDamages) || 0,
              defenderDamages: Number(r?.defenderDamages) || 0,
            }))
          : [],
        lastHits: hits,
      };

      detailRef.current = detail;
      setDetail(detail);
    } catch (e: any) {
      setDetailError(e?.message || 'Gagal memuat detail pertempuran');
    } finally {
      setDetailLoading(false);
    }
  }, []);

  // Order dari negara / MU user login pada battle yang sedang dibuka.
  // battleOrder.getByBattle butuh battleId + side → ambil dua sisi lalu filter by country/MU.
  const loadMyOrders = useCallback(async (id: string) => {
    if (!myProfile) {
      setMyOrders([]);
      return;
    }
    setMyOrdersLoading(true);
    try {
      const res = await fetchWareraBatch([
        { procedure: 'battleOrder.getByBattle', input: { battleId: id, side: 'attacker' } },
        { procedure: 'battleOrder.getByBattle', input: { battleId: id, side: 'defender' } },
      ]);
      const rows = [
        ...(Array.isArray(res.results[0]) ? res.results[0] : []),
        ...(Array.isArray(res.results[1]) ? res.results[1] : []),
      ]
        .filter((o: any) => orderMatchesProfile(o, myProfile))
        .map((o: any): MyBattleOrder => ({
          id: o._id || '',
          side: o.side === 'defender' ? 'defender' : 'attacker',
          // Tanpa field country, pemilik order MU = negara akun yang login.
          countryId: o.country || (o.mu ? myProfile.countryId : ''),
          supportedCountryId: o.sideCountry || '',
          muId: o.mu || '',
          priority: o.priority || '',
          rank: Number(o.rank) || 0,
          isActive: o.isActive !== false,
          text: o.text || '',
          createdAt: o.createdAt || '',
        }))
        .sort((a: MyBattleOrder, b: MyBattleOrder) =>
          a.side === b.side ? 0 : a.side === 'defender' ? -1 : 1,
        );
      setMyOrders(rows);
    } catch {
      setMyOrders([]);
    } finally {
      setMyOrdersLoading(false);
    }
  }, [myProfile]);

  // Ranking damage user login pada battle yang sedang dibuka.
  // API butuh battleId + dataType/type/side; filter userId dilakukan lokal.
  const loadMyRanking = useCallback(async (id: string) => {
    if (!userId) {
      setMyRanking([]);
      return;
    }
    setMyRankingLoading(true);
    try {
      // Pagination dua sisi di-batch per halaman: 1 HTTP request untuk attacker + defender.
      type Track = { cursor: string; loaded: number; seen: Set<string>; done: boolean; hit: MyBattleRanking | null };
      const sides: BattleSide[] = ['attacker', 'defender'];
      const tracks: Record<BattleSide, Track> = {
        attacker: { cursor: '', loaded: 0, seen: new Set(), done: false, hit: null },
        defender: { cursor: '', loaded: 0, seen: new Set(), done: false, hit: null },
      };

      for (let page = 0; page < 50; page++) {
        const pending = sides.filter((side) => !tracks[side].done);
        if (pending.length === 0) break;
        const res = await fetchWareraBatch(
          pending.map((side) => ({
            procedure: 'battleRanking.getRanking',
            input: {
              battleId: id,
              dataType: 'damage',
              type: 'user',
              side,
              ...(tracks[side].cursor ? { cursor: tracks[side].cursor } : {}),
            },
          })),
        );

        pending.forEach((side, i) => {
          const track = tracks[side];
          const payload = res.results[i] || {};
          const items = Array.isArray(payload.items) ? payload.items : [];
          const total = Number(payload.itemCount) || items.length;
          const mine = items.find((x: any) => x?.user === userId);
          if (mine) {
            track.hit = {
              side,
              rank: Number(mine.rank) || 0,
              damage: Number(mine.value) || 0,
              total,
            };
            track.done = true;
            return;
          }
          const next = typeof payload.nextCursor === 'string' ? payload.nextCursor : '';
          track.loaded += items.length;
          if (!next || track.seen.has(next) || items.length === 0 || track.loaded >= total) {
            track.done = true;
            return;
          }
          track.seen.add(next);
          track.cursor = next;
        });
      }

      const rows = sides
        .map((side) => tracks[side].hit)
        .filter((r): r is MyBattleRanking => r !== null);
      rows.sort((a, b) => (a.side === b.side ? 0 : a.side === 'defender' ? -1 : 1));
      setMyRanking(rows);
    } catch {
      setMyRanking([]);
    } finally {
      setMyRankingLoading(false);
    }
  }, [userId]);

  // Ranking MU untuk winner kontrak. Satu batch per halaman, dua sisi sekaligus.
  const loadContractMuRanks = useCallback(
    async (battleId: string, auctions: ContractAuctionRow[]): Promise<MuRankMap> => {
      const ranks: MuRankMap = { attacker: {}, defender: {} };
      const sides: BattleSide[] = ['attacker', 'defender'];
      const targets: Record<BattleSide, Set<string>> = {
        attacker: new Set(),
        defender: new Set(),
      };
      for (const a of auctions) {
        if (a.winnerMu) targets[a.side].add(a.winnerMu);
      }
      if (sides.every((s) => targets[s].size === 0)) return ranks;

      const cursor: Record<BattleSide, string> = { attacker: '', defender: '' };
      const done: Record<BattleSide, boolean> = { attacker: false, defender: false };

      for (let step = 0; step < 20; step++) {
        const pending = sides.filter((side) => {
          if (done[side] || targets[side].size === 0) return false;
          return Array.from(targets[side]).some((mu) => !ranks[side][mu]);
        });
        if (pending.length === 0) break;

        const res = await fetchWareraBatch(
          pending.map((side) => ({
            procedure: 'battleRanking.getRanking',
            input: {
              battleId,
              dataType: 'damage',
              type: 'mu',
              side,
              ...(cursor[side] ? { cursor: cursor[side] } : {}),
            },
          })),
        );

        pending.forEach((side, i) => {
          const payload = res.results[i] || {};
          const items = Array.isArray(payload.items) ? payload.items : [];
          for (const row of items) {
            const mu = String(row?.mu || '');
            if (mu && targets[side].has(mu)) {
              ranks[side][mu] = {
                rank: Number(row?.rank) || 0,
                value: Number(row?.value) || 0,
              };
            }
          }
          const allFound = Array.from(targets[side]).every((mu) => !!ranks[side][mu]);
          const next = typeof payload.nextCursor === 'string' ? payload.nextCursor : '';
          if (allFound || !next || items.length === 0 || cursor[side] === next) {
            done[side] = true;
          } else {
            cursor[side] = next;
          }
        });
      }
      return ranks;
    },
    [],
  );

  const loadContractDamage = useCallback(
    async (battleId: string, roundId: string, roundStartAt: string) => {
      const roundStartMs = new Date(roundStartAt).getTime();

      // Worker sudah merekam baseline untuk semua battle aktif. Panel hanya
      // membaca; tulisan lokal di bawah jadi fallback saat worker belum jalan.
      const snapshotKey = `${battleId}|${roundId}`;
      if (baselineLoadedKeyRef.current !== snapshotKey) {
        baselineLoadedKeyRef.current = snapshotKey;
        const remote = await fetchContractBaseline(battleId, roundId);
        if (remote.success && remote.data) {
          const data = remote.data;
          for (const [auctionId, value] of Object.entries(data.baselines || {})) {
            if (!Number.isFinite(value)) continue;
            contractBaselineRef.current[auctionId] = value;
            baselineSourceRef.current[auctionId] =
              data.sources?.[auctionId] === 'chain' ? 'chain' : 'poll';
          }
          for (const [key, value] of Object.entries(data.chains || {})) {
            if (Number.isFinite(value)) muContractEndValueRef.current[key] = value;
          }
          baselineSinceRef.current = data.meta?.firstSeenAt || null;
          setBaselineSince(baselineSinceRef.current);
        }
      }

      const auctionInput = (status: 'active' | 'won', cursor?: string) => ({
        status,
        battleId,
        limit: 50,
        sortBy: 'createdAt',
        sortOrder: 'desc',
        ...(cursor ? { cursor } : {}),
      });
      const calls: Array<{ procedure: string; input: Record<string, unknown> }> = [
        {
          procedure: 'battleRanking.getPrivateMercenaryDamage',
          input: { battleId, roundId },
        },
        {
          procedure: 'mercenaryContractAuction.getPaginatedAuctions',
          input: auctionInput('active'),
        },
        {
          procedure: 'mercenaryContractAuction.getPaginatedAuctions',
          input: auctionInput('won'),
        },
      ];
      const first = await fetchWareraBatch(calls);

      const privateDamage = (first.results[0] || null) as PrivateMercenaryDamage | null;

      const activeRows: ContractAuctionRow[] = [];
      const activeCursors = new Set<string>();
      const collectActive = (payload: any): string => {
        const items = Array.isArray(payload?.items) ? payload.items : [];
        for (const a of items) {
          if (String(a?.battle || '') !== battleId && a?.battle !== undefined) continue;
          const row = toContractAuctionRow(a);
          if (row?.winnerMu) {
            if (!row.status) row.status = 'active';
            activeRows.push(row);
          }
        }
        const next = typeof payload?.nextCursor === 'string' ? payload.nextCursor : '';
        if (!next || items.length === 0 || activeCursors.has(next)) return '';
        return next;
      };
      let activeCursor = collectActive(first.results[1] || {});

      const wonRows: ContractAuctionRow[] = [];
      const wonCursors = new Set<string>();
      const hasStart = Number.isFinite(roundStartMs) && roundStartMs > 0;
      const collectWon = (payload: any): string => {
        const items = Array.isArray(payload?.items) ? payload.items : [];
        let oldest = Infinity;
        for (const a of items) {
          // Kontrak dihitung sejak won/expires, bukan sejak auction dibuat.
          const wonMs = new Date(a?.expiresAt || a?.wonAt || a?.createdAt || '').getTime();
          if (Number.isFinite(wonMs)) oldest = Math.min(oldest, wonMs);
          if (String(a?.battle || '') !== battleId && a?.battle !== undefined) continue;
          if (hasStart && (!Number.isFinite(wonMs) || wonMs < roundStartMs)) continue;
          const row = toContractAuctionRow(a);
          if (row) wonRows.push(row);
        }
        const next = typeof payload?.nextCursor === 'string' ? payload.nextCursor : '';
        if (
          !next ||
          items.length === 0 ||
          wonCursors.has(next) ||
          (hasStart && oldest < roundStartMs)
        ) {
          return '';
        }
        return next;
      };
      let wonCursor = collectWon(first.results[2] || {});

      // Halaman lanjutan active + won diambil bersamaan tiap putaran.
      for (let page = 0; (activeCursor || wonCursor) && page < 12; page++) {
        const takeActive = !!activeCursor && !activeCursors.has(activeCursor);
        const takeWon = !!wonCursor && !wonCursors.has(wonCursor);
        if (!takeActive) activeCursor = '';
        if (!takeWon) wonCursor = '';
        if (!activeCursor && !wonCursor) break;
        if (takeActive) activeCursors.add(activeCursor);
        if (takeWon) wonCursors.add(wonCursor);

        const pageCalls: Array<{ procedure: string; input: Record<string, unknown> }> = [];
        if (takeActive) {
          pageCalls.push({
            procedure: 'mercenaryContractAuction.getPaginatedAuctions',
            input: auctionInput('active', activeCursor),
          });
        }
        if (takeWon) {
          pageCalls.push({
            procedure: 'mercenaryContractAuction.getPaginatedAuctions',
            input: auctionInput('won', wonCursor),
          });
        }
        const pageRes = await fetchWareraBatch(pageCalls);
        let k = 0;
        if (takeActive) activeCursor = collectActive(pageRes.results[k++] || {});
        if (takeWon) wonCursor = collectWon(pageRes.results[k] || {});
      }

      const byId = new Map<string, ContractAuctionRow>();
      for (const a of [...wonRows, ...activeRows]) byId.set(a.id, a);
      const auctions = Array.from(byId.values());

      const muRanks = await loadContractMuRanks(battleId, auctions);
      const activeIds = new Set(activeRows.filter((a) => a.winnerMu).map((a) => a.id));

      // Kontrak baru saja active → won: kunci baseline ke snapshot terakhir.
      for (const id of seenActiveContractsRef.current) {
        if (activeIds.has(id) || contractBaselineRef.current[id] !== undefined) continue;
        const a = byId.get(id);
        if (!a?.winnerMu) continue;
        const key = `${a.side}:${a.winnerMu}`;
        const snapshot =
          muDamageSnapshotRef.current[key] ?? muContractEndValueRef.current[key];
        if (snapshot !== undefined) {
          contractBaselineRef.current[id] = snapshot;
          baselineSourceRef.current[id] = 'poll';
          muContractEndValueRef.current[key] = snapshot;
        }
      }

      // Simpan ranking saat kontrak masih aktif. Dipakai saat kontrak won.
      for (const a of activeRows) {
        if (!a.winnerMu) continue;
        const value = muRanks[a.side]?.[a.winnerMu]?.value;
        if (value !== undefined) {
          muDamageSnapshotRef.current[`${a.side}:${a.winnerMu}`] = value;
        }
      }

      // Kontrak won yang baseline-nya terlewat mewarisi nilai akhir kontrak sebelumnya.
      for (const a of auctions) {
        if (a.status === 'active' || !a.winnerMu) continue;
        if (contractBaselineRef.current[a.id] !== undefined) continue;
        const chained = muContractEndValueRef.current[`${a.side}:${a.winnerMu}`];
        if (chained !== undefined) {
          contractBaselineRef.current[a.id] = chained;
          baselineSourceRef.current[a.id] = 'chain';
        }
      }

      seenActiveContractsRef.current = activeIds;

      // Tulis ulang hanya yang berubah. Worker tetap sumber utama; fallback ini
      // membuat mode dev tanpa cron tetap punya baseline.
      const pendingBaselines: Array<{
        auctionId: string;
        side: BattleSide;
        muId: string;
        value: number;
        source: 'poll' | 'chain';
      }> = [];
      for (const [auctionId, value] of Object.entries(contractBaselineRef.current)) {
        const a = byId.get(auctionId);
        if (!a?.winnerMu) continue;
        const source = baselineSourceRef.current[auctionId] === 'chain' ? 'chain' : 'poll';
        const signature = `${value}|${source}`;
        if (baselineUpsertedRef.current[auctionId] === signature) continue;
        baselineUpsertedRef.current[auctionId] = signature;
        pendingBaselines.push({ auctionId, side: a.side, muId: a.winnerMu, value, source });
      }

      const pendingChains: Array<{ side: BattleSide; muId: string; value: number }> = [];
      for (const [key, value] of Object.entries(muContractEndValueRef.current)) {
        const sep = key.indexOf(':');
        if (sep < 1) continue;
        const side = key.slice(0, sep);
        const muId = key.slice(sep + 1);
        if (side !== 'attacker' && side !== 'defender') continue;
        const signature = String(value);
        if (chainUpsertedRef.current[key] === signature) continue;
        chainUpsertedRef.current[key] = signature;
        pendingChains.push({ side, muId, value });
      }

      if (pendingBaselines.length || pendingChains.length) {
        void upsertContractBaseline({
          battleId,
          roundId,
          baselines: pendingBaselines,
          chains: pendingChains,
          meta: { firstSeenAt: baselineSinceRef.current || new Date().toISOString() },
        }).catch(() => null);
      }

      const live = detailRef.current;
      setContractSummary(
        buildContractSummary({
          auctions,
          privateDamage,
          muRanks,
          baselines: contractBaselineRef.current,
          liveDamage: {
            attacker: Number(live?.attacker.damages) || 0,
            defender: Number(live?.defender.damages) || 0,
          },
          fetchedAt: Date.now(),
        }),
      );
    },
    [loadContractMuRanks],
  );

  const loadPacts = useCallback(async () => {
    setPactsLoading(true);
    try {
      const res = await fetchWarera('event.getEventsPaginated', {
        countryId: INDONESIA_COUNTRY_ID,
        limit: 100,
      });
      const items = Array.isArray(res.data?.items) ? res.data.items : [];
      const countryMap = await getCountryMap();

      const list: PactEvent[] = items
        .filter((e: any) => e?.data?.type === 'defensivePactFormed' || e?.data?.type === 'defensivePactBroken')
        .map((e: any) => {
          const countries: string[] = Array.isArray(e?.data?.countries)
            ? e.data.countries
            : Array.isArray(e?.countries)
              ? e.countries
              : [];
          return {
            eventId: e._id || '',
            type: e.data?.type || '',
            countries,
            countryNames: countries.map((c) => countryMap[c] || shortId(c)),
            createdAt: e.createdAt || '',
          };
        });

      setPacts(list);
    } catch {
      setPacts([]);
    } finally {
      setPactsLoading(false);
    }
  }, []);

  // Muat awal + polling
  useEffect(() => {
    loadBattles();
    loadPacts();
    const battleTimer = setInterval(loadBattles, POLL_BATTLES_MS);
    const pactTimer = setInterval(loadPacts, POLL_PACTS_MS);
    return () => {
      clearInterval(battleTimer);
      clearInterval(pactTimer);
    };
  }, [loadBattles, loadPacts]);

  // Detail saat battle dipilih + polling detail
  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      setMyOrders([]);
      return;
    }
    loadDetail(selectedId);
    loadMyOrders(selectedId);
    loadMyRanking(selectedId);
    const timer = setInterval(() => {
      loadDetail(selectedId);
      loadMyOrders(selectedId);
    }, POLL_DETAIL_MS);
    return () => clearInterval(timer);
  }, [selectedId, loadDetail, loadMyOrders, loadMyRanking]);

  // Resolve nama MU pada last hits secara on-demand
  useEffect(() => {
    const ids = new Set<string>();
    (detail?.lastHits || []).forEach((h) => {
      if (h.mu && !muNameCache.has(h.mu) && !muNames[h.mu]) ids.add(h.mu);
    });
    myOrders.forEach((o) => {
      if (o.muId && !muNameCache.has(o.muId) && !muNames[o.muId]) ids.add(o.muId);
    });
    (['attacker', 'defender'] as BattleSide[]).forEach((side) => {
      (contractSummary?.[side].rows || []).forEach((r) => {
        if (r.mu && !muNameCache.has(r.mu) && !muNames[r.mu]) ids.add(r.mu);
      });
    });
    if (ids.size === 0) return;
    let cancelled = false;
    (async () => {
      const list = Array.from(ids);
      for (let i = 0; i < list.length; i += 40) {
        const chunk = list.slice(i, i + 40);
        const res = await fetchWareraBatch(
          chunk.map((muId) => ({ procedure: 'mu.getById', input: { muId } })),
        );
        if (cancelled) return;
        const next: Record<string, string> = {};
        res.results.forEach((data, k) => {
          const name = data?.name;
          if (name) {
            muNameCache.set(chunk[k], name);
            next[chunk[k]] = name;
          }
        });
        if (Object.keys(next).length > 0) setMuNames((prev) => ({ ...prev, ...next }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [detail, muNames, myOrders, contractSummary]);

  // Reset baseline tiap battle/ronde berubah. Data Supabase akan di-load ulang
  // oleh loadContractDamage memakai kunci battle|round yang baru.
  useEffect(() => {
    muDamageSnapshotRef.current = {};
    muContractEndValueRef.current = {};
    contractBaselineRef.current = {};
    baselineSourceRef.current = {};
    baselineUpsertedRef.current = {};
    chainUpsertedRef.current = {};
    baselineLoadedKeyRef.current = '';
    baselineSinceRef.current = null;
    seenActiveContractsRef.current = new Set();
    setBaselineSince(null);
    setContractSummary(null);
  }, [selectedId, detail?.roundId]);

  // Battle selesai → estimasi tidak dipakai. Hapus baseline sekali per battleId.
  useEffect(() => {
    if (!selectedId || !detail || detail.isActive !== false) return;
    if (baselineCleanupRef.current.has(selectedId)) return;
    baselineCleanupRef.current.add(selectedId);
    void cleanupContractBaseline(selectedId).catch(() => null);
    setBaselineSince(null);
  }, [selectedId, detail?.isActive]);

  // Data kontrak: first-load + polling 10 detik.
  useEffect(() => {
    if (!selectedId || !detail?.roundId) return;
    let cancelled = false;
    const run = async () => {
      setContractLoading(true);
      try {
        await loadContractDamage(selectedId, detail.roundId, detail.roundStartAt);
      } catch {
        if (!cancelled) setContractSummary(null);
      } finally {
        if (!cancelled) setContractLoading(false);
      }
    };
    run();
    const timer = setInterval(run, 10_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [selectedId, detail?.roundId, detail?.roundStartAt, loadContractDamage]);

  const warCount = useMemo(() => battles.filter((b) => !isTournamentBattle(b)).length, [battles]);
  const tournamentCount = battles.length - warCount;

  const filteredBattles = useMemo(() => {
    const categoryBase = battles.filter((b) =>
      category === 'tournament' ? isTournamentBattle(b) : !isTournamentBattle(b),
    );
    const base = (() => {
      if (filter === 'indonesia') {
        return categoryBase.filter((b) => b.involvesIndonesia || b.hasIndonesiaOrder);
      }
      if (filter === 'saya' && myProfile) {
        return categoryBase.filter(
          (b) =>
            b.attackerCountryId === myProfile.countryId ||
            b.defenderCountryId === myProfile.countryId ||
            b.countryOrders.includes(myProfile.countryId) ||
            (!!myProfile.muId && b.muOrders.includes(myProfile.muId)),
        );
      }
      return [...categoryBase];
    })();
    const originalIndex = new Map(battles.map((b, i) => [b.id, i]));
    return base.sort((a, b) => {
      const pa = myOrderBattleIds.has(a.id) ? 1 : 0;
      const pb = myOrderBattleIds.has(b.id) ? 1 : 0;
      if (pa !== pb) return pb - pa;
      return (originalIndex.get(a.id) ?? 0) - (originalIndex.get(b.id) ?? 0);
    });
  }, [battles, category, filter, myOrderBattleIds, myProfile]);

  const selectedBattle = battles.find((b) => b.id === selectedId) || null;
  const mySide: BattleSide | null = (() => {
    if (!myProfile) return null;
    if (myOrders[0]?.side) return myOrders[0].side;
    if (myProfile.countryId === selectedBattle?.attackerCountryId) return 'attacker';
    if (myProfile.countryId === selectedBattle?.defenderCountryId) return 'defender';
    return null;
  })();

  return (
    <div className="space-y-5">
      {/* Header + kontrol */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex items-center gap-2 bg-emerald-500/10 border border-emerald-500/20 rounded-lg px-2.5 py-1.5">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-60" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400" />
            </span>
            <span className="text-[11px] font-bold text-emerald-400 uppercase tracking-wider">
              {category === 'tournament' ? 'Turnamen Aktif' : 'Pertempuran Aktif'}
            </span>
          </div>
          <span className="text-xs font-mono text-slate-400">
            {loading
              ? 'memuat…'
              : `${filteredBattles.length} ${category === 'tournament' ? 'turnamen' : 'pertempuran'}`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex bg-[#0C0D13] border border-slate-800/50 rounded-lg overflow-hidden">
            <button
              onClick={() => { setCategory('war'); setSelectedId(null); }}
              className={`px-3 py-1.5 text-[11px] font-bold transition duration-150 cursor-pointer ${
                category === 'war' ? 'bg-emerald-500/15 text-emerald-400' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Perang <span className="ml-1 font-mono text-[9px] opacity-70">{warCount}</span>
            </button>
            <button
              onClick={() => { setCategory('tournament'); setSelectedId(null); }}
              className={`px-3 py-1.5 text-[11px] font-bold transition duration-150 cursor-pointer ${
                category === 'tournament' ? 'bg-emerald-500/15 text-emerald-400' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Turnamen <span className="ml-1 font-mono text-[9px] opacity-70">{tournamentCount}</span>
            </button>
          </div>
          <div className="flex bg-[#0C0D13] border border-slate-800/50 rounded-lg overflow-hidden">
            <button
              onClick={() => setFilter('all')}
              className={`px-3 py-1.5 text-[11px] font-bold transition duration-150 cursor-pointer ${
                filter === 'all' ? 'bg-emerald-500/15 text-emerald-400' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Semua
            </button>
            <button
              onClick={() => setFilter('indonesia')}
              className={`px-3 py-1.5 text-[11px] font-bold transition duration-150 cursor-pointer ${
                filter === 'indonesia' ? 'bg-emerald-500/15 text-emerald-400' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Indonesia
            </button>
            {userId && myProfile && (
              <button
                onClick={() => setFilter('saya')}
                title={`Negara ${myProfile.countryId.slice(0, 8)} • MU ${myProfile.muId ? myProfile.muId.slice(0, 8) : '—'}`}
                className={`px-3 py-1.5 text-[11px] font-bold transition duration-150 cursor-pointer ${
                  filter === 'saya' ? 'bg-emerald-500/15 text-emerald-400' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Saya
              </button>
            )}
          </div>
          <button
            onClick={() => loadBattles()}
            disabled={loading}
            className="flex items-center gap-1 text-slate-400 hover:text-white text-xs px-2.5 py-1.5 transition duration-150 cursor-pointer disabled:text-slate-600"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-rose-950/20 border border-rose-500/20 rounded-xl p-4 flex items-center gap-3">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
          <span className="text-xs text-rose-300">{error}</span>
        </div>
      )}

      {/* Detail panel */}
      {selectedBattle && (
        <BattleDetailPanel
          battle={selectedBattle}
          gb={gMap[selectedBattle.id] || null}
          countryNames={countryNames}
          countryFlags={countryFlags}
          detail={detail}
          loading={detailLoading}
          error={detailError}
          muNames={muNames}
          myProfile={myProfile}
          myOrders={myOrders}
          myOrdersLoading={myOrdersLoading}
          myRanking={myRanking}
          myRankingLoading={myRankingLoading}
          contractSummary={contractSummary}
          contractLoading={contractLoading}
          baselineSince={baselineSince}
          mySide={mySide}
          now={now}
          onClose={() => setSelectedId(null)}
        />
      )}

      {/* Daftar pertempuran */}
      {loading && battles.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="bg-[#0C0D13] border border-slate-800/50 rounded-xl p-4 animate-pulse space-y-3">
              <div className="h-3 bg-slate-800 rounded w-2/3" />
              <div className="h-2 bg-slate-800/70 rounded w-full" />
              <div className="h-2 bg-slate-800/70 rounded w-4/5" />
            </div>
          ))}
        </div>
      ) : filteredBattles.length === 0 ? (
        <div className="bg-[#0C0D13] border border-dashed border-slate-800/50 rounded-xl p-8 text-center">
          <Swords className="w-8 h-8 text-slate-600 mx-auto mb-2" />
          <p className="text-xs text-slate-500">
            Tidak ada {category === 'tournament' ? 'turnamen aktif' : 'pertempuran aktif'}
            {filter === 'indonesia'
              ? ' yang melibatkan Indonesia atau menerima order dari Indonesia'
              : filter === 'saya'
                ? ' yang melibatkan negara atau MU kamu'
                : ''}{' '}
            saat ini.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {filteredBattles.map((b) => (
            <BattleCard
              key={b.id}
              battle={b}
              gb={gMap[b.id] || null}
              countryNames={countryNames}
              countryFlags={countryFlags}
              selected={b.id === selectedId}
              pinned={myOrderBattleIds.has(b.id)}
              onSelect={() => setSelectedId(b.id)}
            />
          ))}
        </div>
      )}

      {/* Pakta pertahanan off */}
     { /* <PactsPanel pacts={pacts} loading={pactsLoading} />*/ }
    </div>
  );
}

/* ── Kartu pertempuran ────────────────────────────────────────────── */
function BattleCard({
  battle,
  gb,
  countryNames,
  countryFlags,
  selected,
  pinned,
  onSelect,
}: {
  battle: BattleListItem;
  gb: GevechtenBattle | null;
  countryNames: Record<string, string>;
  countryFlags: Record<string, string>;
  selected: boolean;
  pinned: boolean;
  onSelect: () => void;
}) {
  const totalDamage = battle.attackerDamage + battle.defenderDamage;
  const attackerPct = totalDamage > 0 ? (battle.attackerDamage / totalDamage) * 100 : 50;
  const attackerLeading = battle.attackerDamage >= battle.defenderDamage;

  const defOrders = gb?.defender?.order_details || [];
  const attOrders = gb?.attacker?.order_details || [];

  const orderChip = (d: { country_id: string; priority: string }) => {
    const name = countryNames[d.country_id] || shortId(d.country_id);
    const flag = flagEmoji(countryFlags[d.country_id]);
    const pct = d.priority && d.priority !== '-' && d.priority !== '5-15%' ? d.priority : '5-15%';
    return (
      <span
        key={d.country_id}
        className="inline-flex items-center gap-1 bg-[#0A0B10] border border-slate-800/50 rounded px-1.5 py-0.5"
        title={`${name} — order ${pct}`}
      >
        {flag && <span className="text-[9px] leading-none">{flag}</span>}
        <span className="text-[8.5px] font-mono truncate max-w-[72px]">{name}</span>
        <span className="text-[8.5px] font-mono font-bold">{pct}</span>
      </span>
    );
  };

  const sliceChips = (arr: { country_id: string; priority: string }[]) => {
    const max = 4;
    const shown = arr.slice(0, max);
    const rest = arr.length - shown.length;
    return (
      <>
        {shown.map(orderChip)}
        {rest > 0 && (
          <span className="text-[8.5px] font-mono text-slate-500">+{rest} lagi</span>
        )}
      </>
    );
  };

  const hasOrders = defOrders.length > 0 || attOrders.length > 0;

  return (
    <button
      onClick={onSelect}
      className={`text-left bg-[#0C0D13] border rounded-xl p-3.5 transition duration-150 cursor-pointer hover:bg-[#0F1118] ${
        selected ? 'border-emerald-500/50 ring-1 ring-emerald-500/20' : 'border-slate-800/50 hover:border-slate-700'
      }`}
    >
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <div className="flex items-center gap-1.5 min-w-0">
          {pinned && (
            <span className="text-[9px] bg-amber-500/15 text-amber-300 border border-amber-500/25 rounded-full px-2 py-0.5 font-bold uppercase tracking-wider shrink-0 flex items-center gap-1">
              <Pin className="w-2.5 h-2.5" /> Order Negara/MU
            </span>
          )}
          {battle.involvesIndonesia && (
            <span className="text-[9px] bg-emerald-500/15 text-emerald-400 border border-emerald-500/25 rounded-full px-2 py-0.5 font-bold uppercase tracking-wider shrink-0">
              🇮🇩 ID
            </span>
          )}
          {!battle.involvesIndonesia && battle.hasIndonesiaOrder && (
            <span className="text-[9px] bg-sky-500/15 text-sky-400 border border-sky-500/25 rounded-full px-2 py-0.5 font-bold uppercase tracking-wider shrink-0">
              🇮🇩 Order
            </span>
          )}
          <span className="text-[10px] text-slate-500 font-mono truncate">{battle.region}</span>
        </div>
        <span className="text-[9px] font-mono text-slate-600 shrink-0">R{battle.rounds}</span>
      </div>

      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-sm shrink-0">{flagEmoji(battle.defenderFlag)}</span>
          <span className={`text-xs font-bold truncate ${!attackerLeading ? 'text-rose-300' : 'text-slate-300'}`}>
            {battle.defenderName}
          </span>
        </div>
        <span className="text-[9px] text-slate-500 font-bold shrink-0">⚔️</span>
        <div className="flex items-center gap-1.5 min-w-0">
          <span className={`text-xs font-bold truncate ${attackerLeading ? 'text-sky-300' : 'text-slate-300'}`}>
            {battle.attackerName}
          </span>
          <span className="text-sm shrink-0">{flagEmoji(battle.attackerFlag)}</span>
        </div>
      </div>

      {/* Bar damage — defender kiri, attacker kanan */}
      <div className="mt-2.5 flex h-1.5 rounded-full overflow-hidden bg-slate-800">
        <div className="bg-rose-500/80 transition-all duration-500" style={{ width: `${100 - attackerPct}%` }} />
        <div className="bg-sky-500/80 transition-all duration-500" style={{ width: `${attackerPct}%` }} />
      </div>

      <div className="mt-1.5 flex items-center justify-between text-[9px] font-mono">
        <span className="text-rose-400">{formatNum(battle.defenderDamage)}</span>
        <span className="text-slate-600">{formatNum(battle.hitCount)} pukulan</span>
        <span className="text-sky-400">{formatNum(battle.attackerDamage)}</span>
      </div>

      {/* Status & order */}
      {gb && (
        <div className="mt-2 border-t border-slate-800/25 pt-2">
          <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[8.5px] font-mono text-slate-500">
            {gb.bunker_pct > 0 && <span className="text-emerald-400">Bunker +{gb.bunker_pct}%</span>}
            {gb.mil_base_pct > 0 && <span className="text-emerald-400">Mil.basis +{gb.mil_base_pct}%</span>}
            {gb.def_order_cost > 0 && <span>🛡️ {formatNum(gb.def_order_cost)}✉</span>}
            {gb.att_order_cost > 0 && <span>⚔️ {formatNum(gb.att_order_cost)}✉</span>}
          </div>

          {hasOrders && (
            <div className="mt-1.5 space-y-1">
              {defOrders.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[8.5px] text-rose-400 font-bold uppercase tracking-wider shrink-0">
                    🛡️
                  </span>
                  {sliceChips(defOrders)}
                </div>
              )}
              {attOrders.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[8.5px] text-sky-400 font-bold uppercase tracking-wider shrink-0">
                    ⚔️
                  </span>
                  {sliceChips(attOrders)}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div className="mt-2 flex items-center justify-between text-[9px] text-slate-500">
        <span>
          {battle.attackerWon}–{battle.defenderWon} ronde (menang {battle.roundsToWin})
        </span>
        <span className="flex items-center gap-1">
          <Clock className="w-2.5 h-2.5" />
          {timeAgo(battle.updatedAt)}
        </span>
      </div>
    </button>
  );
}

/* ── Panel detail ─────────────────────────────────────────────────── */
function BattleDetailPanel({
  battle,
  gb,
  countryNames,
  countryFlags,
  detail,
  loading,
  error,
  muNames,
  myProfile,
  myOrders,
  myOrdersLoading,
  myRanking,
  myRankingLoading,
  contractSummary,
  contractLoading,
  baselineSince,
  mySide,
  now,
  onClose,
}: {
  battle: BattleListItem;
  gb: GevechtenBattle | null;
  countryNames: Record<string, string>;
  countryFlags: Record<string, string>;
  detail: BattleDetail | null;
  loading: boolean;
  error: string | null;
  muNames: Record<string, string>;
  myProfile: { countryId: string; muId: string } | null;
  myOrders: MyBattleOrder[];
  myOrdersLoading: boolean;
  myRanking: MyBattleRanking[];
  myRankingLoading: boolean;
  contractSummary: ContractDamageSummary | null;
  contractLoading: boolean;
  baselineSince: string | null;
  mySide: BattleSide | null;
  now: number;
  onClose: () => void;
}) {
  const totalDamage = (detail?.attacker.damages ?? 0) + (detail?.defender.damages ?? 0);
  const attackerPct = totalDamage > 0 ? ((detail?.attacker.damages ?? 0) / totalDamage) * 100 : 50;

  return (
    <div className="bg-[#0C0D13] border border-emerald-500/20 rounded-xl overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-4 py-3 bg-emerald-500/[0.04] border-b border-emerald-500/10">
        <div className="flex items-center gap-2 min-w-0">
          <Swords className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="text-xs font-bold text-white truncate">
            {detail?.defenderName || battle.defenderName} ⚔️ {detail?.attackerName || battle.attackerName}
          </span>
          {detail?.region && <span className="text-[10px] text-slate-500 font-mono hidden sm:inline">• {detail.region}</span>}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {detail?.nextTickAt && (
            <span className="flex items-center gap-1 text-[10px] font-mono text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded-lg px-2 py-1">
              <Clock className="w-3 h-3" />
              Tick {formatCountdown(detail.nextTickAt, now)}
            </span>
          )}
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-white transition duration-150 cursor-pointer p-1"
            aria-label="Tutup detail"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {loading && !detail ? (
        <div className="p-5 text-center text-xs text-slate-500 animate-pulse">Memuat detail pertempuran…</div>
      ) : error && !detail ? (
        <div className="p-5 flex items-center gap-2 text-xs text-rose-300">
          <AlertCircle className="w-3.5 h-3.5" />
          {error}
        </div>
      ) : detail ? (
        <>
          {/* Live battle damage */}
          <div className="px-4 py-3.5">
            <div className="mb-2 flex items-center gap-1.5">
              <Crosshair className="w-3 h-3 text-emerald-400" />
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Live Battle Damage
              </span>
              <span className="text-[9px] font-mono text-slate-600">
                battle.getLiveBattleData
              </span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="bg-rose-500/[0.06] border border-rose-500/15 rounded-lg p-3">
                <div className="text-[9px] text-rose-400 uppercase tracking-wider font-bold mb-1">
                  {detail.defenderName}
                </div>
                <div className="text-lg font-black text-white font-mono leading-none">
                  {formatNum(detail.defender.points)}
                  <span className="text-[9px] text-slate-500 font-bold ml-1">poin</span>
                </div>
                <div className="mt-1.5 text-[10px] font-mono text-rose-300">
                  {formatNum(detail.defender.damages)} dmg
                </div>
                <div className="text-[9px] text-slate-500 font-mono">
                  {formatNum(detail.defender.hitCount)} pukulan • {detail.defender.wonRoundsCount} ronde
                </div>
              </div>
              <div className="bg-sky-500/[0.06] border border-sky-500/15 rounded-lg p-3">
                <div className="text-[9px] text-sky-400 uppercase tracking-wider font-bold mb-1">
                  {detail.attackerName}
                </div>
                <div className="text-lg font-black text-white font-mono leading-none">
                  {formatNum(detail.attacker.points)}
                  <span className="text-[9px] text-slate-500 font-bold ml-1">poin</span>
                </div>
                <div className="mt-1.5 text-[10px] font-mono text-sky-300">
                  {formatNum(detail.attacker.damages)} dmg
                </div>
                <div className="text-[9px] text-slate-500 font-mono">
                  {formatNum(detail.attacker.hitCount)} pukulan • {detail.attacker.wonRoundsCount} ronde
                </div>
              </div>
            </div>

            <div className="mt-3 flex h-2 rounded-full overflow-hidden bg-slate-800">
              <div className="bg-rose-500 transition-all duration-500" style={{ width: `${100 - attackerPct}%` }} />
              <div className="bg-sky-500 transition-all duration-500" style={{ width: `${attackerPct}%` }} />
            </div>
            <div className="mt-1 flex items-center justify-between text-[9px] font-mono text-slate-500">
              <span className="text-rose-400">🛡️ {formatNum(detail.defender.damages)}</span>
              <span>
                Ronde {detail.roundNumber} • {detail.roundsToWin} kemenangan untuk menang
              </span>
              <span className="text-sky-400">{formatNum(detail.attacker.damages)} ⚔️</span>
            </div>

            {/* Riwayat ronde */}
            {detail.roundsHistory.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {detail.roundsHistory.map((r, i) => (
                  <span
                    key={i}
                    className={`text-[9px] font-mono px-2 py-0.5 rounded-md border ${
                      r.wonBy === 'attacker'
                        ? 'bg-sky-500/10 text-sky-300 border-sky-500/25'
                        : r.wonBy === 'defender'
                          ? 'bg-rose-500/10 text-rose-300 border-rose-500/25'
                          : 'bg-slate-500/10 text-slate-400 border-slate-500/25'
                    }`}
                  >
                    R{i + 1}: {r.attackerPoints}–{r.defenderPoints} ({r.wonBy || 'berlanjut'})
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Bonus & order */}
          {gb && (
            <div className="border-t border-slate-800/25 px-4 py-3.5">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                <SideBonusPanel
                  sideLabel={
                    <>
                      🛡️ <span className="text-slate-300">Pembela:</span>{' '}
                      {flagEmoji(gb.defender?.flag_code)} {gb.defender?.country_name || battle.defenderName}
                    </>
                  }
                  upgradePct={gb.bunker_pct}
                  upgradeName="Bunker"
                  orderCost={gb.def_order_cost}
                  bonusRows={gb.def_bonus_rows}
                  linkedToCap={gb.def_linked_to_cap}
                  upgradesFetched={gb.upgrades_fetched}
                />
                <SideBonusPanel
                  sideLabel={
                    <>
                      ⚔️ <span className="text-slate-300">Penyerang:</span>{' '}
                      {flagEmoji(gb.attacker?.flag_code)} {gb.attacker?.country_name || battle.attackerName}
                    </>
                  }
                  upgradePct={gb.mil_base_pct}
                  upgradeName="Mil.basis"
                  orderCost={gb.att_order_cost}
                  bonusRows={gb.att_bonus_rows}
                  upgradesFetched={gb.upgrades_fetched}
                />
              </div>

              {gb.is_resistance && (
                <div className="mt-3 text-[10px] text-rose-300">
                  🔴 Pertempuran Resistance — bonus ekstra untuk penyerang tergantung % resistance:
                  warga sendiri hingga +30%, sekutu hingga +15%.
                </div>
              )}

              <OrdersPanel gb={gb} countryNames={countryNames} countryFlags={countryFlags} />
            </div>
          )}

          {/* Order milik user login */}
          <div className="border-t border-slate-800/25 px-4 py-3">
            <div className="flex items-center gap-1.5 mb-2">
              <Target className="w-3 h-3 text-emerald-400" />
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                Order Negara &amp; MU Saya
              </span>
              <span className="text-[9px] text-slate-600 font-mono">
                {myOrders.length} order
                {myProfile
                  ? ` • ${shortId(myProfile.countryId)}${myProfile.muId ? ` / ${shortId(myProfile.muId)}` : ''}`
                  : ' • akun belum terhubung'}
              </span>
            </div>

            {myOrdersLoading && myOrders.length === 0 ? (
              <p className="text-[10px] text-slate-600 animate-pulse">Memuat order…</p>
            ) : myOrders.length === 0 ? (
              <p className="text-[10px] text-slate-600">
                {myProfile
                  ? 'Belum ada order dari negara atau MU kamu di pertempuran ini.'
                  : 'Akun belum terhubung — negara & MU kamu belum bisa dibaca.'}
              </p>
            ) : (
              <div className="space-y-1">
                {myOrders.map((o) => {
                  const target = o.muId
                    ? muNames[o.muId] || shortId(o.muId)
                    : countryNames[o.countryId] || shortId(o.countryId);
                  const flag = o.countryId ? flagEmoji(countryFlags[o.countryId]) : '';
                  const supported = o.supportedCountryId
                    ? `${flagEmoji(countryFlags[o.supportedCountryId])} ${countryNames[o.supportedCountryId] || shortId(o.supportedCountryId)}`.trim()
                    : '';
                  return (
                    <div
                      key={o.id || `${o.side}-${o.muId || o.countryId}`}
                      className="flex items-center gap-2 rounded-md bg-[#0A0B10] border border-slate-800/50 px-2.5 py-1.5 text-[10px] font-mono"
                    >
                      <span className={`shrink-0 font-bold ${o.side === 'attacker' ? 'text-sky-400' : 'text-rose-400'}`}>
                        {o.side === 'attacker' ? '⚔️ Penyerang' : '🛡️ Bertahan'}
                      </span>
                      {flag && <span className="shrink-0 text-[9px]">{flag}</span>}
                      <span className="truncate min-w-0 text-slate-200">{target}</span>
                      {supported && (
                        <span
                          className="max-w-[110px] shrink-0 truncate text-[9px] text-slate-500"
                          title={`Order ${o.side} untuk ${supported}`}
                        >
                          → {supported}
                        </span>
                      )}
                      {o.muId && <span className="text-[8px] text-slate-600 shrink-0">MU</span>}
                      <span className="ml-auto shrink-0 text-sky-300 font-bold">{o.priority || '—'}</span>
                      <span className="shrink-0 text-slate-500">R{o.rank}</span>
                      <span className={`shrink-0 text-[8px] ${o.isActive ? 'text-emerald-400' : 'text-slate-600'}`}>
                        {o.isActive ? 'AKTIF' : 'MATI'}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Ranking damage user login */}
          <div className="border-t border-slate-800/25 px-4 py-3">
            <div className="flex items-center gap-1.5 mb-2">
              <Crosshair className="w-3 h-3 text-amber-400" />
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                Ranking Damage Saya
              </span>
              <span className="text-[9px] text-slate-600 font-mono">
                {myRanking.length} sisi • type user
              </span>
            </div>

            {myRankingLoading && myRanking.length === 0 ? (
              <p className="text-[10px] text-slate-600 animate-pulse">Memuat ranking…</p>
            ) : myRanking.length === 0 ? (
              <p className="text-[10px] text-slate-600">
                Belum masuk ranking damage attacker/defender di pertempuran ini.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {myRanking.map((r) => (
                  <div
                    key={r.side}
                    className={`flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-[10px] font-mono ${
                      r.side === 'attacker'
                        ? 'bg-sky-500/[0.05] border-sky-500/20'
                        : 'bg-rose-500/[0.05] border-rose-500/20'
                    }`}
                  >
                    <span className={`shrink-0 font-bold ${r.side === 'attacker' ? 'text-sky-400' : 'text-rose-400'}`}>
                      {r.side === 'attacker' ? '⚔️ Penyerang' : '🛡️ Bertahan'}
                    </span>
                    <span className="text-amber-300 font-bold shrink-0">
                      {r.rank > 0 ? `#${r.rank}` : '—'} / {r.total}
                    </span>
                    <span className="ml-auto shrink-0 text-slate-200 font-bold">
                      {formatNum(r.damage)} dmg
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <ContractDamagePanel
            summary={contractSummary}
            loading={contractLoading}
            mySide={mySide}
            muNames={muNames}
            baselineSince={baselineSince}
            battleActive={detail?.isActive !== false}
          />

          {/* Damage feed */}
          <div className="border-t border-slate-800/25 px-4 py-3">
            <div className="flex items-center gap-1.5 mb-2">
              <Crosshair className="w-3 h-3 text-slate-400" />
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                Pukulan Terakhir
              </span>
              <span className="text-[9px] text-slate-600 font-mono">{detail.lastHits.length} pukulan</span>
            </div>

            {detail.lastHits.length === 0 ? (
              <p className="text-[10px] text-slate-600">Belum ada pukulan tercatat di ronde ini.</p>
            ) : (
              <div className="max-h-44 overflow-y-auto divide-y divide-slate-800/30 rounded-lg bg-[#0A0B10] border border-slate-800/50">
                {detail.lastHits.map((h, idx) => (
                  <div key={`${h.hitAt}-${idx}`} className="grid grid-cols-12 gap-2 items-center px-3 py-1.5 text-[9.5px] font-mono">
                    <div className="col-span-2 text-slate-600">
                      {h.hitAt ? new Date(h.hitAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—'}
                    </div>
                    <div className={`col-span-2 font-bold ${h.side === 'attacker' ? 'text-sky-400' : 'text-rose-400'}`}>
                      {h.side === 'attacker' ? '⚔️' : '🛡️'}
                    </div>
                    <div className="col-span-3 truncate text-slate-300">
                      {muNames[h.mu] || shortId(h.mu)}
                    </div>
                    <div className="col-span-3 text-slate-500 truncate">{h.weaponCode || '—'}</div>
                    <div className={`col-span-2 text-right font-bold ${h.isCriticalHit ? 'text-amber-400' : h.isMissed ? 'text-slate-600' : h.side === 'attacker' ? 'text-sky-300' : 'text-rose-300'}`}>
                      {h.isMissed ? 'MISS' : h.isCriticalHit ? `★${formatNum(h.damages)}` : formatNum(h.damages)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      ) : null}
    </div>
  );
}

/* ── Bonus per sisi ───────────────────────────────────────────────── */
function hasNonTrivial(rows: BonusRow[], key: keyof BonusRow): boolean {
  return rows.some((r) => {
    const v = r[key];
    return typeof v === 'string' && v !== '' && v !== '-' && v !== 'n.v.t.';
  });
}

function cellCls(v: string): string {
  if (v === 'n.v.t.' || v === '-') return 'text-slate-600';
  if (v && v.includes('?')) return 'text-slate-500 italic';
  if (v && v.includes('%')) return 'text-sky-300';
  return '';
}

function rngCls(v: string): string {
  if (!v || v === '-') return 'text-slate-600';
  if (v.includes('?')) return 'text-slate-500 italic';
  return 'text-amber-400';
}

function BonusTable({ rows, upgradeLabel }: { rows: BonusRow[]; upgradeLabel: string }) {
  if (!rows || rows.length === 0) return null;

  // Translate Dutch group names from API
  const GROUP_TRANSLATE: Record<string, string> = {
    'Eigen burgers': 'Warga',
    'Bondgenoten': 'Aliansi',
    'Pact landen': 'Pakta',
    'Overige': 'Lainnya',
  };
  const translateGroup = (g: string) => GROUP_TRANSLATE[g] ?? g;
  const show = {
    home: hasNonTrivial(rows, 'home'),
    enemy: hasNonTrivial(rows, 'enemy'),
    pact: hasNonTrivial(rows, 'pact'),
    alliance: hasNonTrivial(rows, 'alliance'),
    order: hasNonTrivial(rows, 'order'),
    upgrade: hasNonTrivial(rows, 'upgrade'),
  };
  return (
    <table className="w-full text-left text-[10px] border-collapse">
      <thead>
        <tr className="text-slate-500 border-b border-slate-800/25">
          <th className="py-1 pr-2 font-semibold whitespace-nowrap">Grup</th>
          {show.home && (
            <th className="py-1 pr-2 font-semibold whitespace-nowrap" title="10% warga sendiri">Warga</th>
          )}
          {show.enemy && (
            <th className="py-1 pr-2 font-semibold whitespace-nowrap" title="1-10% musuh bebuyutan">Musuh</th>
          )}
          {show.pact && (
            <th className="py-1 pr-2 font-semibold whitespace-nowrap" title="1-10% pakta pertahanan">Pakta</th>
          )}
          {show.alliance && (
            <th className="py-1 pr-2 font-semibold whitespace-nowrap" title="10% aliansi">Aliansi</th>
          )}
          {show.order && (
            <th className="py-1 pr-2 font-semibold whitespace-nowrap" title="5-15% land-order">Order</th>
          )}
          <th className="py-1 pr-2 font-semibold whitespace-nowrap" title="5-15% MU-order (tidak semua)">MU-ord*</th>
          <th className="py-1 pr-2 font-semibold whitespace-nowrap" title="5-20% MU-HQ (tidak semua 20%)">MU-HQ*</th>
          {show.upgrade && (
            <th className="py-1 pr-2 font-semibold whitespace-nowrap" title={`${upgradeLabel} (harus aktif)`}>
              {upgradeLabel}**
            </th>
          )}
          <th className="py-1 text-right font-semibold whitespace-nowrap">Maks</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-slate-800/25 last:border-0">
            <td className="py-1 pr-2 text-slate-300 max-w-[76px] overflow-hidden text-ellipsis whitespace-nowrap">
              {translateGroup(r.group)}
            </td>
            {show.home && <td className={`py-1 pr-2 whitespace-nowrap ${cellCls(r.home)}`}>{r.home === 'n.v.t.' ? 'N/A' : r.home}</td>}
            {show.enemy && <td className={`py-1 pr-2 whitespace-nowrap ${cellCls(r.enemy)}`}>{r.enemy === 'n.v.t.' ? 'N/A' : r.enemy}</td>}
            {show.pact && <td className={`py-1 pr-2 whitespace-nowrap ${cellCls(r.pact)}`}>{r.pact === 'n.v.t.' ? 'N/A' : r.pact}</td>}
            {show.alliance && <td className={`py-1 pr-2 whitespace-nowrap ${cellCls(r.alliance)}`}>{r.alliance === 'n.v.t.' ? 'N/A' : r.alliance}</td>}
            {show.order && <td className={`py-1 pr-2 whitespace-nowrap ${rngCls(r.order)}`}>{r.order}</td>}
            <td className={`py-1 pr-2 whitespace-nowrap ${rngCls(r.mu_order)}`}>{r.mu_order}</td>
            <td className={`py-1 pr-2 whitespace-nowrap ${rngCls(r.mu_hq)}`}>{r.mu_hq}</td>
            {show.upgrade && <td className={`py-1 pr-2 whitespace-nowrap ${cellCls(r.upgrade)}`}>{r.upgrade}</td>}
            <td className="py-1 text-right font-bold whitespace-nowrap text-sky-400">~{r.max_est}%</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function SideBonusPanel({
  sideLabel,
  upgradePct,
  upgradeName,
  orderCost,
  bonusRows,
  linkedToCap,
  upgradesFetched,
}: {
  sideLabel: React.ReactNode;
  upgradePct: number;
  upgradeName: string;
  orderCost: number;
  bonusRows: BonusRow[];
  linkedToCap?: boolean;
  upgradesFetched?: boolean;
}) {
  return (
    <div className="bg-[#0A0B10] border border-slate-800/50 rounded-lg p-3">
      <div className="text-[10px] font-bold mb-1.5">{sideLabel}</div>
      {upgradesFetched && linkedToCap === false && (
        <div className="text-[10px] font-bold text-rose-400 mb-1">⚠️ Tidak terhubung ke ibu kota: -25% damage</div>
      )}
      {upgradePct > 0 ? (
        <div className="text-[10px] font-mono text-emerald-400 mb-1">{upgradeName}: +{upgradePct}% aktif</div>
      ) : upgradesFetched ? (
        <div className="text-[10px] font-mono text-slate-500 mb-1">{upgradeName}: tidak aktif</div>
      ) : null}
      {orderCost > 0 && (
        <div className="text-[10px] font-mono text-slate-400 mb-1">Biaya Order: {formatNum(orderCost)} kertas</div>
      )}
      <BonusTable rows={bonusRows} upgradeLabel={upgradeName} />
    </div>
  );
}

/* ── Land-orders ──────────────────────────────────────────────────── */
function OrdersPanel({
  gb,
  countryNames,
  countryFlags,
}: {
  gb: GevechtenBattle;
  countryNames: Record<string, string>;
  countryFlags: Record<string, string>;
}) {
  const attDetails = gb.attacker?.order_details || [];
  const defDetails = gb.defender?.order_details || [];
  if (!attDetails.length && !defDetails.length) return null;
  const total = attDetails.length + defDetails.length;

  const orderLine = (d: { country_id: string; priority: string }, cls: string, emoji: string) => {
    const name = countryNames[d.country_id] || shortId(d.country_id);
    const flag = flagEmoji(countryFlags[d.country_id]);
    const pct = d.priority && d.priority !== '-' && d.priority !== '5-15%' ? d.priority : '5-15%';
    return (
      <span key={d.country_id} className={`flex items-center gap-1.5 text-[10px] font-mono ${cls}`}>
        <span className="shrink-0">{emoji}</span>
        {flag && <span className="shrink-0">{flag}</span>}
        <span className="truncate min-w-0">{name}</span>
        <span className="ml-auto shrink-0 font-bold">{pct}</span>
      </span>
    );
  };

  return (
    <div className="mt-3">
      <details className="group">
        <summary className="cursor-pointer text-[10px] font-bold text-slate-400 uppercase tracking-wider hover:text-slate-200 select-none">
          Land-orders ({total}) <span className="text-slate-600">▾</span>
        </summary>
        <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1">
          <div className="flex flex-col gap-1">
            {defDetails.map((d) => orderLine(d, 'text-rose-400', '🛡️'))}
          </div>
          <div className="flex flex-col gap-1">
            {attDetails.map((d) => orderLine(d, 'text-sky-400', '⚔️'))}
          </div>
        </div>
      </details>
    </div>
  );
}

/* ── Panel pakta pertahanan maatikan dulu
function PactsPanel({ pacts, loading }: { pacts: PactEvent[]; loading: boolean }) {
  return (
    <div className="bg-[#0C0D13] border border-slate-800/50 rounded-xl p-4">
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <div className="flex items-center gap-1.5">
          <Shield className="w-3.5 h-3.5 text-emerald-400" />
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Pakta Pertahanan Indonesia</span>
        </div>
        <span className="text-[9px] text-slate-600 font-mono">{pacts.length} peristiwa</span>
      </div>

      {loading && pacts.length === 0 ? (
        <p className="text-[10px] text-slate-600 animate-pulse">Memuat pakta…</p>
      ) : pacts.length === 0 ? (
        <p className="text-[10px] text-slate-600">Belum ada peristiwa pakta pertahanan yang tercatat.</p>
      ) : (
        <div className="max-h-52 overflow-y-auto divide-y divide-slate-800/30">
          {pacts.map((p) => (
            <div key={p.eventId} className="flex items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <div className="text-[10px] font-bold text-slate-300 truncate">
                  {p.type === 'defensivePactFormed' ? (
                    <span className="text-emerald-400">🤝 Pakta terbentuk</span>
                  ) : (
                    <span className="text-rose-400">💔 Pakta berakhir</span>
                  )}
                  <span className="text-slate-500 font-normal"> dengan {p.countryNames.join(', ')}</span>
                </div>
                <div className="text-[9px] text-slate-600 font-mono mt-0.5">
                  {p.createdAt ? new Date(p.createdAt).toLocaleString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}
                </div>
              </div>
              <ChevronRight className="w-3 h-3 text-slate-700 shrink-0" />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
*/