// functions/api/tracker/player-damage-battles.ts
// GET /api/tracker/player-damage-battles?userId=...&date=...
//
// Ambil daftar battle + loot per user dari BIGDATA table battle_damage
// (tulis oleh scripts/battle_damage_ingest.py). Tidak memanggil api2.
//
// Tabel: battle_damage
//   battle_id text, user_id text, side text, damage numeric,
//   battle_date date, loot_summary jsonb nullable.
//
// Params:
//   userId (wajib)
//   date (opsional, default hari ini UTC; format YYYY-MM-DD)
//
// Response: { success, source: "db", data: { userId, date, battles: [...] } }

import { getTableCreds, dbSelect } from '../_shared/db';

const ALLOWED_ORIGINS = [
  'https://www.warera-companion.web.id',
  'http://localhost:5173',
  'http://localhost:3000',
];

const TABLE = 'battle_damage';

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

interface LootSummaryRow {
  battle_id: string;
  user_id: string;
  side: string;
  damage: number;
  battle_date: string;
  captured_at: string | null;
  loot_summary: {
    items: Array<{
      code: string;
      name: string;
      qty: number;
      side?: string;
    }>;
  } | null;
}

export const onRequestOptions: PagesFunction = async ({ request }) =>
  new Response(null, { status: 204, headers: corsHeaders(request) });

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const { request, env } = context;
  const headers = { 'Content-Type': 'application/json', ...corsHeaders(request) };
  const url = new URL(request.url);
  const userId = (url.searchParams.get('userId') || '').trim();
  const date = (url.searchParams.get('date') || '').trim() || utcToday();

  if (!userId) {
    return Response.json({ success: false, error: 'userId wajib diisi' }, { status: 400, headers });
  }

  const creds = getTableCreds(env, TABLE);
  if (!creds) {
    return Response.json(
      { success: false, error: 'Konfigurasi DB belum tersedia' },
      { status: 500, headers },
    );
  }

  try {
    const query = [
      `battle_date=eq.${encodeURIComponent(date)}`,
      `user_id=eq.${encodeURIComponent(userId)}`,
      'select=battle_id,user_id,side,damage,battle_date,captured_at,loot_summary',
      'order=damage.desc',
      'limit=1000',
    ].join('&');
    const rows = (await dbSelect(creds, TABLE, query)) as LootSummaryRow[] | null;

    if (!Array.isArray(rows)) {
      return Response.json(
        { success: false, error: 'DB read failed' },
        { status: 502, headers },
      );
    }

    const battles = rows
      .filter((row) => row && typeof row.battle_id === 'string' && row.battle_id)
      .map((row) => ({
        battleId: row.battle_id,
        userId: row.user_id,
        side: row.side === 'defender' ? 'defender' : 'attacker',
        damage: Number(row.damage) || 0,
        battleDate: row.battle_date,
        capturedAt: row.captured_at || null,
        loot: row.loot_summary?.items || [],
      }));

    return Response.json(
      {
        success: true,
        source: 'db',
        data: {
          userId,
          date,
          battles,
        },
      },
      { headers },
    );
  } catch (e: any) {
    console.log(`[PLAYER DAMAGE BATTLES] error: ${e?.message || e}`);
    return Response.json(
      { success: false, error: 'Gagal baca damage battles dari DB', detail: String(e?.message || e) },
      { status: 502, headers },
    );
  }
};
