import type { Dispatch, SetStateAction } from 'react';
import type { useTradingData } from './useTradingData';
import type { useCostsData } from './useCostsData';
import type { useKasData } from './useKasData';

type TradingData = ReturnType<typeof useTradingData>;
type CostsData = ReturnType<typeof useCostsData>;
type KasData = ReturnType<typeof useKasData>;

export type TrackingTab = 'rincian' | 'income' | 'spending';

export interface TrackingViewModel extends TradingData, CostsData, KasData {
  countryId: string;
  weekStart: string;
  setWeekStart: Dispatch<SetStateAction<string>>;
  isCurrentWeek: boolean;
  sub: TrackingTab;
  setSub: Dispatch<SetStateAction<TrackingTab>>;
  show: (tab: string) => string;
  refreshAll: () => void;
}
