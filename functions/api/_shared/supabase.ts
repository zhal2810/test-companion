// functions/api/_shared/supabase.ts
// Klien REST Supabase minimal (fetch-based — jalan di Pages Functions & Node).
// Kredensial TIDAK di-hardcode: baca dari env (CF Pages env / process.env).

export interface SbCreds {
  url: string;
  key: string;
  /** Env asal — dipakai sbFetch untuk auto-route per tabel (legacy mode). */
  env?: Record<string, any>;
}

type SbProject = 'core' | 'bigdata' | 'legacy';

function pickCreds(
  env: Record<string, any> | undefined | null,
  urlKey: string,
  keyKey: string,
  legacyUrlKey = 'SUPABASE_URL',
  legacyKeyKey = 'SUPABASE_SERVICE_KEY',
): SbCreds | null {
  const url = env?.[urlKey] || (typeof process !== 'undefined' ? process.env?.[urlKey] : '') ||
    env?.[legacyUrlKey] || (typeof process !== 'undefined' ? process.env?.[legacyUrlKey] : '');
  const key = env?.[keyKey] || (typeof process !== 'undefined' ? process.env?.[keyKey] : '') ||
    env?.[legacyKeyKey] || (typeof process !== 'undefined' ? process.env?.[legacyKeyKey] : '');
  if (!url || !key) return null;
  return { url: String(url).replace(/\/$/, ''), key: String(key) };
}

/**
 * Kredensial per project (migrasi 2 Supabase):
 * - 'core'    → SUPABASE_CORE_URL / SUPABASE_CORE_SERVICE_KEY
 * - 'bigdata' → SUPABASE_BIGDATA_URL / SUPABASE_BIGDATA_SERVICE_KEY
 * - 'legacy'  → SUPABASE_URL / SUPABASE_SERVICE_KEY (project lama "full")
 * Semua varian fallback ke legacy selama migrasi belum selesai.
 */
export function getSupabaseCreds(
  env: Record<string, any> | undefined | null,
  project: SbProject = 'legacy',
): SbCreds | null {
  switch (project) {
    case 'core':
      return pickCreds(env, 'SUPABASE_CORE_URL', 'SUPABASE_CORE_SERVICE_KEY');
    case 'bigdata':
      return pickCreds(env, 'SUPABASE_BIGDATA_URL', 'SUPABASE_BIGDATA_SERVICE_KEY');
    default: {
      // Project "legacy" sudah dihapus → default ke CORE bila var lama kosong.
      // Simpan `env` agar sbFetch bisa auto-route ke project yang benar per tabel.
      const creds = pickCreds(env, '', '') ?? pickCreds(env, 'SUPABASE_CORE_URL', 'SUPABASE_CORE_SERVICE_KEY');
      if (creds && env) return { ...creds, env };
      return creds;
    }
  }
}

/**
 * Pilih project berdasarkan nama tabel (peta migrasi 2 Supabase).
 * Endpoint tinggal ganti getSupabaseCreds(env) → getTableCreds(env, 'wage_tx') dst.
 */
const TABLE_PROJECT_MAP: Record<string, SbProject> = {
  // CORE — negara, kas, pajak, perang
  countries: 'core',
  country_snapshots: 'core',
  country_flow: 'core',
  country_players: 'bigdata',
  weekly_country_flow: 'core',
  wage_tx: 'core',
  wage_tax: 'core',
  work_daily: 'bigdata',
  donation_tx: 'core',
  donation_ingest_state: 'core',
  mercenary_contracts: 'core',
  battle_bounty: 'core',
  money_transfers: 'core',
  wealth_snapshots: 'core',
  // BIGDATA — pabrik, roster, sensus, transaksi, cache
  factories: 'bigdata',
  active_roster: 'bigdata',
  user_profiles: 'bigdata',
  trading_search_cache: 'bigdata',
  account_tx: 'bigdata',
  seller_country: 'bigdata',
  market_tx: 'bigdata',
  trading_tx: 'bigdata',
  weekly_tax: 'bigdata',
  ingest_state: 'bigdata',
  battle_orders: 'bigdata',
  law_spend: 'bigdata',
  bursa_candles: 'bigdata',
  bursa_frontier: 'bigdata',
  alliances: 'bigdata',
  alliance_members: 'bigdata',
  market_history: 'bigdata',
  market_prices: 'bigdata',
  regions: 'bigdata',
  item_turnover: 'bigdata',
  item_turnover_users: 'bigdata',
  player_damage_daily: 'bigdata',
  battles_meta: 'bigdata',
  battle_damage: 'bigdata',
  battle_damage_agg: 'bigdata',
  // CORE — baseline kontrak live (worker + panel Contract Damage)
  contract_baseline: 'core',
  contract_baseline_chain: 'core',
  contract_baseline_meta: 'core',
};

export function getTableCreds(
  env: Record<string, any> | undefined | null,
  table: string,
): SbCreds | null {
  return getSupabaseCreds(env, TABLE_PROJECT_MAP[table] ?? 'legacy');
}

async function sbFetch(
  creds: SbCreds,
  path: string,
  init: RequestInit & { parseJson?: boolean } = {},
): Promise<any> {
  // Auto-route: pemanggil lama masih pakai getSupabaseCreds(env) (legacy → CORE).
  // Tabel BIGDATA harus diarahkan ke project BIGDATA, kalau tidak query balik kosong.
  const table = path.split('?')[0].split('/')[0];
  if (creds.env) {
    const project = TABLE_PROJECT_MAP[table];
    if (project) {
      const routed = getSupabaseCreds(creds.env, project);
      if (routed) creds = routed;
    }
  }
  const res = await fetch(`${creds.url}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: creds.key,
      Authorization: `Bearer ${creds.key}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Supabase ${res.status}: ${text.slice(0, 300)}`);
  }
  if (init.parseJson === false) return null;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

export function sbSelect(creds: SbCreds, table: string, query: string): Promise<any[]> {
  return sbFetch(creds, `${table}?${query}`);
}

export function sbDelete(creds: SbCreds, table: string, query: string): Promise<any> {
  return sbFetch(creds, `${table}?${query}`, { method: 'DELETE', parseJson: false });
}

// Upsert bulk. Mengembalikan baris yang BENAR-BENAR ter-insert
// (ignore-duplicates + return representation) — untuk agregat inkremental.
export function sbUpsertNew(
  creds: SbCreds,
  table: string,
  rows: Record<string, any>[],
  onConflict: string,
): Promise<any[]> {
  if (rows.length === 0) return Promise.resolve([]);
  return sbFetch(creds, `${table}?on_conflict=${onConflict}`, {
    method: 'POST',
    headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
    body: JSON.stringify(rows),
  });
}

// Upsert penuh (insert atau update), kembalikan representasi.
export function sbUpsert(
  creds: SbCreds,
  table: string,
  rows: Record<string, any>[],
  onConflict: string,
): Promise<any[]> {
  if (rows.length === 0) return Promise.resolve([]);
  return sbFetch(creds, `${table}?on_conflict=${onConflict}`, {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    body: JSON.stringify(rows),
  });
}

// Update by filter + kembalikan baris terpengaruh (untuk rekonsiliasi).
export function sbRpc(creds: SbCreds, fn: string, args: Record<string, any> = {}): Promise<any> {
  return sbFetch(creds, `rpc/${fn}`, {
    method: 'POST',
    body: JSON.stringify(args),
  });
}

export function sbUpdateReturn(
  creds: SbCreds,
  table: string,
  patch: Record<string, any>,
  query: string,
): Promise<any[]> {
  return sbFetch(creds, `${table}?${query}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify(patch),
  });
}
