// functions/api/tracker/top-damage.ts
// GET /api/tracker/top-damage?date=YYYY-MM-DD&limit=10
// Leaderboard total damage hari ini untuk player, mu, dan country sekaligus.

import { getTableCreds, dbSelect, dbRpc } from '../_shared/db';
import { batchGetUsers } from '../_shared/batchUsers';
import { upstream } from '../_shared/upstream';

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

function utcToday(): string {
  return new Date().toISOString().slice(0, 10);
}

async function countryMeta(env: any, ids: string[]) {
  const map = new Map<string, { name: string; code: string }>();
  const creds = getTableCreds(env, 'countries');
  const uniq = [...new Set(ids.filter(Boolean))];
  if (!creds || !uniq.length) return map;
  try {
    const rows: any[] = await dbSelect(creds, 'countries', `country_id=in.(${uniq.join(',')})&select=country_id,name,code`);
    for (const r of rows || []) {
      if (r?.country_id) map.set(String(r.country_id), { name: String(r.name || ''), code: String(r.code || '') });
    }
  } catch {}
  return map;
}

async function muMeta(env: any, muIds: string[]) {
  const map = new Map<string, { name: string; tag: string }>();
  const uniq = [...new Set(muIds.filter(Boolean))];
  if (!uniq.length) return map;
  await Promise.all(
    uniq.slice(0, 25).map(async (id) => {
      try {
        const j: any = await upstream(
          'mu.getById',
          { muId: id },
          env,
          { egress: true, ttlSec: 60, timeoutMs: 4000 },
        );
        const d = j?.data?.result?.data ?? j?.data?.data ?? j?.data;
        if (d) map.set(id, { name: String(d.name || ''), tag: String(d.tag || d.name || '') });
      } catch {}
    }),
  );
  return map;
}

async function fetchAggGroup(
  creds: any,
  group: 'country' | 'mu',
  date: string,
  limit: number,
): Promise<any[]> {
  const fn = group === 'country' ? 'top_damage_countries' : 'top_damage_mus';
  const res: any = await dbRpc(creds, fn, { p_date: date, p_limit: limit });
  const rows = Array.isArray(res) ? res : Array.isArray(res?.data) ? res.data : [];
  return rows.map((r: any) => ({
    country_id: String(r.country_id ?? r.mu_id ?? ''),
    mu_id: String(r.mu_id ?? ''),
    total_damage: r.total_damage,
    battles: r.battles,
  }));
}

export const onRequestOptions: PagesFunction = async ({ request }) =>
  new Response(null, { status: 204, headers: getCorsHeaders(request) });

export const onRequestGet: PagesFunction = async (context) => {
  const { request } = context;
  const env: any = (context as any)?.env || {};
  const headers = getCorsHeaders(request);
  const url = new URL(request.url);
  const dateParam = String(url.searchParams.get('date') || '');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : utcToday();
  const limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit')) || 10));

  try {
    const creds = getTableCreds(env, 'battle_damage');
    if (!creds) {
      return Response.json({ success: false, error: 'Database creds missing' }, { status: 500, headers });
    }

    const [players, mus, countries] = await Promise.all([
      dbSelect(creds, 'v_battle_damage_user_daily', `battle_date=eq.${date}&select=user_id,total_damage,battles_count&order=total_damage.desc&limit=${limit}`).catch(() => []),
      fetchAggGroup(creds, 'mu', date, limit).catch(() => []),
      fetchAggGroup(creds, 'country', date, limit).catch(() => []),
    ]);

    const userIds = players.map((r: any) => String(r.user_id));
    const [users, countryLabels, muLabels] = await Promise.all([
      userIds.length ? batchGetUsers(userIds, 10000, creds).catch(() => new Map()) : new Map(),
      countryMeta(env, countries.map((r: any) => String(r.country_id))),
      muMeta(env, mus.map((r: any) => String(r.mu_id))),
    ]);

    const rows = {
      player: players.map((r: any) => {
        const uid = String(r.user_id);
        const info: any = users.get(uid);
        return {
          userId: uid,
          username: info?.username || uid.slice(0, 8),
          avatarUrl: info?.avatarUrl || '',
          totalDamage: Number(r.total_damage) || 0,
          battles: Number(r.battles_count) || 0,
        };
      }),
      mu: mus.map((r: any) => ({
        muId: String(r.mu_id),
        muName: muLabels.get(r.mu_id)?.name || r.mu_id,
        muTag: muLabels.get(r.mu_id)?.tag || '',
        totalDamage: Number(r.total_damage) || 0,
        battles: Number(r.battles) || 0,
      })),
      country: countries.map((r: any) => ({
        countryId: String(r.country_id),
        countryName: countryLabels.get(r.country_id)?.name || r.country_id,
        countryCode: countryLabels.get(r.country_id)?.code || '',
        totalDamage: Number(r.total_damage) || 0,
        battles: Number(r.battles) || 0,
      })),
    };

    return Response.json(
      { success: true, data: { date, rows } },
      { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60', ...headers } },
    );
  } catch (err: any) {
    console.error('[Top Damage Error]', err);
    return Response.json({ success: false, error: err?.message || 'Gagal memuat top damage' }, { status: 502, headers });
  }
};
