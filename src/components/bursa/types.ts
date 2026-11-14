export interface BursaRow {
  item: string;
  name: string;
  price: number;
  changeValue: number;
  change: string;
  change24h: number | null;
  change7d: number | null;
  changeByRange: {
    all: number;
    '24h': number | null;
    '7d': number | null;
    '30d': number | null;
    '90d': number | null;
  };
  volumeValue: number;
  volume: unknown;
  points?: number[];
  topBuy?: string;
  topSell?: string;
  offerText?: string | null;
  signal?: 'buy' | 'sell' | 'hold';
  signalReason?: string;
  marginPercent?: number | null;
  fairValue?: number | null;
  bestBid: number | null;
  bestOffer: number | null;
  /** Likuiditas 0–100: 50% turnover 24j, 30% kedalaman book, 20% spread. */
  liquidityScore: number;
  turnover24h: number;
  depthValue: number;
  spreadPct: number | null;
  bidVolume: number;
  offerVolume: number;
  imbalanceRatio: number;
  buyOrderCount: number;
  buyQty: number;
  buyValue: number;
  sellOrderCount: number;
  sellQty: number;
  sellValue: number;
}
