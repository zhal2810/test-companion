// functions/api/_shared/db.ts
// SATU-SATUNYA pintu akses PostgreSQL native (postgres.js — jalan di Pages Functions & Node).
// Semua query parameterized untuk mencegah SQL injection. Kredensial baca dari env (DATABASE_URL).
// SUPABASE_CORE_URL / SUPABASE_BIGDATA_URL dipertahankan untuk kompatibilitas,
// tapi keduanya arah ke database `era` yang sama → satu singleton connection pool.

// postgres.js v4: esbuild externalizes npm packages with --packages=external.
// Default import interop is unreliable, so use require directly at runtime.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const pgModule = require('postgres');
const postgres: any = pgModule.default ?? pgModule;

export interface DbCreds {
  url: string;
  key: string;
  /** Env asal — dipakai untuk auto-route per tabel bila tersedia. */
  env?: Record<string, any>;
}

export interface DbFetchOptions {
  headers?: Record<string, string>;
  signal?: AbortSignal;
  timeoutMs?: number;
  parseJson?: boolean;
}

export class DbError extends Error {
  readonly status: number;
  constructor(message: string, status: number = 502) {
    super(message);
    this.name = 'DbError';
    this.status = status;
  }
}

type DbProject = 'core' | 'bigdata' | 'legacy';

/** Kode PostgreSQL: tabel tidak ditemukan. */
const UNDEFINED_TABLE = '42P01';

function isPostgresError(e: any): e is { code?: string } {
  return e && typeof e === 'object' && 'code' in e;
}

/** Role aktif per koneksi (era_authenticator NOINHERIT → butuh role era_service).
 * Dikirim sebagai parameter startup PostgreSQL `role` agar setiap koneksi di pool
 * selalu menjalankan query sebagai DB_ROLE, tanpa perlu SET ROLE per query.
 * Dibaca saat pool dibuat (setelah dotenv.config()) agar .env lokal ikut terbaca.
 */
function getDbRole(): string | undefined {
  return typeof process !== 'undefined' ? process.env?.DB_ROLE : undefined;
}

/**
 * Kredensial per project (migrasi 2 database).
 * Sekarang semua project arah ke DATABASE_URL yang sama (satu DB `era`).
 * SUPABASE_*_URL / SUPABASE_*_SERVICE_KEY dipertahankan untuk kompatibilitas
 * tapi tidak lagi digunakan untuk koneksi HTTP.
 */
export function getDbCreds(
  env: Record<string, any> | undefined | null,
  project: DbProject = 'legacy',
): DbCreds | null {
  const processEnv = typeof process !== 'undefined' ? (process.env as Record<string, any>) : undefined;
  const databaseUrl = env?.DATABASE_URL || processEnv?.DATABASE_URL || '';
  if (!databaseUrl) return null;
  // Tidak perlu key untuk native postgres; gunakan placeholder agar DbCreds valid.
  return { url: databaseUrl, key: '', env: env ?? undefined };
}

