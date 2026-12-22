// functions/api/tracker/top-damage.ts
// GET /api/tracker/top-damage?date=YYYY-MM-DD&group=player|country|mu&limit=10
// Leaderboard total damage hari ini dari extract battle_damage /
// battle_damage_agg (diisi cron battle-damage dari battleRanking.getRanking
// type=user|country|mu). Country/MU diagregat langsung dari agg supaya tidak
// bergantung pada battles_meta yang bisa stale. Player rows carry country +
// MU resolved for the returned rows only (upstream cache on VPS).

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
  // Cache di DB (ingest_raw_latest/upstream_cache, 120s) seperti callApi2 lain.
  // Egress api2 hanya lewat upstream() dan hanya bila ALLOW_API_EGRESS=true.
  const results = await Promise.all(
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

async function resolveMuForUsers(
  env: any,
  creds: any,
  userIds: string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!userIds.length) return out;
  // 1) DB: user_profiles (bigdata) kalau ada kolom mu. Bila tabel/tidak ada
  // kolomnya, query gagal dan kita lewat ke api2.
  try {
    const rows: any[] = await dbSelect(
      creds,
      'user_profiles',
      `user_id=in.(${userIds.join(',')})&select=user_id,mu`,
    ).catch(() => []);
    for (const r of rows || []) {
      if (r?.user_id && r?.mu) out.set(String(r.user_id), String(r.mu));
    }
  } catch {}
  // 2) Sisa: api2 lewat upstream (cache 60s, egress bila ALLOW_API_EGRESS).
  const missing = userIds.filter((id) => !out.has(id));
  if (missing.length) {
    const res = await Promise.all(
      missing.slice(0, 25).map(async (uid) => {
        try {
          const j: any = await upstream('user.getUserById', { userId: uid }, env, {
            egress: true,
            ttlSec: 60,
            timeoutMs: 4000,
          });
          const d = j?.data?.result?.data ?? j?.data?.data ?? j?.data;
          return d?.mu ? String(d.mu) : '';
        } catch {
          return '';
        }
      }),
    );
    missing.slice(0, 25).forEach((uid, i) => {
      if (res[i]) out.set(uid, res[i]);
    });
  }
  return out;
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

// Fallback kalau RPC belum dipasang (misal deploy SQL ke project lain): paging
// kecil + dedupe di server, bukan 20000 baris. Perlu diingat cakupan tetap
// dibatasi oleh jumlah baris yang dikembalikan PostgREST.
async function fallbackAgg(
  creds: any,
  group: 'country' | 'mu',
  date: string,
  limit: number,
): Promise<any[]> {
  const groupType = group === 'country' ? 'country' : 'mu';
  const raw: any[] = await dbSelect(
    creds,
    'battle_damage_agg',
    `battle_date=eq.${date}&group_type=eq.${groupType}&select=group_id,damage,battle_id&limit=${Math.max(limit, 1000)}`,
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
  return [...agg.entries()]
    .map(([id, v]) => {
      if (group === 'country') {
        return { country_id: id, total_damage: v.totalDamage, battles: v.battles.size, source: 'country', country: id };
      }
      return { mu_id: id, total_damage: v.totalDamage, battles: v.battles.size, source: 'mu', mu: id };
    })
    .sort((a, b) => Number(b.total_damage) - Number(a.total_damage))
    .slice(0, limit);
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
      // MU per player: resolve dari DB dulu (user_profiles), baru api2/cache
      // via upstream() untuk yang belum ada. Satu round paralel + cache 60s.
      const muByUser = await resolveMuForUsers(env, creds, userIds);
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
    } else if (group === 'country' || group === 'mu') {
      try {
        const fetched: any[] = await fetchAggGroup(creds, group, date, limit);
        const labels: Map<string, { name: string; code?: string; tag?: string }> =
          group === 'country'
            ? ((await countryMeta(env, fetched.map((r: any) => r.country_id))) as any)
            : ((await muMeta(env, fetched.map((r: any) => r.mu_id))) as any);
        rows = (fetched || []).map((r: any) => {
          if (group === 'country') {
            const cid = String(r.country_id);
            const code = labels.get(cid)?.code || '';
            return {
              countryId: cid,
              countryName: labels.get(cid)?.name || '',
              countryCode: code,
              totalDamage: Number(r.total_damage) || 0,
              battles: Number(r.battles) || 0,
              players: 0,
              source: 'country',
              country: code,
            };
          }
          const mid = String(r.mu_id);
          const name = labels.get(mid)?.name || '';
          return {
            muId: mid,
            muName: name,
            muTag: labels.get(mid)?.tag || '',
            totalDamage: Number(r.total_damage) || 0,
            battles: Number(r.battles) || 0,
            source: 'mu',
            mu: name || mid,
          };
        });
      } catch (err: any) {
        console.error('[Top Damage] RPC gagal, pakai fallback agg:', err?.message || err);
        rows = await fallbackAgg(creds, group, date, limit);
      }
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
