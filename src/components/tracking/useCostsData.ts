import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getBattleOrders,
  getStateCosts,
  ingestBounty,
  ingestMercenary,
} from '../../api/trackerApi';
import { logger } from '../../core/logger';
import { DAY_ID, MAX_POLLS, MONTH_ID, formatFullMoney } from './helpers';
import type { BattleOrder, StateCosts } from './types';

export function useCostsData(countryId: string) {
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

  const fetchCostsPage = useCallback(
    async (cursor: string | null, cid: string, force = false) => {
      const result = await getStateCosts<StateCosts>(cid, {
        from: '2026-10-01',
        cursor,
        pages: 15,
        force,
      });
      if (!result.success) throw new Error(result.error);
      return result.data;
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
            rounds += 1;
            if (data.ingest.done || !data.ingest.nextCursor || rounds >= MAX_POLLS) {
              setCostsIngesting(false);
              return;
            }
            setCostsIngesting(true);
            cursor = data.ingest.nextCursor;
          }
        } catch (error) {
          if (costsPollRef.current === runId) {
            const message = error instanceof Error ? error.message : 'Terjadi kesalahan';
            logger.error('SYS_ERROR', 'failed polling state costs', error);
            setCostsError(message);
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

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const result = await getBattleOrders<{ orders?: BattleOrder[] }>(countryId);
        if (!result.success) {
          logger.warn('API_REQUEST', 'load battle orders failed', result.details);
        } else if (!cancelled && Array.isArray(result.data.orders)) {
          setBattleOrders(result.data.orders);
        }
      } catch (error) {
        logger.error('SYS_ERROR', 'failed loading battle orders', error);
      }
      try {
        const result = await ingestBounty<unknown>(countryId);
        if (!result.success) {
          logger.warn('API_REQUEST', 'bounty ingest failed', result.details);
        }
      } catch (error) {
        logger.error('SYS_ERROR', 'failed ingesting bounty', error);
      }
      try {
        const result = await ingestMercenary<unknown>(countryId, 8);
        if (!result.success) {
          logger.warn('API_REQUEST', 'mercenary ingest failed', result.details);
        }
      } catch (error) {
        logger.error('SYS_ERROR', 'failed ingesting mercenary contracts', error);
      }
      if (!cancelled) {
        startCostsPoll(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [countryId, startCostsPoll]);

  return {
    costs,
    costsLoading,
    costsError,
    costsIngesting,
    battleOrders,
    spendDays,
    openDay,
    setOpenDay,
    openWeek,
    setOpenWeek,
    warOpenWeek,
    setWarOpenWeek,
    warOpenDay,
    setWarOpenDay,
    oilOpen,
    setOilOpen,
    startCostsPoll,
  };
}