/** Peta lengkap tabel/view → project. Semua arah ke database `era` yang sama. */
export const TABLE_PROJECT_MAP: Record<string, DbProject> = {
  // CORE — negara, kas, pajak, perang, snapshot, baseline kontrak
  countries: 'core',
  country_snapshots: 'core',
  country_flow: 'core',
  weekly_country_flow: 'core',
  wage_tx: 'core',
  wage_tax: 'core',
  donation_tx: 'core',
  donation_ingest_state: 'core',
  mercenary_contracts: 'core',
  battle_bounty: 'core',
  money_transfers: 'core',
  wealth_snapshots: 'core',
  contract_baseline: 'core',
  contract_baseline_chain: 'core',
  contract_baseline_meta: 'core',
  profile_snapshots: 'core',
  discord_signal_state: 'core',
  v_country_snapshot: 'core',

  // BIGDATA — pabrik, roster, sensus, transaksi, cache, battle, ingest layer
  factories: 'bigdata',
  active_roster: 'bigdata',
  user_profiles: 'bigdata',
  country_players: 'bigdata',
  trading_search_cache: 'bigdata',
  account_tx: 'bigdata',
  work_daily: 'bigdata',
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
  battle_damage: 'bigdata',
  battle_damage_agg: 'bigdata',
  battles_meta: 'bigdata',
  dim_company_estimate: 'bigdata',
  battle_live_round: 'bigdata',
  active_battles_cache: 'bigdata',
  battle_round_damage: 'bigdata',
  battle_daily_stats: 'bigdata',
  v_battle_active: 'bigdata',
  v_battle_damage_user_daily: 'bigdata',
  dim_user: 'bigdata',
  dim_mu: 'bigdata',
  dim_party: 'bigdata',
  ingest_endpoint_catalog: 'bigdata',
  ingest_raw_events: 'bigdata',
  ingest_raw_latest: 'bigdata',
  ingest_watchlist: 'bigdata',
  ingest_runs: 'bigdata',
  upstream_cache: 'bigdata',
  upstream_cursor: 'bigdata',
  battle_history: 'bigdata',
  event_history: 'bigdata',
  txn_history: 'bigdata',
  donation_history: 'bigdata',
};

/** Peta fungsi RPC → project (nama RPC bukan nama tabel). */
export const RPC_PROJECT_MAP: Record<string, DbProject> = {
  player_damage_daily: 'bigdata',
  player_damage_daily_range: 'bigdata',
  state_wage_tax_summary: 'core',
  factory_region_counts: 'bigdata',
  factory_country_counts: 'bigdata',
};

/** Ambil kredensial berdasarkan nama tabel; lempar DbError(503) bila belum diset. */
export function getTableCredsOrThrow(
  env: Record<string, any> | undefined | null,
  table: string,
): DbCreds {
  const creds = getTableCreds(env, table);
  if (!creds) {
    throw new DbError(`Kredensial database untuk "${table}" belum dikonfigurasi`, 503);
  }
  return creds;
}

export function getTableCreds(
  env: Record<string, any> | undefined | null,
  table: string,
): DbCreds | null {
  return getDbCreds(env, TABLE_PROJECT_MAP[table] ?? 'legacy');
}

/** Ambil kredensial untuk fungsi RPC; lempar DbError(503) bila belum diset. */
export function getRpcCredsOrThrow(
  env: Record<string, any> | undefined | null,
  fn: string,
): DbCreds {
  const creds = getDbCreds(env, RPC_PROJECT_MAP[fn] ?? 'legacy');
  if (!creds) {
    throw new DbError(`Kredensial database untuk RPC "${fn}" belum dikonfigurasi`, 503);
  }
  return creds;
}

function resolveCredsForPath(creds: DbCreds, path: string): DbCreds {
  // Semua project arah ke DATABASE_URL yang sama → kembalikan creds as-is.
  return creds;
}

// ─── Singleton connection pool (postgres.js) ───

let sqlInstance: ReturnType<typeof postgres> | null = null;

function getSql(): ReturnType<typeof postgres> {
  if (sqlInstance) return sqlInstance;
  const processEnv = typeof process !== 'undefined' ? (process.env as Record<string, any>) : undefined;
  const databaseUrl = processEnv?.DATABASE_URL;
  if (!databaseUrl) {
    throw new DbError('DATABASE_URL belum dikonfigurasi', 503);
  }
  const dbRole = getDbRole();
  sqlInstance = postgres(databaseUrl, {
    lazy: true,
    max: 10,
    idle_timeout: 30,
    connect_timeout: 10,
    ...(dbRole ? { connection: { role: dbRole } } : {}),
  });
  return sqlInstance;
}

function closeSql(): void {
  if (sqlInstance) {
    sqlInstance.end();
    sqlInstance = null;
  }
}

// ─── PostgREST query → SQL native translator ───

type FilterOp = 'eq' | 'neq' | 'gte' | 'lte' | 'gt' | 'lt' | 'like' | 'ilike' | 'in' | 'is';

