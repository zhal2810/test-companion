// functions/api/tracker/top-damage.ts
// GET /api/tracker/top-damage?date=YYYY-MM-DD&group=player|country|mu&limit=10
// Leaderboard total damage hari ini dari extract battle_damage /
// battle_damage_agg (diisi cron battle-damage dari battleRanking.getRanking
// type=user|country|mu). Country/MU diagregat langsung dari agg supaya tidak
// bergantung pada battles_meta yang bisa stale. Player rows carry country +
// MU resolved for the returned rows only (upstream cache on VPS).

import { getTableCreds, dbSelect } from '../_shared/db';
import { batchGetUsers } from '../_shared/batchUsers';
import { callApi2OrCommunity } from '../_shared/api2';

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
  for (const id of uniq) {
    try {
      const j: any = await callApi2OrCommunity('mu.getById', { muId: id }, env);
      const d = j?.result?.data ?? j?.data;
      if (d) map.set(id, { name: String(d.name || ''), tag: String(d.tag || d.name || '') });
    } catch {}
  }
  return map;
}

export const onRequestOptions: PagesFunction = async ({ request }) =>
  new Response(null, { status: 204, headers: getCorsHeaders(request) });

export const onRequestGet: PagesFunction = async (context) => {
  const { request } = context;
  const env: any = (context as any)?.env || {};
  const headers = getCorsHeaders(request);
  const url = new URL(request.url);
  const groupRaw = String(url.searchParams.get('group') || 'player').toLowerCase();
  const group = groupRaw === 'country' || groupRaw === 'mu' ? groupRaw : 'player';
  const dateParam = String(url.searchParams.get('date') || '');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : utcToday();
  const limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit')) || 10));

  try {
    const creds = getTableCreds(env, 'battle_damage');
    if (!creds) {
      return Response.json({ success: false, error: 'Database creds missing' }, { status: 500, headers });
    }

    let rows: any[] = [];

    if (group === 'player') {
      const top: any[] = await dbSelect(
        creds,
        'v_battle_damage_user_daily',
        `battle_date=eq.${date}&select=user_id,total_damage,battles_count&order=total_damage.desc&limit=${limit}`,
      ).catch(() => []);
      const userIds = (top || []).map((r: any) => String(r.user_id));
      const users = userIds.length ? await batchGetUsers(userIds, 10000, creds).catch(() => new Map()) : new Map();
      // Country + MU per player: country from user_profiles, MU from the
      // (cached) user detail — only for the returned top rows.
      const muByUser = new Map<string, string>();
      await Promise.all(userIds.map(async (uid) => {
        try {
          const j: any = await callApi2OrCommunity('user.getUserById', { userId: uid }, env);
          const d = j?.result?.data ?? j?.data;
          if (d?.mu) muByUser.set(uid, String(d.mu));
        } catch {}
      }));
      const countries = await countryMeta(env, [...users.values()].map((u: any) => String(u?.country || '')));
      const mus = await muMeta(env, [...muByUser.values()]);
      rows = (top || []).map((r: any) => {
        const uid = String(r.user_id);
        const info: any = users.get(uid);
        const countryId = String(info?.country || '');
        const muId = muByUser.get(uid) || '';
        return {
          userId: uid,
          username: info?.username || uid.slice(0, 8),
          avatarUrl: info?.avatarUrl || '',
          countryId,
          countryName: countries.get(countryId)?.name || '',
          countryCode: countries.get(countryId)?.code || '',
          muId,
          muName: mus.get(muId)?.name || '',
          totalDamage: Number(r.total_damage) || 0,
          battles: Number(r.battles_count) || 0,
        };
      });
    } else if (group === 'country') {
      // Aggregate the type=country extracts directly. The old view joined
      // battles_meta, which can go stale when the stream ingest is disabled,
      // and would hide otherwise-fresh damage rows.
      const raw: any[] = [];
      for (let offset = 0; offset < 20000; offset += 1000) {
        const part: any[] = await dbSelect(
          creds,
          'battle_damage_agg',
          `battle_date=eq.${date}&group_type=eq.country&select=group_id,damage,battle_id,side&limit=1000&offset=${offset}`,
        ).catch(() => []);
        raw.push(...part);
        if (part.length < 1000) break;
      }
      const agg = new Map<string, { totalDamage: number; battles: Set<string> }>();
      for (const r of raw || []) {
        const id = String(r.group_id || '');
        if (!id) continue;
        const e = agg.get(id) || { totalDamage: 0, battles: new Set<string>() };
        e.totalDamage += Number(r.damage) || 0;
        if (r.battle_id) e.battles.add(String(r.battle_id));
        agg.set(id, e);
      }
      const top = [...agg.entries()]
        .map(([countryId, v]) => ({ countryId, totalDamage: v.totalDamage, battles: v.battles.size }))
        .sort((a, b) => b.totalDamage - a.totalDamage)
        .slice(0, limit);
      // Player count: one bounded lookup against the latest country census.
      // Joining every battle_damage row to user_profiles per request would be
      // heavy and the profiles are often stale after country transfers.
      const playersByCountry = new Map<string, Set<string>>();
      const census: any[] = top.length
        ? await dbSelect(
            creds,
            'country_players',
            `country_id=in.(${top.map((r) => r.countryId).join(',')})&select=user_id,country_id&limit=20000`,
          ).catch(() => [])
        : [];
      for (const p of census || []) {
        const cid = String(p?.country_id || '');
        if (!cid || !p?.user_id) continue;
        const set = playersByCountry.get(cid) || new Set<string>();
        set.add(String(p.user_id));
        playersByCountry.set(cid, set);
      }
      const countries = await countryMeta(env, top.map((r) => r.countryId));
      rows = top.map((r) => ({
        countryId: r.countryId,
        countryName: countries.get(r.countryId)?.name || '',
        countryCode: countries.get(r.countryId)?.code || '',
        totalDamage: r.totalDamage,
        battles: r.battles,
        players: playersByCountry.get(r.countryId)?.size || 0,
      }));
    } else {
      // mu: aggregate the type=mu extracts for the day in JS (rows are few
      // per battle: one per participating MU per side).
      const raw: any[] = await dbSelect(
        creds,
        'battle_damage_agg',
        `battle_date=eq.${date}&group_type=eq.mu&select=group_id,damage,battle_id&limit=20000`,
      ).catch(() => []);
      const agg = new Map<string, { totalDamage: number; battles: Set<string> }>();
      for (const r of raw || []) {
        const id = String(r.group_id || '');
        if (!id) continue;
        const e = agg.get(id) || { totalDamage: 0, battles: new Set<string>() };
        e.totalDamage += Number(r.damage) || 0;
        if (r.battle_id) e.battles.add(String(r.battle_id));
        agg.set(id, e);
      }
      const top = [...agg.entries()]
        .map(([muId, v]) => ({ muId, totalDamage: v.totalDamage, battles: v.battles.size }))
        .sort((a, b) => b.totalDamage - a.totalDamage)
        .slice(0, limit);
      const mus = await muMeta(env, top.map((r) => r.muId));
      rows = top.map((r) => ({
        muId: r.muId,
        muName: mus.get(r.muId)?.name || '',
        muTag: mus.get(r.muId)?.tag || '',
        totalDamage: r.totalDamage,
        battles: r.battles,
      }));
    }

    return Response.json(
      { success: true, data: { date, group, rows } },
      { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60', ...headers } },
    );
  } catch (err: any) {
    console.error('[Top Damage Error]', err);
    return Response.json({ success: false, error: err?.message || 'Gagal memuat top damage' }, { status: 502, headers });
  }
};
