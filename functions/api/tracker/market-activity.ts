import { getTableCreds, sbRpc } from '../_shared/supabase';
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

    const formatUser = (u: any) => {
      const userId = String(u?.userId || '');
      const info = usersInfo.get(userId);
      const money = Number(u?.money) || 0;
      const quantity = Number(u?.quantity) || 0;
      return {
        userId,
        username: info?.username || userId.slice(0, 8),
        avatarUrl: info?.avatarUrl || '',
        country: info?.country || '',
        mu: '',
        money,
        quantity,
        txCount: Number(u?.txCount) || 0,
        avgPrice: quantity > 0 ? money / quantity : 0,
      };
    };

    return Response.json(
      {
        success: true,
        data: {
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
        },
      },
      { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60', ...headers } },
    );
  } catch (err: any) {
    console.error('[Market Activity Error]', err);
    return Response.json({ success: false, error: err?.message || 'Gagal memuat aktivitas pasar' }, { status: 502, headers });
  }
};
