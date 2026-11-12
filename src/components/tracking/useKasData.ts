import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchWarera } from '../../api/apiClient';
import { getStateWageTax } from '../../api/trackerApi';
import { logger } from '../../core/logger';
import { groupWarItemsByRegion, isoWeekKey, shiftWeek } from './helpers';
import type { DonationData, KasBreakdown, KasWeek, PnlData, StateCosts, TaxData } from './types';

interface UseKasDataParams {
  countryId: string;
  weekStart: string;
  donation: DonationData | null;
  tax: TaxData | null;
  pnl: PnlData | null;
  costs: StateCosts | null;
}

export function useKasData({ countryId, weekStart, donation, tax, pnl, costs }: UseKasDataParams) {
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
      try {
        const result = await getStateWageTax<unknown>(countryId);
        if (result.success) {
          setWageTaxData(result.data);
        } else {
          logger.warn('API_REQUEST', 'load state wage tax failed', result.details);
        }
      } catch (error) {
        logger.error('SYS_ERROR', 'failed loading state wage tax', error);
      }

      const res = await fetchWarera('inventoryAccount.getInventoryAccounts', { ownerId: countryId });
      if (kasRunRef.current !== runId) return;
      if (res.success && Array.isArray(res.data)) {
        setKasWeeks(res.data as KasWeek[]);
      } else if (!res.success) {
        logger.warn('API_REQUEST', 'load state inventory accounts failed', res.error);
      }
    } catch (error) {
      logger.warn('SYS_ERROR', 'state kas requires game login; section left empty', error);
    } finally {
      if (kasRunRef.current === runId) setKasLoading(false);
    }
  }, [countryId]);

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
      } catch (error) {
        logger.warn('SYS_ERROR', 'failed loading regions development breakdown', error);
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

    const wDays = Math.max(1, Number(wageTaxData?.coverage?.daysCollected) || 1);
    const pDays = daysSince(pnl?.from);

    const income: { label: string; value: number; ready: boolean }[] = [
      { label: 'Regions Development', value: (kasBreakdown?.estimatePerDay || 0) * kasCredits, ready: !!kasBreakdown },
      { label: 'Transfer to Country', value: Number(kasWeek?.incomes?.transferToCountry) || 0, ready: !!kasWeek?.incomes?.transferToCountry },
      { label: 'Foreign Citizen Work', value: Number(wageTaxData?.foreignCitizenWork?.estimate) || 0, ready: !!wageTaxData },
      { label: 'Donation', value: Number(donation?.week?.total) || 0, ready: !!donation },
      { label: 'Income Taxes', value: Number(wageTaxData?.incomeTaxes?.estimate) || 0, ready: !!wageTaxData },
      { label: 'Market Taxes', value: Number(tax?.aggregate?.totalTax) || 0, ready: !!tax },
      { label: 'Manager Taxes', value: Number(wageTaxData?.managerIncomeTaxes?.estimate) || 0, ready: !!wageTaxData },
      { label: 'Mercenary Contract Auction', value: Number(kasWeek?.incomes?.mercenaryContractAuction) || 0, ready: !!kasWeek?.incomes?.mercenaryContractAuction },
      { label: 'Battle Bounty', value: Number(kasWeek?.incomes?.battleBounty) || 0, ready: !!kasWeek?.incomes?.battleBounty },
      { label: 'Trading Market', value: Number(pnl?.totalSell) || 0, ready: !!pnl },
    ];

    const spending: { label: string; value: number; ready: boolean }[] = [
      { label: 'Government Wage', value: (Number(costs?.government?.total) || 0) * kasCredits, ready: !!costs },
      { label: 'Transfer to Country', value: Number(kasWeek?.spending?.transferToCountry) || 0, ready: !!kasWeek?.spending?.transferToCountry },
      { label: 'Battle Bounty', value: Number(kasWeek?.spending?.battleBounty) || 0, ready: !!kasWeek?.spending?.battleBounty },
      { label: 'Mercenary Contract Auction', value: Number(kasWeek?.spending?.mercenaryContractAuction) || 0, ready: !!kasWeek?.spending?.mercenaryContractAuction },
      { label: 'Merc. Contract Cancellation', value: Number(kasWeek?.spending?.mercenaryContractCancellationPenalty) || 0, ready: !!kasWeek?.spending?.mercenaryContractCancellationPenalty },
      { label: 'Trading Market', value: Number(pnl?.totalBuy) || 0, ready: !!pnl },
    ];

    const incomeTotal = income.reduce((a, r) => a + (r.ready ? r.value : 0), 0);
    const spendTotal = spending.reduce((a, r) => a + (r.ready ? r.value : 0), 0);
    const hasAny = income.some((r) => r.ready) || spending.some((r) => r.ready);
    return { income, spending, incomeTotal, spendTotal, balance: incomeTotal - spendTotal, hasAny };
  }, [kasBreakdown, wageTaxData, donation, tax, pnl, costs, kasWeek, kasCredits]);

  const warCompactRows = useMemo(() => {
    if (!costs?.war?.weeks?.length) return [];
    return costs.war.weeks.map((w) => {
      const groupedDays = w.days.map((d) => ({
        ...d,
        grouped: groupWarItemsByRegion({ days: [d] }),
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
  const kasDevPerDay = kasWeek ? (Number(kasWeek.incomes?.regionsDevelopment) || 0) / kasCredits : 0;

  return {
    kasWeeks,
    kasLoading,
    kasError,
    kasBreakdown,
    wageTaxData,
    loadKas,
    kasWeek,
    kasPrevWeek,
    kasIncomeTotal,
    kasSpendTotal,
    kasCredits,
    kasDaily,
    warCompactRows,
    kasIncomeRows,
    kasSpendRows,
    kasDevPerDay,
  };
}
