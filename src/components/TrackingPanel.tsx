import React, { useState } from 'react';
import { DEFAULT_COUNTRY_ID, mondayOf } from './tracking/helpers';
import { useTradingData } from './tracking/useTradingData';
import { useCostsData } from './tracking/useCostsData';
import { useKasData } from './tracking/useKasData';
import TrackingView from './tracking/TrackingView';
import type { TrackingViewModel } from './tracking/viewModel';

export default function TrackingPanel({ countryId: propCountryId = DEFAULT_COUNTRY_ID }: { countryId?: string }) {
  const [countryId] = useState(propCountryId);
  const [weekStart, setWeekStart] = useState(() => mondayOf(new Date()));
  const isCurrentWeek = weekStart === mondayOf(new Date());
  const [sub, setSub] = useState<'rincian' | 'income' | 'spending'>('rincian');
  const show = (tab: string) => `${sub === tab ? 'block tab-enter' : 'hidden'} lg:block`;

  const trading = useTradingData(countryId, weekStart);
  const costsData = useCostsData(countryId);
  const kasData = useKasData({
    countryId,
    weekStart,
    donation: trading.donation,
    tax: trading.tax,
    pnl: trading.pnl,
    costs: costsData.costs,
  });

  const refreshAll = () => {
    kasData.loadKas();
    trading.loadDonations(true);
    trading.loadPnl(true);
    costsData.startCostsPoll(true);
    trading.refreshTax();
  };

  const model: TrackingViewModel = {
    ...trading,
    ...costsData,
    ...kasData,
    countryId,
    weekStart,
    setWeekStart,
    isCurrentWeek,
    sub,
    setSub,
    show,
    refreshAll,
  };

  return <TrackingView model={model} />;
}
