// functions/api/tracker/donations.ts
// Mengambil data donasi secara langsung (real-time) dari API game:
// transaction.getPaginatedTransactions dengan transactionType = 'donation'.
import { callApi2OrCommunity } from '../_shared/api2';
import { currentMonday, weekRangeUTC, isValidWeekStart } from '../_shared/week';

const ALLOWED_ORIGINS = [
  'https://www.warera-companion.web.id',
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
  const { request, env } = context;
  const headers = getCorsHeaders(request);
  const url = new URL(request.url);
  const countryId = url.searchParams.get('countryId') || '6813b6d546e731854c7ac829';
  const weekParam = url.searchParams.get('weekStart') || '';
  const weekStart = weekParam && isValidWeekStart(weekParam) ? weekParam : currentMonday();

  try {
    const { start: weekStartDate, end: weekEndDate } = weekRangeUTC(weekStart);
    const weekStartMs = weekStartDate.getTime();
    const weekEndMs = weekEndDate.getTime();

    const events: { money: number; time: number; donorId: string }[] = [];
    let cursor: string | null = null;
    let pagesUsed = 0;

    // Tarik langsung dari transaction.getPaginatedTransactions (max 15 halaman untuk 1 minggu)
    for (let page = 0; page < 15; page++) {
      const input: Record<string, any> = { countryId, transactionType: 'donation', limit: 100 };
      if (cursor) input.cursor = cursor;

      const json = await callApi2OrCommunity('transaction.getPaginatedTransactions', input, env, 8000).catch(() => null);
      if (!json) break;

      const data = json?.result?.data;
      const items = Array.isArray(data?.items) ? data.items : [];
      if (items.length === 0) break;
      pagesUsed++;

      let reachedOlderThanWeek = false;
      for (const tx of items) {
        const t = new Date(tx?.createdAt || 0).getTime();
        if (!Number.isFinite(t)) continue;

        // Berhenti jika transaksi sudah lebih lama dari awal minggu ini
        if (t < weekStartMs) {
          reachedOlderThanWeek = true;
          break;
        }

        const money = Number(tx?.money) || 0;
        if (money > 0 && t >= weekStartMs && t < weekEndMs) {
          events.push({
            money,
            time: t,
            donorId: String(tx?.buyerId || tx?.sellerId || ''),
          });
        }
      }

      if (reachedOlderThanWeek) break;
      cursor = data?.nextCursor || null;
      if (!cursor) break;
    }

    // Agregasi hasil tarikan langsung
    let weekTotal = 0;
    const donorMap = new Map<string, { total: number; count: number }>();

    events.forEach((e) => {
      weekTotal += e.money;
      const entry = donorMap.get(e.donorId) || { total: 0, count: 0 };
      entry.total += e.money;
      entry.count += 1;
      donorMap.set(e.donorId, entry);
    });

    const topDonors = Array.from(donorMap.entries())
      .map(([userId, d]) => ({ userId, ...d, username: '', avatarUrl: '' }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 50);

    const payload = {
      success: true,
      data: {
        countryId,
        weekStart,
        fetchedAt: new Date().toISOString(),
        pagesUsed,
        week: {
          total: weekTotal,
          count: events.length,
          donors: donorMap.size,
        },
        topDonors,
        recent: events.map((e) => ({
          donorId: e.donorId,
          donorName: '',
          donorAvatar: '',
          money: e.money,
          at: new Date(e.time).toISOString(),
        })),
        month: { total: weekTotal, count: events.length },
      },
    };

    return Response.json(payload, { headers: { 'Content-Type': 'application/json', ...headers } });
  } catch (err: any) {
    return Response.json({ success: false, error: 'Gagal fetch transaksi donasi' }, { status: 502, headers });
  }
};
