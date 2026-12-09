// functions/api/tracker/contract-baseline.ts
// Cloudflare Pages Function — baseline kontrak mercenary (live only).
//
// GET  /api/tracker/contract-baseline?battleId=...&roundId=...
// POST /api/tracker/contract-baseline
//   { battleId, roundId, baselines?: [{auctionId,side,muId,value,source}],
//     chains?: [{side,muId,value}], meta?: { firstSeenAt? } }
// POST /api/tracker/contract-baseline { action:'cleanup', battleId }
//
// Worker utama: /api/tracker/contract-baseline-ingest. Endpoint POST dipakai
// frontend sebagai fallback lokal supaya mode dev tetap jalan sebelum worker aktif.
import {
  getSupabaseCreds,
  getTableCreds,
  sbDelete,
  sbSelect,
  sbUpsert,
  type SbCreds,
} from '../_shared/supabase';
import { batchApi2, getOwnerToken } from '../_shared/api2';
import {
  CONTRACT_BASELINE_TABLE,
  CONTRACT_CHAIN_TABLE,
  CONTRACT_META_TABLE,
  cleanupInactiveBaseline,
  parseSnapshot,
  type ContractStore,
} from '../_shared/contractBaseline';

const ALLOWED_ORIGINS = [
  'https://www.warera-companion.web.id',
  'http://localhost:5173',
  'http://localhost:3000',
];

function cors(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') || '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-API-Key',
  };
}

function storeFrom(env: Record<string, any>, fallback: SbCreds): ContractStore {
  const credsFor = (table: string) => getTableCreds(env, table) || fallback;
  return {
    select: (table, query) => sbSelect(credsFor(table), table, query),
    upsert: (table, rows, onConflict) => sbUpsert(credsFor(table), table, rows, onConflict),
    remove: (table, query) => sbDelete(credsFor(table), table, query),
  };
}

export const onRequestOptions: PagesFunction = async ({ request }) =>
  new Response(null, { status: 204, headers: cors(request) });

export const onRequestGet: PagesFunction = async (context) => {
  const { request } = context;
  const headers = cors(request);
  const env = (context as any)?.env || {};
  const fallback = getSupabaseCreds(env);
  if (!fallback) {
    return Response.json({ success: false, error: 'Supabase belum dikonfigurasi' }, { status: 500, headers });
  }
  const url = new URL(request.url);
  const battleId = String(url.searchParams.get('battleId') || '').trim();
  const roundId = String(url.searchParams.get('roundId') || '').trim();
  if (!battleId) {
    return Response.json({ success: false, error: 'battleId wajib diisi' }, { status: 400, headers });
  }
  const store = storeFrom(env, fallback);
  try {
    const eq = `battle_id=eq.${encodeURIComponent(battleId)}`;
    const roundFilter = roundId ? `&round_id=eq.${encodeURIComponent(roundId)}` : '';
    const [baselineRows, chainRows, metaRows] = await Promise.all([
      store.select(CONTRACT_BASELINE_TABLE, `${eq}${roundFilter}&select=*&limit=5000`),
      store.select(CONTRACT_CHAIN_TABLE, `${eq}${roundFilter}&select=*&limit=5000`),
      store.select(CONTRACT_META_TABLE, `${eq}&select=*&limit=1`),
    ]);
    const snapshot = parseSnapshot(baselineRows, chainRows, metaRows);
    const baselines: Record<string, number> = {};
    const sources: Record<string, string> = {};
    for (const r of Object.values(snapshot.baselines)) {
      baselines[r.auction_id] = r.baseline_value;
      sources[r.auction_id] = r.source;
    }
    const chains: Record<string, number> = {};
    for (const r of Object.values(snapshot.chains)) {
      chains[`${r.side}:${r.mu_id}`] = r.value;
    }
    const meta = snapshot.meta[battleId] || null;
    return Response.json(
      {
        success: true,
        data: {
          baselines,
          sources,
          chains,
          meta: meta
            ? { firstSeenAt: meta.first_seen_at, lastSeenAt: meta.last_seen_at }
            : null,
        },
      },
      { headers: { 'Content-Type': 'application/json', ...headers } },
    );
  } catch (err: any) {
    console.error('[CF Contract Baseline GET Error]', err);
    return Response.json({ success: false, error: 'Gagal membaca baseline' }, { status: 502, headers });
  }
};

