// functions/api/tracker/player-damage.ts
// GET /api/tracker/player-damage?userId=...
//
// Scan sendiri damage user hari ini dari API WarEra:
// battle.getBattles + battleRanking.getRanking.
//
// Hasil scan disimpan supaya:
// - buka profil berikutnya cepat (tidak scan ulang),
// - hasil terakhir tetap tampil walau scan kena rate limit,
// - damage harian tersimpan permanen per tanggal (UTC).
//
// Penyimpanan: Supabase BIGDATA (tabel player_damage_daily).
// Fallback: D1 (kalau env Supabase belum di-set).

import { getPlayerDamageToday, type PlayerDamageToday } from '../_shared/playerDamage';
import { getTableCreds, sbSelect, sbUpsert } from '../_shared/supabase';

const ALLOWED_ORIGINS = [
  'https://www.warera-companion.web.id',
  'http://localhost:5173',
  'http://localhost:3000',
];

const FRESH_MS = 5 * 60_000;
const ZERO_FRESH_MS = 60_000;
const TABLE = 'player_damage_daily';

type Env = Record<string, any> & { DB?: D1Database };

function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') || '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
  };
}

function utcToday(): string {
  return new Date().toISOString().slice(0, 10);
}

function ageFrom(value: unknown): number {
  const ms = Date.parse(String(value || ''));
  return Number.isFinite(ms) ? Date.now() - ms : Number.POSITIVE_INFINITY;
}

async function readCached(
  env: Env,
  userId: string,
  date: string,
): Promise<{ data: PlayerDamageToday; ageMs: number } | null> {
  const creds = getTableCreds(env, TABLE);
  if (creds) {
    try {
      const query = `select=payload,updated_at&user_id=eq.${encodeURIComponent(userId)}&damage_date=eq.${date}&limit=1`;
      const rows = await sbSelect(creds, TABLE, query);
      const row = rows?.[0];
      if (row?.payload) {
        return { data: row.payload as PlayerDamageToday, ageMs: ageFrom(row.updated_at) };
      }
    } catch (e: any) {
      console.log(`[PLAYER DAMAGE] supabase read error: ${e?.message || e}`);
    }
  }

  try {
    const row = await env?.DB?.prepare(
      'SELECT payload, updated_at FROM player_damage_daily WHERE user_id = ? AND damage_date = ?',
    )
      .bind(userId, date)
      .first<{ payload: string; updated_at: string }>();
    if (row?.payload) {
      return { data: JSON.parse(row.payload) as PlayerDamageToday, ageMs: ageFrom(`${row.updated_at}Z`) };
    }
  } catch (e: any) {
    console.log(`[PLAYER DAMAGE] d1 read error: ${e?.message || e}`);
  }

  return null;
}

async function writeCached(env: Env, userId: string, date: string, data: PlayerDamageToday): Promise<void> {
  const creds = getTableCreds(env, TABLE);
  if (creds) {
    try {
      await sbUpsert(
        creds,
        TABLE,
        [
          {
            user_id: userId,
            damage_date: date,
            total_damage: Math.round(data.totalDamage || 0),
            battles: data.battles.length,
            payload: data,
            updated_at: new Date().toISOString(),
          },
        ],
        'user_id,damage_date',
      );
      return;
    } catch (e: any) {
      console.log(`[PLAYER DAMAGE] supabase write error: ${e?.message || e}`);
    }
  }

  try {
    await env?.DB?.prepare(
      `INSERT INTO player_damage_daily (user_id, damage_date, payload, updated_at)
       VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(user_id, damage_date) DO UPDATE SET
         payload = excluded.payload,
         updated_at = datetime('now')`,
    )
      .bind(userId, date, JSON.stringify(data))
      .run();
  } catch (e: any) {
    console.log(`[PLAYER DAMAGE] d1 write error: ${e?.message || e}`);
  }
}

function ownerKey(env: Env): string {
  return String(env?.OWNER_API_TOKEN || '');
}

async function refresh(env: Env, userId: string, date: string): Promise<void> {
  const data = await getPlayerDamageToday(userId, { force: true, apiKey: ownerKey(env) });
  if (data.battles.length === 0) return;
  await writeCached(env, userId, data.date || date, data);
}

export const onRequestOptions: PagesFunction = async ({ request }) =>
  new Response(null, { status: 204, headers: corsHeaders(request) });

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const { request, env, waitUntil } = context;
  const headers = { 'Content-Type': 'application/json', ...corsHeaders(request) };
  const url = new URL(request.url);
  const userId = (url.searchParams.get('userId') || '').trim();

  if (!userId) {
    return Response.json({ success: false, error: 'userId wajib diisi' }, { status: 400, headers });
  }

  const date = utcToday();
  const cached = await readCached(env, userId, date);
  const cachedHasBattles = !!cached && cached.data.battles.length > 0;

  // Ada data hari ini: langsung balas (instan), refresh di belakang kalau basi.
  if (cached && cachedHasBattles) {
    if (cached.ageMs >= FRESH_MS) {
      waitUntil(refresh(env, userId, date).catch(() => undefined));
    }
    return Response.json({ success: true, source: 'db', data: cached.data }, { headers });
  }

  // Cache kosong (0 battle) hanya dipercaya sebentar — bisa jadi scan sebelumnya
  // berhenti terlalu dangkal. Setelah itu scan ulang.
  if (cached && !cachedHasBattles && cached.ageMs < ZERO_FRESH_MS) {
    return Response.json({ success: true, source: 'db', data: cached.data }, { headers });
  }

  try {
    const data = await getPlayerDamageToday(userId, { apiKey: ownerKey(env) });

    // Scan kosong tapi ada hasil tersimpan hari ini: pakai simpanan terakhir.
    if (data.battles.length === 0 && cached && cached.data.battles.length > 0) {
      return Response.json({ success: true, source: 'db-fallback', data: cached.data }, { headers });
    }

    if (data.battles.length > 0 || !cached) {
      await writeCached(env, userId, data.date || date, data);
    }
    return Response.json({ success: true, source: 'scan', data }, { headers });
  } catch (e: any) {
    console.log(`[PLAYER DAMAGE] error: ${e?.message || e}`);
    if (cached) {
      return Response.json({ success: true, source: 'db-stale', data: cached.data }, { headers });
    }
    return Response.json(
      { success: false, error: 'Gagal scan damage harian', detail: String(e?.message || e) },
      { status: 502, headers },
    );
  }
};
