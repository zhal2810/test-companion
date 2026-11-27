// functions/api/tracker/contract-baseline-ingest.ts
// Worker baseline kontrak untuk SEMUA battle aktif.
// Cron produksi tidak memanggil endpoint ini lagi: pg_net gagal resolve domain
// Pages, jadi worker jalan di Supabase Edge Function `contract-baseline`.
// Endpoint ini disimpan untuk manual test / dev parity.
import {
  getSupabaseCreds,
  getTableCreds,
  sbDelete,
  sbSelect,
  sbUpsert,
  type SbCreds,
} from '../_shared/supabase';
import { batchApi2, getOwnerToken } from '../_shared/api2';
import { runContractBaselineWorker, type ContractStore } from '../_shared/contractBaseline';

function cors(): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}

function makeStore(env: Record<string, any>, fallback: SbCreds): ContractStore {
  const credsFor = (table: string) => getTableCreds(env, table) || fallback;
  return {
    select: (table, query) => sbSelect(credsFor(table), table, query),
    upsert: (table, rows, onConflict) => sbUpsert(credsFor(table), table, rows, onConflict),
    remove: (table, query) => sbDelete(credsFor(table), table, query),
  };
}

async function handle(context: any): Promise<Response> {
  const env = context?.env || {};
  const fallback = getSupabaseCreds(env);
  if (!fallback) {
    return Response.json(
      { success: false, error: 'Supabase belum dikonfigurasi' },
      { status: 500, headers: cors() },
    );
  }
  const url = new URL(context.request.url);
  const forced = url.searchParams.get('force') === '1';
  try {
    const result = await runContractBaselineWorker(
      {
        batch: (calls) => batchApi2(calls, getOwnerToken(env)),
        store: makeStore(env, fallback),
        nowIso: () => new Date().toISOString(),
      },
      { skipRecentMs: forced ? 0 : 10_000 },
    );
    return Response.json(result, { headers: cors() });
  } catch (err: any) {
    console.error('[CF Contract Baseline Ingest Error]', err);
    return Response.json(
      { success: false, error: err?.message || 'Gagal menjalankan worker baseline' },
      { status: 502, headers: cors() },
    );
  }
}

export const onRequestOptions: PagesFunction = async () =>
  new Response(null, { status: 204, headers: cors() });

export const onRequestGet: PagesFunction = handle;
export const onRequestPost: PagesFunction = handle;