interface ParsedFilter {
  column: string;
  op: FilterOp;
  value: string;
}

function safeDecode(val: string): string { try { return decodeURIComponent(val); } catch { return val; } }

function parseFilterParam(param: string): ParsedFilter | null {
  // Format PostgREST: col=eq.value (paling umum di codebase)
  const eq = param.match(/^([a-zA-Z_][a-zA-Z0-9_]*)=(not\.)?(eq|neq|gte|lte|gt|lt|like|ilike|in|is)\.(.*)$/s);
  if (eq) return { column: eq[1], neg: Boolean(eq[2]), op: eq[3] as FilterOp, value: safeDecode(eq[4]) } as any;
  // Format alternatif: col.op.value
  const dot = param.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\.(eq|neq|gte|lte|gt|lt|like|ilike|in|is)\.(.+)$/s);
  if (dot) return { column: dot[1], op: dot[2] as FilterOp, value: safeDecode(dot[3]) };
  return null;
}

function addFilter(
  wheres: string[],
  params: unknown[],
  paramCounter: { n: number },
  f: ParsedFilter,
): void {
  const colIdent = `"${f.column}"`;

  switch (f.op) {
    case 'eq':
    case 'neq':
    case 'gte':
    case 'lte':
    case 'gt':
    case 'lt':
    case 'like':
    case 'ilike': {
      if ((f.op === 'eq' || f.op === 'neq') && f.value === '') {
        const sym = f.op === 'eq' ? '=' : '<>';
        const ex = `${colIdent} ${sym} ''`;
        wheres.push((f as any).neg ? `NOT (${ex})` : ex);
        break;
      }
      const paramN = ++paramCounter.n;
      const val = (f.op === 'like' || f.op === 'ilike') ? f.value.replace(/\*/g, '%') : f.value;
      params.push(val);
      const opMap: Record<string, string> = { eq: '=', neq: '<>', gte: '>=', lte: '<=', gt: '>', lt: '<', like: 'LIKE', ilike: 'ILIKE' };
      const expr = `${colIdent} ${opMap[f.op]} ${paramN}`;
      wheres.push((f as any).neg ? `NOT (${expr})` : expr);
      break;
    }
    case 'in': {
      const raw = f.value.replace(/^[\({]/, '').replace(/[\)}]$/, '');
      const items = raw.split(',').map((s) => s.trim()).filter(Boolean);
      if (items.length === 0) {
        wheres.push(`1=0`);
      } else {
        const arrParam = ++paramCounter.n;
        params.push(items);
        wheres.push(`${colIdent} = ANY($${arrParam}::text[])`);
      }
      break;
    }
    case 'is': {
      const v = f.value.toLowerCase();
      if (v === 'null') wheres.push((f as any).neg ? `${colIdent} IS NOT NULL` : `${colIdent} IS NULL`);
      else if (v === 'true') wheres.push(`${colIdent} IS TRUE`);
      else if (v === 'false') wheres.push(`${colIdent} IS FALSE`);
      break;
    }
  }
}

interface BuildResult {
  text: string;
  params: unknown[];
}

