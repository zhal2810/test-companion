// functions/api/_shared/marketActivity.ts
import { getTableCreds, sbRpc, sbSelect } from './supabase';
import { batchGetUsers } from './batchUsers';

export interface MarketActivityUser {
  userId: string;
  username: string;
  avatarUrl: string;
  source: 'personal' | 'mu' | 'country';
  country: string;
  mu: string;
  money: number;
  quantity: number;
  txCount: number;
  avgPrice: number;
}

export interface MarketActivityData {
  range: '24h' | '7d';
  lastUpdated: string | null;
  totals: {
    money: number;
    quantity: number;
    txCount: number;
    uniqueBuyers: number;
    uniqueSellers: number;
  };
  topBuyers: MarketActivityUser[];
  topSellers: MarketActivityUser[];
}

export async function getMarketActivityData(env: any, range: '24h' | '7d'): Promise<MarketActivityData | null> {
  const hours = range === '7d' ? 168 : 24;
  const creds = getTableCreds(env || {}, 'item_turnover_users');
  if (!creds) return null;

  const raw: any = await sbRpc(creds, 'market_activity', { p_hours: hours });
  const totalsRaw = raw?.totals || {};
  const topBuyersRaw: any[] = Array.isArray(raw?.topBuyers) ? raw.topBuyers : [];
  const topSellersRaw: any[] = Array.isArray(raw?.topSellers) ? raw.topSellers : [];

  const userIds = [
    ...new Set(
      [...topBuyersRaw, ...topSellersRaw]
        .map((u) => String(u?.userId || ''))
        .filter(Boolean),
    ),
  ];
  const usersInfo = userIds.length ? await batchGetUsers(userIds, 10000, creds).catch(() => new Map()) : new Map();

  const countryCreds = getTableCreds(env || {}, 'countries');
  const countryIds = [
    ...new Set(
      [
        ...[...usersInfo.values()].map((u: any) => String(u?.country || '')),
        ...topBuyersRaw.map((u: any) => String(u?.countryId || '')),
        ...topSellersRaw.map((u: any) => String(u?.countryId || '')),
      ].filter(Boolean),
    ),
  ];
  const countries = new Map<string, string>();
  if (countryCreds && countryIds.length) {
    try {
      const rows: any[] = await sbSelect(
        countryCreds,
        'countries',
        `country_id=in.(${countryIds.join(',')})&select=country_id,name,code`,
      );
      for (const row of rows || []) {
        const id = String(row?.country_id || '');
        if (!id) continue;
        const label = row.code ? String(row.code).toUpperCase() : String(row.name || '');
        countries.set(id, label);
      }
    } catch {}
  }

  const formatUser = (u: any): MarketActivityUser => {
    const userId = String(u?.userId || '');
    const info = usersInfo.get(userId);
    const money = Number(u?.money) || 0;
    const quantity = Number(u?.quantity) || 0;
    const muMoney = Number(u?.muMoney) || 0;
    const countryMoney = Number(u?.countryMoney) || 0;
    const countryId = String(u?.countryId || info?.country || '');
    const source: 'personal' | 'mu' | 'country' = muMoney > 0 && muMoney >= countryMoney
      ? 'mu'
      : countryMoney > 0
        ? 'country'
        : 'personal';
    return {
      userId,
      username: info?.username || userId.slice(0, 8),
      avatarUrl: info?.avatarUrl || '',
      source,
      country: source === 'country' ? (countries.get(countryId) || countryId) : '',
      mu: source === 'mu' ? '(mu)' : '',
      money,
      quantity,
      txCount: Number(u?.txCount) || 0,
      avgPrice: quantity > 0 ? money / quantity : 0,
    };
  };

  return {
    range,
    lastUpdated: raw?.lastUpdated || null,
    totals: {
      money: Number(totalsRaw.money) || 0,
      quantity: Number(totalsRaw.quantity) || 0,
      txCount: Number(totalsRaw.txCount) || 0,
      uniqueBuyers: Number(totalsRaw.uniqueBuyers) || 0,
      uniqueSellers: Number(totalsRaw.uniqueSellers) || 0,
    },
    topBuyers: topBuyersRaw.map(formatUser),
    topSellers: topSellersRaw.map(formatUser),
  };
}
