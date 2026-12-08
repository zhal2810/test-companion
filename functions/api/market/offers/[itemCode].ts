// functions/api/market/offers/[itemCode].ts
//
// Production Cloudflare Pages Function:
// GET /api/market/offers/:itemCode?limit=500
//
// Returns REALIZED item-market transactions (not pending orders) for an item,
// enriched with the buyer's username + avatar. Uses
// transaction.getPaginatedTransactions (filtered by itemCode + 'itemMarket').
// Filter 'trading' terbukti mengembalikan kosong untuk endpoint ini.
// Sumber data: API komunitas warera.realmarijn.nl (satu-satunya).
import { callCommunity } from '../../_shared/community';
import { batchGetUsers } from '../../_shared/batchUsers';

const ALLOWED_ORIGINS = [
  'https://www.warera-companion.web.id',
  'http://localhost:5173',
  'http://localhost:3000',
];

function cors(request: Request): Headers {
  const origin = request.headers.get('origin') || '';
  const allowed = ALLOWED_ORIGINS.includes(origin)
    ? origin
    : 'https://www.warera-companion.web.id';

  return new Headers({
    'Access-Control-Allow-Origin': allowed,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key',
    'Cache-Control': 'public, max-age=5, s-maxage=5',
    'Content-Type': 'application/json; charset=utf-8',
  });
}

type UserInfo = {
  username: string;
  avatarUrl: string;
};

const userCache = new Map<string, UserInfo>();

async function resolveUsername(userId: string): Promise<UserInfo> {
  if (!userId) {
    return { username: 'Unknown', avatarUrl: '' };
  }

  const cached = userCache.get(userId);
  if (cached) return cached;

  try {
    const json = await callCommunity('user.getUserLite', { userId }, 4000);
    const user = json?.result?.data;

    if (user?.username) {
      const info = {
        username: String(user.username),
        avatarUrl: user.avatarUrl ? String(user.avatarUrl) : '',
      };

      userCache.set(userId, info);
      return info;
    }
  } catch {
    // Enrichment opsional: user gagal -> pakai fallback, jangan gagalkan respons.
  }

  const fallback = {
    username: `${userId.slice(0, 8)}...`,
    avatarUrl: '',
  };

  userCache.set(userId, fallback);
  return fallback;
}

export const onRequestOptions: PagesFunction = async ({ request }) => {
  return new Response(null, {
    status: 204,
    headers: cors(request),
  });
};

export const onRequestGet: PagesFunction = async ({ request, params }) => {
  const headers = cors(request);

  try {
    const itemCode = String(params.itemCode || '').trim();

    const url = new URL(request.url);
    const requestedLimit = Number(url.searchParams.get('limit') || '500');
    const limit = Math.max(
      1,
      Math.min(
        Number.isFinite(requestedLimit) ? Math.floor(requestedLimit) : 500,
        500,
      ),
    );

    if (!itemCode) {
      return Response.json(
        { success: false, error: 'itemCode is required' },
        { status: 400, headers },
      );
    }

    // API membatasi limit per halaman ke 100. Ambil beberapa halaman sampai
    // mencapai limit yang diminta atau cursor habis.
    const rawTransactions: any[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 5 && rawTransactions.length < limit; page++) {
      const pageLimit = Math.min(100, limit - rawTransactions.length);
      const data: any = await callCommunity(
        'transaction.getPaginatedTransactions',
        {
          itemCode,
          limit: pageLimit,
          transactionType: 'itemMarket',
          ...(cursor ? { cursor } : {}),
        },
        6000,
      );
      const items = Array.isArray(data?.result?.data?.items)
        ? data.result.data.items
        : [];
      rawTransactions.push(...items);
      const next = data?.result?.data?.nextCursor;
      if (!next || next === cursor || items.length === 0) break;
      cursor = next;
    }

    const dataSource = 'api2.warera.io';

    if (rawTransactions.length === 0) {
      return Response.json(
        {
          success: true,
          data: [],
          trades: [],
          count: 0,
          warning: 'No trades found or API unavailable',
          source: dataSource,
        },
        { status: 200, headers },
      );
    }

    const userIds: string[] = Array.from(
      new Set<string>(
        rawTransactions
          .flatMap((tx: any) => [tx?.buyerId, tx?.sellerId])
          .filter(Boolean),
      ),
    );

    // Batch api2 (1 request/50 user), fallback per-user bila gagal.
    try {
      const m = await batchGetUsers(userIds);
      for (const [id, info] of m) {
        userCache.set(id, { username: info.username, avatarUrl: info.avatarUrl });
      }
    } catch { /* fallback bawah */ }
    const missing = userIds.filter((id) => !userCache.has(id));
    try {
      await Promise.all(missing.map((id) => resolveUsername(id)));
    } catch { /* enrichment opsional, abaikan */ }

    const trades = rawTransactions.map((tx: any) => {
      const buyerId = typeof tx?.buyerId === 'string' ? tx.buyerId : '';
      const sellerId = typeof tx?.sellerId === 'string' ? tx.sellerId : '';
      const buyer = buyerId ? userCache.get(buyerId) : undefined;
      const seller = sellerId ? userCache.get(sellerId) : undefined;
      const money = Number(tx?.money) || 0;
      const quantity = Number(tx?.quantity) || 0;
      const rawSkills = tx?.item?.skills;
      const skills =
        rawSkills && typeof rawSkills === 'object' && !Array.isArray(rawSkills)
          ? (rawSkills as Record<string, number>)
          : {};
      const state = tx?.item?.state ?? null;
      const maxState = tx?.item?.maxState ?? null;

      return {
        _id: tx?._id || tx?.id,
        id: tx?._id || tx?.id,
        itemCode: tx?.itemCode || itemCode,
        quantity,
        money,
        price: quantity > 0 ? money / quantity : 0,
        createdAt: tx?.createdAt,
        transactionType: tx?.transactionType || 'itemMarket',
        type: 'buy',
        // Roll/keadaan item mentah — dipakai analisis gear tooltip.
        item: { skills, state, maxState },
        skills,
        state,
        maxState,
        buyerId,
        sellerId,
        username: buyer?.username || 'Unknown',
        avatarUrl: buyer?.avatarUrl || '',
        usernameSeller: seller?.username || '',
        avatarUrlSeller: seller?.avatarUrl || '',
      };
    });

    return Response.json(
      {
        success: true,
        // `data` tetap array agar konsumen lama tidak rusak; `trades` alias baru.
        data: trades.slice(0, limit),
        trades: trades.slice(0, limit),
        count: Math.min(trades.length, limit),
        source: dataSource,
      },
      { status: 200, headers },
    );
  } catch (err: any) {
    console.error('[CF Offers Error]', err);

    return Response.json(
      {
        success: false,
        error: 'Failed to fetch offers',
        details: err?.message || 'Unknown error',
        trades: [],
      },
      { status: 502, headers },
    );
  }
};
