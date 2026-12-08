// functions/api/tracker/bounty-ingest.ts
// Cloudflare Pages Function: bounty battle selesai per negara.
// GET /api/tracker/bounty-ingest?countryId=&pages=4
// List battle.getBattles -> yang finished & menyentuh negara -> detail
// battle.getById -> bounty sisi = damages/1000 * moneyPer1kDamages.
// -> battle_bounty + weekly_country_flow (kind=bounty).
import { callApi2OrCommunity } from '../_shared/api2';
import { getSupabaseCreds, sbSelect, sbUpsertNew } from '../_shared/supabase';
import { addWeeklyFlow, mondayOf } from '../_shared/flow';

const ALLOWED_ORIGINS = [
  'https://www.warera-companion.web.id',
  'http://localhost:5173',
  'http://localhost:3000',
];

const DEFAULT_COUNTRY_ID = '6813b6d546e731854c7ac829'; // Indonesia
const DEFAULT_PAGES = 4;
const MAX_PAGES = 10;
const DETAIL_BUDGET = 30;
const PACER_MS = 350;

function getCorsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') || '';
  const allowOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-API-Key',
  };
}

function toNumber(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const onRequestOptions: PagesFunction = async ({ request }) =>
  new Response(null, { status: 204, headers: getCorsHeaders(request) });

export const onRequestGet: PagesFunction = async (context) => {
  const { request } = context;
  const headers = getCorsHeaders(request);
  const url = new URL(request.url);
  const countryId = url.searchParams.get('countryId') || DEFAULT_COUNTRY_ID;
  const pages = Math.max(1, Math.min(MAX_PAGES, Number(url.searchParams.get('pages')) || DEFAULT_PAGES));
  const env = (context as any)?.env || {};

  const creds = getSupabaseCreds(env);
  if (!creds) {
    return Response.json(
      { success: false, error: 'Supabase belum dikonfigurasi (SUPABASE_URL / SUPABASE_SERVICE_KEY)' },
      { status: 500, headers },
    );
  }

  try {
    const nowIso = new Date().toISOString();
    // Battle yang sudah tersimpan (hindari detail ulang).
    let known = new Set<string>();
    try {
      const ex: any[] = await sbSelect(creds, 'battle_bounty', `select=battle_id&limit=5000`);
      known = new Set((Array.isArray(ex) ? ex : []).map((r: any) => String(r.battle_id)));
    } catch {
      known = new Set();
    }

    let cursor: string | null = null;
    const candidates: { id: string; side: 'attacker' | 'defender' }[] = [];
    const seen = new Set<string>();
    for (let page = 0; page < pages; page++) {
      const input: Record<string, any> = { limit: 50 };
      if (cursor) input.cursor = cursor;
      const json = await callApi2OrCommunity('battle.getBattles', input, env, 10000);
      if (!json) break;
      const data = json?.result?.data;
      const items = Array.isArray(data?.items) ? data.items : [];
      if (items.length === 0) break;
      for (const b of items) {
        const id = String(b?._id || '');
        if (!id || seen.has(id) || known.has(id)) continue;
        if (b?.isActive) continue; // live: rate/damage masih bergerak
        const aC = String(b?.attacker?.country || '');
        const dC = String(b?.defender?.country || '');
        if (aC === countryId) {
          seen.add(id);
          candidates.push({ id, side: 'attacker' });
        } else if (dC === countryId) {
          seen.add(id);
          candidates.push({ id, side: 'defender' });
        }
      }
      cursor = data?.nextCursor || null;
      if (!cursor) break;
    }

    const rows: Record<string, any>[] = [];
    let detailed = 0;
    for (const c of candidates.slice(0, DETAIL_BUDGET)) {
      try {
        const json = await callApi2OrCommunity('battle.getById', { battleId: c.id }, env, 10000);
        await sleep(PACER_MS);
        const b = json?.result?.data;
        if (!b) continue;
        detailed++;
        const side = c.side === 'attacker' ? b?.attacker : b?.defender;
        const damages = toNumber(side?.damages);
        const rate = toNumber(side?.moneyPer1kDamages);
        const endedAt = String(b?.endedAt || b?.updatedAt || '');
        rows.push({
          battle_id: c.id,
          side: c.side,
          country_id: countryId,
          damages,
          rate,
          bounty: (damages / 1000) * rate,
          ended_at: endedAt ? new Date(endedAt).toISOString() : null,
          inserted_at: nowIso,
        });
      } catch {
        // lanjut battle berikut
      }
    }

    const inserted = await sbUpsertNew(creds, 'battle_bounty', rows, 'battle_id,side').catch(() => []);
    const fresh = Array.isArray(inserted) ? inserted : [];
    await addWeeklyFlow(
      creds,
      fresh.map((r: any) => ({
        country_id: String(r.country_id || countryId),
        week_start: mondayOf(r.ended_at || r.inserted_at),
        kind: 'bounty',
        total: Number(r.bounty) || 0,
        tx_count: 1,
      })),
    );

    return Response.json(
      {
        success: true,
        data: {
          countryId, scanned: candidates.length, detailed,
          newRows: fresh.length, fetchedAt: nowIso,
        },
      },
      { headers },
    );
  } catch (err: any) {
    console.error('[CF Bounty Ingest Error]', err);
    return Response.json({ success: false, error: 'Gagal ingest bounty' }, { status: 502, headers });
  }
};