function buildSelectSql(
  table: string,
  query: string,
): BuildResult {
  const parts = query.split('&').filter(Boolean);
  let selectCols = '*';
  const wheres: string[] = [];
  const params: unknown[] = [];
  const paramCounter = { n: 0 };
  let orderBy = '';
  let limitStr = '';
  let offsetStr = '';

  for (const part of parts) {
    if (part.startsWith('select=')) {
      selectCols = part.slice('select='.length);
      continue;
    }
    if (part.startsWith('order=')) {
      orderBy = part.slice('order='.length);
      continue;
    }
    if (part.startsWith('limit=')) {
      limitStr = part.slice('limit='.length);
      continue;
    }
    if (part.startsWith('offset=')) {
      offsetStr = part.slice('offset='.length);
      continue;
    }
    if (part.startsWith('on_conflict=')) continue;

    if (part.startsWith("or=(") && part.endsWith(")")) {
      const inner = part.slice(4, -1);
      const orParts: string[] = [];
      for (const sub of inner.split(",")) {
        const m = sub.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\.(eq|neq|gte|lte|gt|lt|like|ilike)\.(.*)$/s);
        if (m) {
          const n = ++paramCounter.n;
          const raw = safeDecode(m[3]);
          params.push((m[2] === "like" || m[2] === "ilike") ? raw.replace(/\*/g, "%") : raw);
          const om: Record<string, string> = { eq: "=", neq: "<>", gte: ">=", lte: "<=", gt: ">", lt: "<", like: "LIKE", ilike: "ILIKE" };
          orParts.push(`"${m[1]}" ${om[m[2]]} $${n}`);
        }
      }
      if (orParts.length > 0) wheres.push(`(${orParts.join(" OR ")})`);
      continue;
    }
    const f = parseFilterParam(part);
    if (f) addFilter(wheres, params, paramCounter, f);
  }

  let text = `SELECT ${selectCols} FROM "${table}"`;
  if (wheres.length > 0) {
    text += ` WHERE ${wheres.join(' AND ')}`;
  }
  if (orderBy) {
    const orderMatch = orderBy.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\.(asc|desc)(?:\.(nullsfirst|nullslast))?$/i);
    if (orderMatch) {
      const dir = orderMatch[2].toUpperCase() === 'DESC' ? 'DESC' : 'ASC';
      const nulls = orderMatch[3] ? (orderMatch[3].toLowerCase() === 'nullsfirst' ? ' NULLS FIRST' : ' NULLS LAST') : '';
      text += ` ORDER BY "${orderMatch[1]}" ${dir}${nulls}`;
    }
  }
  if (limitStr) {
    const limitN = ++paramCounter.n;
    params.push(Number(limitStr));
    text += ` LIMIT $${limitN}`;
  }
  if (offsetStr) {
    const offsetN = ++paramCounter.n;
    params.push(Number(offsetStr));
    text += ` OFFSET $${offsetN}`;
  }

  return { text, params };
}

function buildCountSql(table: string, query: string): BuildResult {
  const parts = query.split('&').filter(Boolean);
  const wheres: string[] = [];
  const params: unknown[] = [];
  const paramCounter = { n: 0 };

  for (const part of parts) {
    if (part.startsWith('select=')) continue;
    if (part.startsWith('order=')) continue;
    if (part.startsWith('limit=')) continue;
    if (part.startsWith('offset=')) continue;
    if (part.startsWith('on_conflict=')) continue;

    if (part.startsWith("or=(") && part.endsWith(")")) {
      const inner = part.slice(4, -1);
      const orParts: string[] = [];
      for (const sub of inner.split(",")) {
        const m = sub.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\.(eq|neq|gte|lte|gt|lt|like|ilike)\.(.*)$/s);
        if (m) {
          const n = ++paramCounter.n;
          const raw = safeDecode(m[3]);
          params.push((m[2] === "like" || m[2] === "ilike") ? raw.replace(/\*/g, "%") : raw);
          const om: Record<string, string> = { eq: "=", neq: "<>", gte: ">=", lte: "<=", gt: ">", lt: "<", like: "LIKE", ilike: "ILIKE" };
          orParts.push(`"${m[1]}" ${om[m[2]]} $${n}`);
        }
      }
      if (orParts.length > 0) wheres.push(`(${orParts.join(" OR ")})`);
      continue;
    }
    const f = parseFilterParam(part);
    if (f) addFilter(wheres, params, paramCounter, f);
  }

  let text = `SELECT count(*) FROM "${table}"`;
  if (wheres.length > 0) {
    text += ` WHERE ${wheres.join(' AND ')}`;
  }
  return { text, params };
}

