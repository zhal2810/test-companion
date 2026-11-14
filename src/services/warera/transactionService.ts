/**
 * Service domain untuk transaksi.
 * Normalisasi bentuk respons (array vs `{ items, nextCursor }`) dilakukan
 * di sini supaya komponen tidak perlu tahu bentuk mentah API.
 */
import { wareraClient } from './client';
import type { WareraResult } from './types';

export interface WareraTransaction {
  _id?: string;
  id?: string;
  type?: string;
  itemCode?: string;
  code?: string;
  quantity?: number;
  money?: number;
  price?: number;
  createdAt?: string;
  [key: string]: any;
}

export interface TransactionPage {
  rows: WareraTransaction[];
  nextCursor: string | null;
}

export interface TransactionQuery {
  userId: string;
  limit?: number;
  cursor?: string;
}

export async function getPaginatedTransactions(
  query: TransactionQuery,
  token: string | null = null,
): Promise<WareraResult<TransactionPage>> {
  const res = await wareraClient.query<any>(
    'transaction.getPaginatedTransactions',
    {
      userId: query.userId,
      limit: query.limit ?? 100,
      cursor: query.cursor,
    },
    token,
  );

  if (!res.success) {
    return { success: false, error: res.error, data: { rows: [], nextCursor: null } };
  }

  const raw = res.data;
  const rows: WareraTransaction[] = Array.isArray(raw)
    ? raw
    : Array.isArray(raw?.items)
      ? raw.items
      : [];
  const nextCursor: string | null = raw?.nextCursor ?? null;

  return { success: true, error: null, data: { rows, nextCursor } };
}

/**
 * Order terbuka (antrian) milik owner: user, MU, negara, atau partai.
 * Prosedur: `tradingOrder.getPublicOrdersByOwner` dengan input `userId`.
 * Bentuk respons disamakan dengan endpoint tracker (`buys`, `sells`, total).
 */
export interface PublicTradingOrder {
  id: string;
  itemCode: string;
  quantity: number;
  price: number;
  total: number;
  side: 'buy' | 'sell';
  at: string | null;
  mu: string;
  country: string;
  user: string;
}

export interface PublicTradingOrders {
  userId: string;
  buys: PublicTradingOrder[];
  sells: PublicTradingOrder[];
  buyTotal: number;
  sellTotal: number;
  count: number;
}

function mapPublicOrder(o: any, side: 'buy' | 'sell'): PublicTradingOrder {
  const quantity = Number(o?.quantity) || 0;
  const price = Number(o?.price) || 0;
  return {
    id: String(o?._id || o?.id || ''),
    itemCode: String(o?.itemCode || ''),
    quantity,
    price,
    total: quantity * price,
    side,
    at: o?.offerAt || null,
    mu: String(o?.mu || ''),
    country: String(o?.country || ''),
    user: String(o?.user || ''),
  };
}

export async function getPublicOrdersByOwner(
  userId: string,
  token: string | null = null,
): Promise<WareraResult<PublicTradingOrders>> {
  const res = await wareraClient.query<any>(
    'tradingOrder.getPublicOrdersByOwner',
    { userId },
    token,
  );

  if (!res.success) {
    // Fallback ke endpoint tracker (community API) bila proxy resmi menolak.
    const fallback = await fetchTrackerUserOrders(userId);
    if (fallback) return fallback;
    return { success: false, error: res.error, data: null };
  }

  const raw = res.data || {};
  const buys = (Array.isArray(raw.buyOrders) ? raw.buyOrders : []).map((o: any) =>
    mapPublicOrder(o, 'buy'),
  );
  const sells = (Array.isArray(raw.sellOrders) ? raw.sellOrders : []).map((o: any) =>
    mapPublicOrder(o, 'sell'),
  );
  const sum = (list: PublicTradingOrder[]) => list.reduce((s, x) => s + x.total, 0);

  return {
    success: true,
    error: null,
    data: {
      userId,
      buys,
      sells,
      buyTotal: Number(raw.totalBuyMoneyInvested) || sum(buys),
      sellTotal: Number(raw.totalSellMoneyExpected) || sum(sells),
      count: buys.length + sells.length,
    },
  };
}

async function fetchTrackerUserOrders(
  userId: string,
): Promise<WareraResult<PublicTradingOrders> | null> {
  try {
    const res = await fetch(
      `/api/tracker/user-orders?userId=${encodeURIComponent(userId)}`,
    );
    if (!res.ok) return null;
    const json: any = await res.json();
    const data = json?.data ?? json;
    if (!data) return null;
    const buys = (Array.isArray(data.buys) ? data.buys : []).map((o: any) =>
      mapPublicOrder(o, 'buy'),
    );
    const sells = (Array.isArray(data.sells) ? data.sells : []).map((o: any) =>
      mapPublicOrder(o, 'sell'),
    );
    const sum = (list: PublicTradingOrder[]) => list.reduce((s, x) => s + x.total, 0);
    return {
      success: true,
      error: null,
      data: {
        userId,
        buys,
        sells,
        buyTotal: Number(data.buyTotal) || sum(buys),
        sellTotal: Number(data.sellTotal) || sum(sells),
        count: buys.length + sells.length,
      },
    };
  } catch {
    return null;
  }
}