export const onRequestPost: PagesFunction = async (context) => {
  const { request } = context;
  const headers = cors(request);
  const env = (context as any)?.env || {};
  const fallback = getSupabaseCreds(env);
  if (!fallback) {
    return Response.json({ success: false, error: 'Supabase belum dikonfigurasi' }, { status: 500, headers });
  }
  const store = storeFrom(env, fallback);
  try {
    const body: any = await request.json().catch(() => ({}));
    const battleId = String(body?.battleId || '').trim();
    if (!battleId) {
      return Response.json({ success: false, error: 'battleId wajib diisi' }, { status: 400, headers });
    }

    if (body?.action === 'cleanup') {
      const result = await cleanupInactiveBaseline(battleId, {
        batch: (calls) => batchApi2(calls, getOwnerToken(env)),
        store,
      });
      return Response.json({ success: true, ...result }, { headers: { 'Content-Type': 'application/json', ...headers } });
    }

    const roundId = String(body?.roundId || '').trim();
    if (!roundId) {
      return Response.json({ success: false, error: 'roundId wajib diisi' }, { status: 400, headers });
    }
    const nowIso = new Date().toISOString();
    const eq = `battle_id=eq.${encodeURIComponent(battleId)}&round_id=eq.${encodeURIComponent(roundId)}`;
    const [existingBaselines, existingChains, existingMeta] = await Promise.all([
      store.select(CONTRACT_BASELINE_TABLE, `${eq}&select=*&limit=5000`),
      store.select(CONTRACT_CHAIN_TABLE, `${eq}&select=*&limit=5000`),
      store.select(CONTRACT_META_TABLE, `battle_id=eq.${encodeURIComponent(battleId)}&select=*&limit=1`),
    ]);
    const locked = new Set(
      existingBaselines.filter((r: any) => r?.source === 'chain').map((r: any) => String(r?.auction_id || '')),
    );
    const baselineByAuction = new Map(
      existingBaselines.map((r: any) => [String(r?.auction_id || ''), r]),
    );
    const chainByMu = new Map(
      existingChains.map((r: any) => [`${r?.side}:${r?.mu_id}`, r]),
    );

    const num = (v: any): number | null => {
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    };
    const baselineRows: any[] = [];
    for (const raw of Array.isArray(body?.baselines) ? body.baselines : []) {
      const auctionId = String(raw?.auctionId || '').trim();
      const muId = String(raw?.muId || '').trim();
      const side = String(raw?.side || '');
      const value = num(raw?.value);
      if (!auctionId || !muId || (side !== 'attacker' && side !== 'defender') || value === null) continue;
      if (locked.has(auctionId)) continue; // sudah dikunci worker saat kontrak won
      const source = raw?.source === 'chain' ? 'chain' : 'poll';
      const prev = baselineByAuction.get(auctionId);
      if (prev && Number(prev.baseline_value) === value && prev.source === source) continue;
      baselineRows.push({
        battle_id: battleId,
        round_id: roundId,
        auction_id: auctionId,
        side,
        mu_id: muId,
        baseline_value: value,
        source,
        captured_at: nowIso,
      });
    }
    if (baselineRows.length) {
      await store.upsert(CONTRACT_BASELINE_TABLE, baselineRows, 'battle_id,round_id,auction_id');
    }

    const chainRows: any[] = [];
    for (const raw of Array.isArray(body?.chains) ? body.chains : []) {
      const muId = String(raw?.muId || '').trim();
      const side = String(raw?.side || '');
      const value = num(raw?.value);
      if (!muId || (side !== 'attacker' && side !== 'defender') || value === null) continue;
      const prev = chainByMu.get(`${side}:${muId}`);
      if (prev && Number(prev.value) === value) continue;
      chainRows.push({
        battle_id: battleId,
        round_id: roundId,
        side,
        mu_id: muId,
        value,
        captured_at: nowIso,
      });
    }
    if (chainRows.length) {
      await store.upsert(CONTRACT_CHAIN_TABLE, chainRows, 'battle_id,round_id,side,mu_id');
    }

    if (body?.meta) {
      const prev = existingMeta[0] as any;
      await store.upsert(CONTRACT_META_TABLE, [{
        battle_id: battleId,
        first_seen_at: prev?.first_seen_at || String(body.meta.firstSeenAt || nowIso),
        last_seen_at: nowIso,
        worker_run_at: prev?.worker_run_at || null,
      }], 'battle_id');
    }

    return Response.json(
      { success: true, saved: { baselines: baselineRows.length, chains: chainRows.length } },
      { headers: { 'Content-Type': 'application/json', ...headers } },
    );
  } catch (err: any) {
    console.error('[CF Contract Baseline POST Error]', err);
    return Response.json({ success: false, error: 'Gagal menyimpan baseline' }, { status: 502, headers });
  }
};