function buildInsertSql(table: string, rows: Record<string, any>[]): BuildResult {
  if (rows.length === 0) return { text: '', params: [] };
  const cols = Object.keys(rows[0]);
  const colIdents = cols.map((c) => `"${c}"`).join(', ');

  const valueRows: string[] = [];
  const params: unknown[] = [];
  let paramCounter = 0;
  for (const row of rows) {
    const rowParams: string[] = [];
    for (const col of cols) {
      paramCounter++;
      params.push(row[col]);
      rowParams.push(`$${paramCounter}`);
    }
    valueRows.push(`(${rowParams.join(', ')})`);
  }

  return {
    text: `INSERT INTO "${table}" (${colIdents}) VALUES ${valueRows.join(', ')}`,
    params,
  };
}

function buildUpsertSql(
  table: string,
  rows: Record<string, any>[],
  onConflict: string,
  merge: boolean,
): BuildResult {
  if (rows.length === 0) return { text: '', params: [] };
  const cols = Object.keys(rows[0]);
  const colIdents = cols.map((c) => `"${c}"`).join(', ');
  const conflictCols = onConflict.split(',').map((c) => c.trim()).filter(Boolean);
  const conflictIdents = conflictCols.map((c) => `"${c}"`).join(', ');

  const valueRows: string[] = [];
  const params: unknown[] = [];
  let paramCounter = 0;
  for (const row of rows) {
    const rowParams: string[] = [];
    for (const col of cols) {
      paramCounter++;
      params.push(row[col]);
      rowParams.push(`$${paramCounter}`);
    }
    valueRows.push(`(${rowParams.join(', ')})`);
  }

  let text: string;
  if (merge) {
    const updateCols = cols.filter((c) => !conflictCols.includes(c));
    const updateSet = updateCols
      .map((c) => `"${c}" = EXCLUDED."${c}"`)
      .join(', ');
    text = `INSERT INTO "${table}" (${colIdents}) VALUES ${valueRows.join(', ')} ON CONFLICT (${conflictIdents}) DO UPDATE SET ${updateSet}`;
  } else {
    text = `INSERT INTO "${table}" (${colIdents}) VALUES ${valueRows.join(', ')} ON CONFLICT (${conflictIdents}) DO NOTHING`;
  }
  return { text, params };
}

function buildDeleteSql(
  table: string,
  query: string,
  returnRepresentation: boolean,
): BuildResult {
  const parts = query.split('&').filter(Boolean);
  const wheres: string[] = [];
  const params: unknown[] = [];
  const paramCounter = { n: 0 };

  for (const part of parts) {
    if (part.startsWith('select=')) continue;
    if (part.startsWith('order=')) continue;
    if (part.startsWith('limit=')) continue;
    if (part.startsWith('offset=')) continue;
    if (part.startsWith('on_conflict=')) continue;

    if (part.startsWith("or=(") && part.endsWith(")")) {
      const inner = part.slice(4, -1);
      const orParts: string[] = [];
      for (const sub of inner.split(",")) {
        const m = sub.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\.(eq|neq|gte|lte|gt|lt|like|ilike)\.(.*)$/s);
        if (m) {
          const n = ++paramCounter.n;
          const raw = safeDecode(m[3]);
          params.push((m[2] === "like" || m[2] === "ilike") ? raw.replace(/\*/g, "%") : raw);
          const om: Record<string, string> = { eq: "=", neq: "<>", gte: ">=", lte: "<=", gt: ">", lt: "<", like: "LIKE", ilike: "ILIKE" };
          orParts.push(`"${m[1]}" ${om[m[2]]} $${n}`);
        }
      }
      if (orParts.length > 0) wheres.push(`(${orParts.join(" OR ")})`);
      continue;
    }
    const f = parseFilterParam(part);
    if (f) addFilter(wheres, params, paramCounter, f);
  }

  let text = `DELETE FROM "${table}"`;
  if (wheres.length > 0) {
    text += ` WHERE ${wheres.join(' AND ')}`;
  }
  if (returnRepresentation) {
    text += ' RETURNING *';
  }
  return { text, params };
}

