// functions/api/tracker/profile-snapshot.ts
// GET /api/tracker/profile-snapshot?userId=...&damages=&wealth=&rankDamage=&rankWealth=
//
// Kalau nilai current dikirim, endpoint menyimpan snapshot hari ini (upsert) dan
// mengembalikan baseline sebelumnya + delta untuk UI /saya.
// Kalau nilai tidak dikirim, hanya mengembalikan baseline (read-only).

import {
  computeDelta,
  getLatestBaseline,
  upsertToday,
  utcToday,
} from '../_shared/profileSnapshot';

const ALLOWED_ORIGINS = [
  'https://www.warera-companion.web.id',
  'http://localhost:5173',
  'http://localhost:3000',
];

function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') || '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
  };
}

export const onRequestOptions: PagesFunction = async ({ request }) =>
  new Response(null, { status: 204, headers: corsHeaders(request) });

export const onRequestGet: PagesFunction<{ DB?: D1Database }> = async (context) => {
  const { request, env } = context;
  const headers = { 'Content-Type': 'application/json', ...corsHeaders(request) };
  const url = new URL(request.url);
  const userId = (url.searchParams.get('userId') || '').trim().toLowerCase();

  if (!userId) {
    return Response.json({ success: false, error: 'userId wajib diisi' }, { status: 400, headers });
  }

  const num = (key: string): number | null => {
    const raw = url.searchParams.get(key);
    if (raw === null || raw === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  };

  const damages = num('damages');
  const wealth = num('wealth');
  const weeklyDamages = num('weeklyDamage');
  const rankDamages = num('rankDamage');
  const rankWealth = num('rankWealth');

  try {
    const today = utcToday();
    const baseline = await getLatestBaseline(env.DB, userId, today);

    let delta = null;
    if (damages !== null && wealth !== null) {
      const current = {
        damages,
        wealth,
        weeklyDamages: weeklyDamages ?? 0,
        rankDamages: rankDamages ?? 0,
        rankWealth: rankWealth ?? 0,
      };
      delta = computeDelta(current, baseline, today);
      await upsertToday(env.DB, userId, today, current);
    }

    return Response.json(
      {
        success: true,
        data: {
          userId,
          today,
          dbAvailable: Boolean(env.DB),
          baseline,
          delta,
        },
      },
      { headers },
    );
  } catch (e: any) {
    console.log(`[SNAPSHOT] endpoint error: ${e?.message || e}`);
    return Response.json({ success: false, error: 'Gagal baca snapshot' }, { status: 500, headers });
  }
};
