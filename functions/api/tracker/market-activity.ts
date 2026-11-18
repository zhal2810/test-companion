import { getTableCreds, sbSelect } from '../_shared/supabase';
import { batchGetUsers } from '../_shared/batchUsers';

const ALLOWED_ORIGINS = [
  'https://test-companion.pages.dev',
  'http://localhost:5173',
  'http://localhost:3000',
];

function getCorsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') || '';
  const allowOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-API-Key',
  };
}

export const onRequestOptions: PagesFunction = async ({ request }) =>
  new Response(null, { status: 204, headers: getCorsHeaders(request) });

export const onRequestGet: PagesFunction = async (context) => {
  const { request } = context;
  const headers = getCorsHeaders(request);
  const url = new URL(request.url);
  const range = url.searchParams.get('range') === '7d' ? '7d' : '24h';
  const hours = range === '7d' ? 168 : 24;

  const creds = getTableCreds((context as any)?.env || {}, 'item_turnover_users');
  if (!creds) {
    return Response.json({ success: false, error: 'Database creds missing' }, { status: 500, headers });
  }

  try {
    const fromIso = new Date(Date.now() - hours * 3600 * 1000).toISOString();
    
    // Tarik agregat user dari DB
    const rows: any[] = await sbSelect(
      creds,
      'item_turnover_users',
      `bucket_start=gte.${fromIso}&select=user_id,buy_money,buy_quantity,buy_tx_count,sell_money,sell_quantity,sell_tx_count,updated_at`,
    ).catch(() => []);

    const buyersMap = new Map<string, { userId: string; money: number; qty: number; tx: number }>();
    const sellersMap = new Map<string, { userId: string; money: number; qty: number; tx: number }>();
    let totalMoney = 0;
    let totalQty = 0;
    let totalTx = 0;
    let lastUpdatedMs = 0;

    for (const r of rows) {
      const updated = Date.parse(String(r.updated_at || ''));
      if (Number.isFinite(updated) && updated > lastUpdatedMs) lastUpdatedMs = updated;

      const uId = String(r.user_id || '');
      if (!uId) continue;

      const bM = Number(r.buy_money) || 0;
      const bQ = Number(r.buy_quantity) || 0;
      const bT = Number(r.buy_tx_count) || 0;

      const sM = Number(r.sell_money) || 0;
      const sQ = Number(r.sell_quantity) || 0;
      const sT = Number(r.sell_tx_count) || 0;

      totalMoney += bM;
      totalQty += bQ;
      totalTx += bT;

      if (bM > 0 || bQ > 0) {
        const b = buyersMap.get(uId) || { userId: uId, money: 0, qty: 0, tx: 0 };
        b.money += bM; b.qty += bQ; b.tx += bT;
        buyersMap.set(uId, b);
      }

      if (sM > 0 || sQ > 0) {
        const s = sellersMap.get(uId) || { userId: uId, money: 0, qty: 0, tx: 0 };
        s.money += sM; s.qty += sQ; s.tx += sT;
        sellersMap.set(uId, s);
      }
    }

    const topBuyersRaw = [...buyersMap.values()].sort((a, b) => b.money - a.money).slice(0, 10);
    const topSellersRaw = [...sellersMap.values()].sort((a, b) => b.money - a.money).slice(0, 10);

    const userIds = [...new Set([...topBuyersRaw.map((u) => u.userId), ...topSellersRaw.map((u) => u.userId)])];
    const usersInfo = userIds.length ? await batchGetUsers(userIds).catch(() => new Map()) : new Map();

    const formatUser = (u: any) => {
      const info = usersInfo.get(u.userId);
      return {
        userId: u.userId,
        username: info?.username || u.userId.slice(0, 8),
        avatarUrl: info?.avatarUrl || '',
        money: u.money,
        quantity: u.qty,
        txCount: u.tx,
        avgPrice: u.qty > 0 ? u.money / u.qty : 0,
      };
    };

    return Response.json(
      {
        success: true,
        data: {
          range,
          lastUpdated: lastUpdatedMs ? new Date(lastUpdatedMs).toISOString() : null,
          totals: {
            money: totalMoney,
            quantity: totalQty,
            txCount: totalTx,
            uniqueBuyers: buyersMap.size,
            uniqueSellers: sellersMap.size,
          },
          topBuyers: topBuyersRaw.map(formatUser),
          topSellers: topSellersRaw.map(formatUser),
        },
      },
      { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60', ...headers } },
    );
  } catch (err: any) {
    console.error('[Market Activity Error]', err);
    return Response.json({ success: false, error: err?.message || 'Gagal memuat aktivitas pasar' }, { status: 502, headers });
  }
};