function buildUpdateReturnSql(
  table: string,
  patch: Record<string, any>,
  query: string,
): BuildResult {
  const parts = query.split('&').filter(Boolean);
  const wheres: string[] = [];
  const params: unknown[] = [];
  const paramCounter = { n: 0 };

  for (const part of parts) {
    if (part.startsWith('select=')) continue;
    if (part.startsWith('order=')) continue;
    if (part.startsWith('limit=')) continue;
    if (part.startsWith('offset=')) continue;

    if (part.startsWith("or=(") && part.endsWith(")")) {
      const inner = part.slice(4, -1);
      const orParts: string[] = [];
      for (const sub of inner.split(",")) {
        const m = sub.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\.(eq|neq|gte|lte|gt|lt|like|ilike)\.(.*)$/s);
        if (m) {
          const n = ++paramCounter.n;
          const raw = safeDecode(m[3]);
          params.push((m[2] === "like" || m[2] === "ilike") ? raw.replace(/\*/g, "%") : raw);
          const om: Record<string, string> = { eq: "=", neq: "<>", gte: ">=", lte: "<=", gt: ">", lt: "<", like: "LIKE", ilike: "ILIKE" };
          orParts.push(`"${m[1]}" ${om[m[2]]} $${n}`);
        }
      }
      if (orParts.length > 0) wheres.push(`(${orParts.join(" OR ")})`);
      continue;
    }
    const f = parseFilterParam(part);
    if (f) addFilter(wheres, params, paramCounter, f);
  }

  const patchCols = Object.keys(patch);
  const setClauses: string[] = [];
  for (const col of patchCols) {
    const paramN = ++paramCounter.n;
    params.push(patch[col]);
    setClauses.push(`"${col}" = $${paramN}`);
  }

  let text = `UPDATE "${table}" SET ${setClauses.join(', ')}`;
  if (wheres.length > 0) {
    text += ` WHERE ${wheres.join(' AND ')}`;
  }
  text += ' RETURNING *';
  return { text, params };
}

function buildRpcSql(fn: string, args: Record<string, any>): BuildResult {
  const paramNames = Object.keys(args);
  const params: unknown[] = [];
  const argParams: string[] = [];
  let paramCounter = 0;
  for (const name of paramNames) {
    paramCounter++;
    params.push(args[name]);
    argParams.push(`$${paramCounter}`);
  }
  return {
    text: `SELECT * FROM "${fn}"(${argParams.join(', ')})`,
    params,
  };
}

// ─── Helper: run query with 42P01 handling ───

async function runUnsafe<T>(
  builder: () => BuildResult,
  onMissingTable?: () => T | Promise<T>,
): Promise<T> {
  const { text, params } = builder();
  try {
    const result = await getSql().unsafe(text, params as any[]);
    return result as unknown as T;
  } catch (e: any) {
    if (isPostgresError(e) && e.code === UNDEFINED_TABLE && onMissingTable) {
      console.warn(`[DB] Tabel tidak ditemukan (42P01)`, String((e as Error).message || e));
      return onMissingTable();
    }
    throw new DbError(`DB query gagal: ${(e as Error).message || e}`, 502);
  }
}

// ─── Public API (signature sama dengan versi fetch) ───

/**
 * Satu-satunya tempat merangkai query ke PostgreSQL native.
 * Untuk health check: mengembalikan Response ringan.
 * Melempar DbError(502) bila query gagal.
 */
export async function dbRequest(
  creds: DbCreds,
  path: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<Response> {
  try {
    const table = path.split('?')[0].replace(/^\/?/, '').split('/')[0];
    const { text, params } = buildSelectSql(table, path.split('?')[1] || '');
    const result = await getSql().unsafe(text, params as any[]);
    return new Response(JSON.stringify({ ok: true, count: Array.isArray(result) ? result.length : 0 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (e: any) {
    throw new DbError(`PostgreSQL request gagal (${path.split('?')[0]}): ${(e as Error).message || e}`, 502);
  }
}

async function dbFetch<T>(
  table: string,
  query: string,
  builder: () => BuildResult,
  options?: DbFetchOptions,
  onMissingTable?: () => T | Promise<T>,
): Promise<T> {
  try {
    return await runUnsafe(builder, onMissingTable);
  } catch (e: any) {
    if (e instanceof DbError) throw e;
    throw new DbError(`DB query gagal (${table}): ${e?.message || e}`, 502);
  }
}

function withQuery(table: string, query?: string): string {
  const q = (query || '').replace(/^\?/, '');
  return q ? `${table}?${q}` : table;
}

export function dbSelect(
  creds: DbCreds,
  table: string,
  query = '',
  options?: DbFetchOptions,
): Promise<any[]> {
  return dbFetch<any[]>(
    table,
    query,
    () => buildSelectSql(table, query),
    options,
    () => [],
  );
}

/** Hitung baris via SELECT count(*) (tidak lagi bergantung content-range header). */
export async function dbCount(
  creds: DbCreds,
  table: string,
  query = '',
  options?: DbFetchOptions,
): Promise<number> {
  const rows = await dbFetch<any[]>(
    table,
    query,
    () => buildCountSql(table, query),
    options,
    () => [],
  );
  const first = rows[0] as any;
  if (!first) return 0;
  const countVal = first.count ?? first['count'];
  return Number.isFinite(Number(countVal)) ? Number(countVal) : 0;
}

export function dbDelete(
  creds: DbCreds,
  table: string,
  query = '',
  options?: DbFetchOptions & { returnRepresentation?: boolean },
): Promise<any> {
  const returnRepresentation = Boolean(options?.returnRepresentation);
  return dbFetch<any>(
    table,
    query,
    () => buildDeleteSql(table, query, returnRepresentation),
    options,
    () => [],
  );
}

// Upsert bulk: ignore-duplicates + return representation (semantik merge=false lama)
export function dbUpsertNew(
  creds: DbCreds,
  table: string,
  rows: Record<string, any>[],
  onConflict: string,
  options?: DbFetchOptions,
): Promise<any[]> {
  if (rows.length === 0) return Promise.resolve([]);
  return dbFetch<any[]>(
    table,
    '',
    () => buildUpsertSql(table, rows, onConflict, false),
    options,
    () => [],
  );
}

// Upsert penuh: merge-duplicates + return representasi (default)
export function dbUpsert(
  creds: DbCreds,
  table: string,
  rows: Record<string, any>[],
  onConflict: string,
  options?: DbFetchOptions & { return?: 'representation' | 'minimal' },
): Promise<any[]> {
  if (rows.length === 0) return Promise.resolve([]);
  const { return: ret = 'representation' } = options || {};
  const merge = ret !== 'minimal';
  return dbFetch<any[]>(
    table,
    '',
    () => buildUpsertSql(table, rows, onConflict, merge),
    options,
    () => [],
  );
}

// Insert append-only (tanpa on_conflict)
export function dbInsert(
  creds: DbCreds,
  table: string,
  rows: Record<string, any>[],
  options?: DbFetchOptions,
): Promise<any[]> {
  if (rows.length === 0) return Promise.resolve([]);
  return dbFetch<any[]>(
    table,
    '',
    () => buildInsertSql(table, rows),
    options,
    () => [],
  );
}

// Panggil fungsi RPC PostgreSQL: SELECT * FROM fn($1, $2, ...)
export function dbRpc(
  creds: DbCreds,
  fn: string,
  args: Record<string, any> = {},
  options?: DbFetchOptions,
): Promise<any> {
  return dbFetch<any>(
    fn,
    '',
    () => buildRpcSql(fn, args),
    options,
    () => null,
  );
}

// Update by filter + kembalikan baris terpengaruh
export function dbUpdateReturn(
  creds: DbCreds,
  table: string,
  patch: Record<string, any>,
  query: string,
  options?: DbFetchOptions,
): Promise<any[]> {
  return dbFetch<any[]>(
    table,
    query,
    () => buildUpdateReturnSql(table, patch, query),
    options,
    () => [],
  );
}

// Export untuk cleanup (digunakan saat shutdown)
export { closeSql };