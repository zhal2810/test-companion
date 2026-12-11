import { batchApi2 } from './api2';
import { batchGetUsers } from './batchUsers';
import { SbCreds, sbSelect, sbUpsert } from './supabase';

export interface TurnoverUser {
  userId: string;
  username: string;
  avatarUrl: string;
  source?: 'mu' | 'country' | 'personal';
  country?: string;
  countryCode?: string;
  mu?: string;
  sourceName?: string;
  sourceAvatarUrl?: string;
  quantity: number;
  money: number;
  txCount: number;
  avgPrice: number;
}

export interface TurnoverTrade {
  _id: string;
  itemCode: string;
  quantity: number;
  money: number;
  price: number;
  createdAt: string;
  buyerId: string;
  sellerId: string;
  buyerName: string;
  buyerAvatar: string;
  buyerSource?: 'mu' | 'country' | 'personal';
  buyerCountry?: string;
  sellerName: string;
  sellerAvatar: string;
  sellerSource?: 'mu' | 'country' | 'personal';
  sellerCountry?: string;
}

export interface ItemTurnoverTotals {
  money: number;
  quantity: number;
  txCount: number;
  uniqueBuyers: number;
  uniqueSellers: number;
  avgPrice: number;
}

export interface ItemTurnoverWindow {
  hours: number;
  from: string;
  to: string;
  totals: ItemTurnoverTotals;
  partial: boolean;
}

export interface ItemTurnoverData {
  itemCode: string;
  windowHours: number;
  from: string;
  to: string;
  totals: ItemTurnoverTotals;
  windows?: ItemTurnoverWindow[];
  topBuyers: TurnoverUser[];
  topSellers: TurnoverUser[];
  recent: TurnoverTrade[];
  partial: boolean;
  partialReason: 'page-cap' | 'api-failed' | 'db-gap' | null;
  scanned: number;
  pages: number;
  nextCursor: string | null;
  /** 'db' bila readOnly (tanpa egress api2), 'live' bila scan live. */
  source?: 'db' | 'live';
  /** Bucket DB terakhir (ISO) untuk mode read; null bila tidak diketahui. */
  asOf?: string | null;
  /** Jumlah bucket jam DB yang tercakup dalam window (mode read). */
  buckets?: number;
}

interface TurnoverOptions {
  itemCode: string;
  hours?: number;
  maxPages?: number;
  limit?: number;
  key?: string | null;
  timeoutMs?: number;
  /** Bila diisi, agregat per jam ditulis ke tabel item_turnover (retensi 3 hari). */
  creds?: SbCreds | null;
  /** Creds tabel countries (core) untuk resolve country ID -> nama/kode. */
  countryCreds?: SbCreds | null;
  /** Paksa fetch semua slice window untuk backfill item_turnover_users. */
  backfillUsers?: boolean;
  /** Rolling 60m: pakai live tx saja, jangan agregat bucket Jam UTC dari DB. */
  rolling?: boolean;
  /** DB-only: tanpa scan live api2, tanpa write-through. Untuk Discord. */
  readOnly?: boolean;
  /** Window turunan (jam) yang dihitung dari tx live yang sama. */
  windows?: number[];
}

interface UserAgg {
  quantity: number;
  money: number;
  txCount: number;
  muMoney: number;
  countryMoney: number;
  countryId: string;
  muId: string;
}

const MAX_RECENT = 20;

function toNum(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function txTime(tx: any): number {
  const raw = tx?.createdAt || tx?.offerCreatedAt || tx?.offerAt || 0;
  const t = new Date(raw).getTime();
  return Number.isFinite(t) ? t : 0;
}

// Cursor API = `v2.` + base64url([{t:'date',v:ISO}]) — bisa dibuat sendiri
// supaya paginasi bisa dimulai dari titik waktu mana pun (paralel per slice).
function timeCursor(ms: number): string {
  const raw = JSON.stringify([{ t: 'date', v: new Date(ms).toISOString() }]);
  return `v2.${btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}

function pushAgg(
  map: Map<string, UserAgg>,
  userId: string,
  money: number,
  quantity: number,
  muMoney = 0,
  countryMoney = 0,
  countryId = '',
  muId = '',
): void {
  const entry = map.get(userId) || { quantity: 0, money: 0, txCount: 0, muMoney: 0, countryMoney: 0, countryId: '', muId: '' };
  entry.quantity += quantity;
  entry.money += money;
  entry.txCount += 1;
  entry.muMoney += muMoney;
  entry.countryMoney += countryMoney;
  if (countryId) entry.countryId = countryId;
  if (muId) entry.muId = muId;
  map.set(userId, entry);
}

function rankUsers(map: Map<string, UserAgg>, sort: 'quantity' | 'money'): TurnoverUser[] {
  return [...map.entries()]
    .map(([userId, agg]) => {
      const source: 'mu' | 'country' | 'personal' =
        agg.muMoney > 0 && agg.muMoney >= agg.countryMoney ? 'mu' : agg.countryMoney > 0 ? 'country' : 'personal';
      return {
        userId,
        username: '',
        avatarUrl: '',
        source,
        country: source === 'country' ? agg.countryId : '',
        mu: source === 'mu' ? (agg.muId || 'MU') : '',
        quantity: agg.quantity,
        money: agg.money,
        txCount: agg.txCount,
        avgPrice: agg.quantity > 0 ? agg.money / agg.quantity : 0,
      };
    })
    .sort((a, b) => (sort === 'money' ? b.money - a.money : b.quantity - a.quantity) || b.money - a.money)
    .slice(0, 10);
}

export async function fetchItemTurnover(options: TurnoverOptions): Promise<ItemTurnoverData> {
  const itemCode = String(options.itemCode || '').trim();
  const hours = Math.max(1, Math.min(Number(options.hours) || 24, 168));
  const maxPages = Math.max(1, Math.min(Number(options.maxPages) || 10, options.backfillUsers ? 120 : 40));
  const limit = Math.max(1, Math.min(Number(options.limit) || 100, 100));
  const timeoutMs = Number(options.timeoutMs) || 10000;
  const rolling = !!options.rolling;
  const windowHours = [...new Set((options.windows || [])
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n) && n >= 1 && n <= hours))]
    .sort((a, b) => a - b);
  const now = Date.now();
  const fromMs = now - hours * 3600 * 1000;
  const from = new Date(fromMs).toISOString();
  const to = new Date(now).toISOString();
  const itemLower = itemCode.toLowerCase();

  // 1. Coba ambil data agregat dari DB dulu (hemat API). Rolling mode wajib live.
  let dbRows: any[] = [];
  if (!rolling && options.creds) {
    try {
      dbRows = await sbSelect(
        options.creds,
        'item_turnover',
        `item_code=eq.${itemCode}&bucket_start=gte.${from}&select=bucket_start,money,quantity,tx_count,buyer_count,seller_count`,
      ).catch(() => []);
    } catch (err) {
      console.error('[item_turnover] gagal baca DB:', err);
    }
  }

  const dbBuckets = new Set(dbRows.map((r) => new Date(r.bucket_start).getTime()));
  const latestDbBucket = dbRows.length ? Math.max(...dbRows.map((r) => new Date(r.bucket_start).getTime())) : 0;

  // Mode readOnly (Discord): DB saja. Tanpa bucket DB tidak ada yang bisa
  // disajikan — lempar agar pemanggil bisa fallback ke compute live.
  const readOnly = !!options.readOnly && !rolling;
  if (readOnly && dbRows.length === 0) {
    throw new Error('data turnover di DB kosong');
  }

  // 2. Tentukan slice mana yang perlu ditarik dari live API.
  // Slice ditarik jika: (a) tidak ada di DB, atau (b) jam berjalan (paling baru).
  const MAX_SLICES = 48;
  const sliceMs = Math.max(0.5, hours / MAX_SLICES) * 3600 * 1000;
  const sliceEnds: number[] = [];
  if (!readOnly) {
    for (let end = now; end > fromMs; end -= sliceMs) {
      const bucketOfSlice = Math.floor(end / 3600000) * 3600000;
      // Jam berjalan (terakhir) WAJIB live. Sisanya kalau sudah ada di DB, skip.
      if (options.backfillUsers || bucketOfSlice >= latestDbBucket || !dbBuckets.has(bucketOfSlice)) {
        sliceEnds.push(end);
      }
    }
  }

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  interface SliceState {
    start: number;
    end: number;
    cursor: string | null;
    items: any[];
    pages: number;
    partial: boolean;
    failed: boolean;
    done: boolean;
  }

  const sliceStates: SliceState[] = sliceEnds.map((end, index) => ({
    start: Math.max(fromMs, end - sliceMs),
    end,
    cursor: index === 0 ? null : timeCursor(end),
    items: [],
    pages: 0,
    partial: false,
    failed: false,
    done: false,
  }));

  // Batch tRPC dihitung SATU request oleh rate limit (500/menit dengan key).
  // Jadi tarik halaman ke-N semua slice dalam satu batch per ronde — bukan
  // 8 request paralel per halaman yang gampang kena 429.
  const applyPage = (slice: SliceState, json: any) => {
    slice.pages += 1;
    const data = json?.result?.data;
    const items = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
    const nextCursor = data?.nextCursor ? String(data.nextCursor) : null;
    let reached = false;
    for (const tx of items) {
      const t = txTime(tx);
      if (t > 0 && t < slice.start) { reached = true; break; }
      if (t > 0 && t > slice.end + 60000) continue;
      slice.items.push(tx);
    }
    if (reached || !nextCursor || nextCursor === slice.cursor) {
      slice.done = true;
      return;
    }
    slice.cursor = nextCursor;
  };

  for (let round = 0; round < maxPages; round++) {
    const active = sliceStates.filter((slice) => !slice.done);
    if (active.length === 0) break;

    const calls = active.map((slice) => ({
      procedure: 'transaction.getPaginatedTransactions',
      input: {
        itemCode,
        transactionType: 'trading',
        limit,
        ...(slice.cursor ? { cursor: slice.cursor } : {}),
      },
    }));

    let results: any[] | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await batchApi2(calls, options.key ?? null, timeoutMs);
      if (res.some((entry) => entry)) { results = res; break; }
      if (attempt < 2) await sleep(250 * (attempt + 1));
    }

    if (!results) {
      for (const slice of active) {
        slice.failed = true;
        slice.partial = true;
        slice.done = true;
      }
      break;
    }

    // Batch bisa sukses sebagian: retry sekali untuk slot yang null.
    const retryIndexes = active.map((_, i) => i).filter((i) => !results![i]);
    if (retryIndexes.length > 0) {
      const retryCalls = retryIndexes.map((i) => calls[i]);
      const retried = await batchApi2(retryCalls, options.key ?? null, timeoutMs);
      retryIndexes.forEach((originalIndex, k) => {
        if (retried[k]) results![originalIndex] = retried[k];
      });
    }

    active.forEach((slice, i) => {
      const json = results![i];
      if (!json) {
        slice.failed = true;
        slice.partial = true;
        slice.done = true;
        return;
      }
      applyPage(slice, json);
    });

    if (round === maxPages - 1) {
      for (const slice of active) {
        if (!slice.done) {
          slice.partial = true;
          slice.done = true;
        }
      }
    }
  }

  const slices = sliceStates.map((slice) => ({
    items: slice.items,
    pages: slice.pages,
    partial: slice.partial,
    failed: slice.failed,
  }));

  // Sebuah bucket jam hanya boleh ditulis kalau SEMUA slice 30 menit yang
  // menutupinya selesai penuh. Request boleh parsial (mis. satu slice kena
  // page-cap), tapi bucket lain yang sudah lengkap tetap disimpan supaya
  // item bervolume tinggi tidak kehilangan seluruh write-through.
  const isSliceComplete = (slice: SliceState): boolean =>
    slice.done && !slice.partial && !slice.failed;
  const bucketHasFullLive = (bucket: number): boolean => {
    const parts = sliceStates.filter((slice) => slice.end > bucket && slice.start < bucket + 3600000);
    return parts.length > 0 && parts.every(isSliceComplete);
  };
  const isWritableBucket = (bucket: number, nowMs2: number): boolean =>
    bucket >= fromMs &&
    bucket + 3600000 <= nowMs2 - 60000 &&
    (dbBuckets.has(bucket) || bucketHasFullLive(bucket));

  // Semua slice gagal → baru lempar error (UI bisa tampilkan "coba lagi").
  // Mode readOnly tidak punya slice (merged kosong) — jangan ikut aturan ini.
  if (!readOnly && slices.every((slice) => slice.pages === 0)) {
    throw new Error('Gagal mengambil transaksi turnover');
  }

  // Gabung + dedupe (batas slice bisa overlap 1 tx) lalu urutkan terbaru dulu.
  const seen = new Set<string>();
  const merged: any[] = [];
  for (const slice of slices) {
    for (const tx of slice.items) {
      const t = txTime(tx);
      if (t > 0 && t < fromMs) continue;
      const id = String(tx?._id || tx?.id || `${t}-${tx?.buyerId}-${tx?.sellerId}-${tx?.money}-${tx?.quantity}`);
      if (seen.has(id)) continue;
      seen.add(id);
      merged.push(tx);
    }
  }
  merged.sort((a, b) => txTime(b) - txTime(a));

  const pages = slices.reduce((sum, slice) => sum + slice.pages, 0);
  const apiFailed = slices.some((slice) => slice.failed);
  const pageCapHit = slices.some((slice) => slice.partial && !slice.failed);
  // readOnly: parsial bila ada bucket jam selesai yang hilang dari window.
  const dbGap = readOnly && dbBuckets.size < Math.max(1, hours - 1);
  const partial = apiFailed || pageCapHit || dbGap;
  const partialReason: 'page-cap' | 'api-failed' | 'db-gap' | null = pageCapHit
    ? 'page-cap'
    : apiFailed
      ? 'api-failed'
      : dbGap
        ? 'db-gap'
        : null;

  const summarizeWindow = (wh: number): ItemTurnoverWindow => {
    const startMs = now - wh * 3600 * 1000;
    let money = 0;
    let quantity = 0;
    let txCount = 0;
    const buyers = new Set<string>();
    const sellers = new Set<string>();
    for (const tx of merged) {
      const t = txTime(tx);
      if (t < startMs || t > now) continue;
      money += toNum(tx?.money);
      quantity += toNum(tx?.quantity);
      txCount += 1;
      const buyerId = String(tx?.buyerId || '');
      const sellerId = String(tx?.sellerId || '');
      if (buyerId) buyers.add(buyerId);
      if (sellerId) sellers.add(sellerId);
    }
    return {
      hours: wh,
      from: new Date(startMs).toISOString(),
      to,
      totals: {
        money,
        quantity,
        txCount,
        uniqueBuyers: buyers.size,
        uniqueSellers: sellers.size,
        avgPrice: quantity > 0 ? money / quantity : 0,
      },
      partial,
    };
  };
  const rollingWindows = windowHours.map(summarizeWindow);
  const rollingTotals = rolling ? summarizeWindow(hours).totals : null;

  const buyerAgg = new Map<string, UserAgg>();
  const sellerAgg = new Map<string, UserAgg>();
  const hourAgg = new Map<number, { money: number; quantity: number; txCount: number; buyers: Set<string>; sellers: Set<string> }>();
  const recentRaw: any[] = [];
  let totalMoney = 0;
  let totalQuantity = 0;
  let totalTx = 0;
  let scanned = 0;

  // 4. Gabungkan data DB (historical)
  for (const row of dbRows) {
    const bucket = new Date(row.bucket_start).getTime();
    totalMoney += Number(row.money);
    totalQuantity += Number(row.quantity);
    totalTx += Number(row.tx_count);
    // Agregat DB tidak punya daftar user ID, jadi kita tidak bisa update buyerAgg/sellerAgg dari sini.
    // Ini konsekuensi penghematan: top buyers/sellers hanya dari data live yang ditarik.
    hourAgg.set(bucket, {
      money: Number(row.money),
      quantity: Number(row.quantity),
      txCount: Number(row.tx_count),
      buyers: new Set(),
      sellers: new Set(),
    });
  }

  // 5. Gabungkan data Live
  let latestBucketReset = false;
  for (const tx of merged) {
    const t = txTime(tx);
    const code = String(tx?.itemCode || itemCode).toLowerCase();
    if (code !== itemLower) continue;
    const bucket = Math.floor(t / 3600000) * 3600000;

    // Jika data jam ini sudah ada di DB dan BUKAN jam berjalan, jangan double count.
    // (Kecuali jam berjalan/terbaru yang memang kita tarik live untuk update).
    if (dbBuckets.has(bucket) && bucket < latestDbBucket) continue;
    // Partial + bucket terbaru sudah di DB: pertahankan DB, hindari double-count.
    if (partial && dbBuckets.has(bucket) && bucket === latestDbBucket) continue;

    const money = toNum(tx?.money);
    const quantity = toNum(tx?.quantity);
    const buyerId = String(tx?.buyerId || '');
    const sellerId = String(tx?.sellerId || '');
    const bMu = String(tx?.buyerMuId || '');
    const bCountry = String(tx?.buyerCountryId || '');
    const sMu = String(tx?.sellerMuId || '');
    const sCountry = String(tx?.sellerCountryId || '');
    if (buyerId) pushAgg(buyerAgg, buyerId, money, quantity, bMu ? money : 0, !bMu && bCountry ? money : 0, !bMu ? bCountry : '', bMu);
    if (sellerId) pushAgg(sellerAgg, sellerId, money, quantity, sMu ? money : 0, !sMu && sCountry ? money : 0, !sMu ? sCountry : '', sMu);

    // Bucket berjalan (latestDbBucket) di-seed dari DB: reset sekali lalu isi ulang dari live.
    if (bucket === latestDbBucket && dbBuckets.has(bucket) && !latestBucketReset) {
      hourAgg.set(bucket, { money: 0, quantity: 0, txCount: 0, buyers: new Set<string>(), sellers: new Set<string>() });
      latestBucketReset = true;
    }

    // Update total (hanya jika belum dihitung dari DB)
    const hour = hourAgg.get(bucket) || { money: 0, quantity: 0, txCount: 0, buyers: new Set<string>(), sellers: new Set<string>() };

    // Jika bucket ini baru (tidak ada di DB), tambahkan ke total utama.
    if (!dbBuckets.has(bucket)) {
      totalMoney += money;
      totalQuantity += quantity;
      totalTx += 1;
    }

    hour.money += money;
    hour.quantity += quantity;
    hour.txCount += 1;
    if (buyerId) hour.buyers.add(buyerId);
    if (sellerId) hour.sellers.add(sellerId);
    hourAgg.set(bucket, hour);

    if (recentRaw.length < MAX_RECENT) recentRaw.push(tx);
    scanned += 1;
  }

  // Rekalkulasi total agar akurat (DB historical + Live update)
  totalMoney = 0;
  totalQuantity = 0;
  totalTx = 0;
  let uniqueBuyersCount = buyerAgg.size;
  let uniqueSellersCount = sellerAgg.size;

  for (const [bucket, agg] of hourAgg) {
    if (bucket < fromMs) continue;
    totalMoney += agg.money;
    totalQuantity += agg.quantity;
    totalTx += agg.txCount;
  }

  // 6. Write-through agregat user (item_turnover_users)
  if (!readOnly && !rolling && options.creds && (buyerAgg.size > 0 || sellerAgg.size > 0)) {
    const nowMs2 = Date.now();
    const userRows: any[] = [];
    
    // Karena kita perlu per jam (bucket), re-iterate merged tx.
    const hourUserAgg = new Map<number, Map<string, {
      bM: number, bQ: number, bT: number, bMuM: number, bCM: number, bCid: string,
      sM: number, sQ: number, sT: number, sMuM: number, sCM: number, sCid: string,
    }>>();

    for (const tx of merged) {
      const t = txTime(tx);
      const bucket = Math.floor(t / 3600000) * 3600000;
      const bId = String(tx?.buyerId || '');
      const sId = String(tx?.sellerId || '');
      const money = toNum(tx?.money);
      const quantity = toNum(tx?.quantity);
      const bMu = String(tx?.buyerMuId || '');
      const bCountry = String(tx?.buyerCountryId || '');
      const sMu = String(tx?.sellerMuId || '');
      const sCountry = String(tx?.sellerCountryId || '');
      
      if (bId) {
        const h = hourUserAgg.get(bucket) || new Map();
        const u = h.get(bId) || { bM:0, bQ:0, bT:0, bMuM:0, bCM:0, bCid:'', sM:0, sQ:0, sT:0, sMuM:0, sCM:0, sCid:'' };
        u.bM += money; u.bQ += quantity; u.bT += 1;
        if (bMu) u.bMuM += money;
        else if (bCountry) { u.bCM += money; u.bCid = bCountry; }
        h.set(bId, u);
        hourUserAgg.set(bucket, h);
      }
      if (sId) {
        const h = hourUserAgg.get(bucket) || new Map();
        const u = h.get(sId) || { bM:0, bQ:0, bT:0, bMuM:0, bCM:0, bCid:'', sM:0, sQ:0, sT:0, sMuM:0, sCM:0, sCid:'' };
        u.sM += money; u.sQ += quantity; u.sT += 1;
        if (sMu) u.sMuM += money;
        else if (sCountry) { u.sCM += money; u.sCid = sCountry; }
        h.set(sId, u);
        hourUserAgg.set(bucket, h);
      }
    }

    for (const [bucket, users] of hourUserAgg) {
      // Jangan tulis agregat user dari bucket yang slice-nya belum lengkap.
      if (!(bucket >= fromMs && bucket + 3600000 <= nowMs2 - 60000 && bucketHasFullLive(bucket))) continue;
      for (const [userId, agg] of users) {
        userRows.push({
          item_code: itemCode,
          bucket_start: new Date(bucket).toISOString(),
          user_id: userId,
          buy_money: agg.bM, buy_quantity: agg.bQ, buy_tx_count: agg.bT,
          buy_mu_money: agg.bMuM, buy_country_money: agg.bCM, buy_country_id: agg.bCid,
          sell_money: agg.sM, sell_quantity: agg.sQ, sell_tx_count: agg.sT,
          sell_mu_money: agg.sMuM, sell_country_money: agg.sCM, sell_country_id: agg.sCid,
          updated_at: new Date(nowMs2).toISOString(),
        });
      }
    }

    if (userRows.length > 0) {
      try {
        await sbUpsert(options.creds, 'item_turnover_users', userRows, 'item_code,bucket_start,user_id');
      } catch (err) {
        console.error('[item_turnover_users] gagal simpan:', err);
      }
    }
  }

  // 7. Write-through agregat jam (item_turnover) — retensi 3 hari via cron.
  if (!readOnly && !rolling && options.creds && hourAgg.size > 0) {
    const nowMs2 = Date.now();
    const rows = [...hourAgg.entries()]
      .filter(([bucket]) => isWritableBucket(bucket, nowMs2))
      .map(([bucket, agg]) => ({
        item_code: itemCode,
        bucket_start: new Date(bucket).toISOString(),
        money: agg.money,
        quantity: agg.quantity,
        tx_count: agg.txCount,
        buyer_count: agg.buyers.size,
        seller_count: agg.sellers.size,
        avg_price: agg.quantity > 0 ? agg.money / agg.quantity : 0,
        updated_at: new Date(nowMs2).toISOString(),
      }));
    if (rows.length > 0) {
      try {
        await sbUpsert(options.creds, 'item_turnover', rows, 'item_code,bucket_start');
      } catch (err) {
        console.error('[item_turnover] gagal simpan agregat:', err);
      }
    }
  }

  // Prefer item_turnover_users (full window aggregate) over live-only buyerAgg/sellerAgg.
  let topBuyers: TurnoverUser[] = [];
  let topSellers: TurnoverUser[] = [];
  const currentHourStart = Math.floor(now / 3600000) * 3600000;
  let usedDbUsers = false;
  // Untuk totals mode readOnly: unique buyer/seller sebenarnya dari DB users.
  let dbUniqueBuyers = 0;
  let dbUniqueSellers = 0;
  let dbUserRowCount = 0;
  if (!rolling && options.creds) {
    try {
      const userRows: any[] = [];
      for (let offset = 0; offset < 20000; offset += 1000) {
        const chunk = await sbSelect(
          options.creds,
          'item_turnover_users',
          `item_code=eq.${encodeURIComponent(itemCode)}&bucket_start=gte.${encodeURIComponent(from)}&select=user_id,buy_money,buy_quantity,buy_tx_count,buy_mu_money,buy_country_money,buy_country_id,sell_money,sell_quantity,sell_tx_count,sell_mu_money,sell_country_money,sell_country_id,bucket_start&order=bucket_start.asc,user_id.asc&limit=1000&offset=${offset}`,
        ).catch(() => []);
        if (!Array.isArray(chunk) || chunk.length === 0) break;
        userRows.push(...chunk);
        if (chunk.length < 1000) break;
      }
      if (Array.isArray(userRows) && userRows.length > 0) {
        const dbBuy = new Map<string, UserAgg>();
        const dbSell = new Map<string, UserAgg>();
        for (const row of userRows) {
          const uid = String(row?.user_id || '');
          if (!uid) continue;
          const bucket = new Date(row?.bucket_start || 0).getTime();
          // Skip running hour from DB; merge live running hour below to avoid double-count.
          if (bucket >= currentHourStart) continue;
          const bMoney = toNum(row?.buy_money);
          const bQty = toNum(row?.buy_quantity);
          const bTx = Math.round(toNum(row?.buy_tx_count));
          const sMoney = toNum(row?.sell_money);
          const sQty = toNum(row?.sell_quantity);
          const sTx = Math.round(toNum(row?.sell_tx_count));
          if (bMoney > 0 || bQty > 0 || bTx > 0) {
            const e = dbBuy.get(uid) || { quantity: 0, money: 0, txCount: 0, muMoney: 0, countryMoney: 0, countryId: '', muId: '' };
            e.quantity += bQty; e.money += bMoney; e.txCount += bTx;
            e.muMoney += toNum(row?.buy_mu_money);
            e.countryMoney += toNum(row?.buy_country_money);
            if (row?.buy_country_id) e.countryId = String(row.buy_country_id);
            dbBuy.set(uid, e);
          }
          if (sMoney > 0 || sQty > 0 || sTx > 0) {
            const e = dbSell.get(uid) || { quantity: 0, money: 0, txCount: 0, muMoney: 0, countryMoney: 0, countryId: '', muId: '' };
            e.quantity += sQty; e.money += sMoney; e.txCount += sTx;
            e.muMoney += toNum(row?.sell_mu_money);
            e.countryMoney += toNum(row?.sell_country_money);
            if (row?.sell_country_id) e.countryId = String(row.sell_country_id);
            dbSell.set(uid, e);
          }
        }
        // Merge live running-hour txs (and any live txs in window) for freshness.
        for (const tx of merged) {
          const t = txTime(tx);
          const bucket = Math.floor(t / 3600000) * 3600000;
          if (bucket < currentHourStart) continue;
          if (t < fromMs) continue;
          const money = toNum(tx?.money);
          const quantity = toNum(tx?.quantity);
          const buyerId = String(tx?.buyerId || '');
          const sellerId = String(tx?.sellerId || '');
          const bMu = String(tx?.buyerMuId || '');
          const bCountry = String(tx?.buyerCountryId || '');
          const sMu = String(tx?.sellerMuId || '');
          const sCountry = String(tx?.sellerCountryId || '');
          if (buyerId) pushAgg(dbBuy, buyerId, money, quantity, bMu ? money : 0, !bMu && bCountry ? money : 0, !bMu ? bCountry : '', bMu);
          if (sellerId) pushAgg(dbSell, sellerId, money, quantity, sMu ? money : 0, !sMu && sCountry ? money : 0, !sMu ? sCountry : '', sMu);
        }
        topBuyers = rankUsers(dbBuy, 'quantity');
        topSellers = rankUsers(dbSell, 'money');
        usedDbUsers = true;
        dbUniqueBuyers = dbBuy.size;
        dbUniqueSellers = dbSell.size;
        dbUserRowCount = userRows.length;
      }
    } catch (err) {
      console.error('[item_turnover_users] gagal baca agregat:', err);
    }
  }
  if (!usedDbUsers) {
    topBuyers = rankUsers(buyerAgg, 'quantity');
    topSellers = rankUsers(sellerAgg, 'money');
  }
  const userIds = [
    ...topBuyers.map((u) => u.userId),
    ...topSellers.map((u) => u.userId),
    ...recentRaw.flatMap((tx) => [String(tx?.buyerId || ''), String(tx?.sellerId || '')]),
  ].filter(Boolean);
  const users = await batchGetUsers([...new Set(userIds)], 10000, options.creds);
  const nameOf = (id: string) => {
    const user = users.get(id);
    return user?.username || id.slice(0, 8) || 'Unknown';
  };
  const avatarOf = (id: string) => users.get(id)?.avatarUrl || '';

  const countryIds = new Set<string>();
  for (const u of [...topBuyers, ...topSellers]) {
    if (u.source === 'country' && u.country) countryIds.add(u.country);
  }
  for (const tx of recentRaw) {
    const bMu = String(tx?.buyerMuId || '');
    const bCountry = String(tx?.buyerCountryId || '');
    const sMu = String(tx?.sellerMuId || '');
    const sCountry = String(tx?.sellerCountryId || '');
    if (!bMu && bCountry) countryIds.add(bCountry);
    if (!sMu && sCountry) countryIds.add(sCountry);
  }
  const countryInfo = new Map<string, { code: string; name: string }>();
  if (options.countryCreds && countryIds.size > 0) {
    try {
      const ids = [...countryIds].map((id) => encodeURIComponent(id)).join(',');
      const rows = await sbSelect(options.countryCreds, 'countries', `country_id=in.(${ids})&select=country_id,name,code`);
      for (const row of rows || []) {
        const id = String(row?.country_id || '');
        if (!id) continue;
        const code = String(row?.code || '').toUpperCase();
        const name = String(row?.name || code || 'Country');
        countryInfo.set(id, { code, name });
      }
    } catch (err) {
      console.error('[item_turnover] gagal resolve countries:', err);
    }
  }
  const countryLabel = (id: string) => {
    const c = countryInfo.get(id);
    return c ? (c.code || c.name) : 'Country';
  };

  const muIds = new Set<string>();
  for (const u of [...topBuyers, ...topSellers]) {
    if (u.source === 'mu' && u.mu && u.mu !== 'MU') muIds.add(u.mu);
  }
  for (const tx of recentRaw) {
    const bMu = String(tx?.buyerMuId || '');
    const sMu = String(tx?.sellerMuId || '');
    if (bMu) muIds.add(bMu);
    if (sMu) muIds.add(sMu);
  }
  const muNames = new Map<string, string>();
  const muAvatars = new Map<string, string>();
  // readOnly: jangan egress ke api2 untuk resolve MU — label fallback 'MU'.
  if (!readOnly && muIds.size > 0) {
    try {
      const calls = [...muIds].map((muId) => ({ procedure: 'mu.getById', input: { muId } }));
      const results = await batchApi2(calls, options.key ?? null, timeoutMs);
      [...muIds].forEach((muId, i) => {
        const data = results[i]?.result?.data;
        if (!data) return;
        const name = String(data?.name || 'MU');
        muNames.set(muId, name);
        const av = String(data?.avatarUrl || '');
        if (av) muAvatars.set(muId, av);
      });
    } catch (err) {
      console.error('[item_turnover] gagal resolve MU:', err);
    }
  }
  const muLabel = (id: string) => muNames.get(id) || 'MU';

  const withUser = (user: TurnoverUser): TurnoverUser => {
    const cInfo = user.source === 'country' && user.country ? countryInfo.get(user.country) : undefined;
    const countryCode = cInfo?.code || '';
    const countryName = cInfo?.name || (user.source === 'country' && user.country ? countryLabel(user.country) : '');
    const mu = user.source === 'mu' && user.mu ? muLabel(user.mu) : '';
    const muId = user.source === 'mu' ? user.mu : '';
    return {
      ...user,
      username: nameOf(user.userId),
      avatarUrl: avatarOf(user.userId),
      country: countryName,
      countryCode,
      mu,
      sourceName: user.source === 'country' ? countryName : user.source === 'mu' ? mu : nameOf(user.userId),
      sourceAvatarUrl: user.source === 'mu' ? (muAvatars.get(String(muId || '')) || '') : '',
    };
  };

  const recent: TurnoverTrade[] = recentRaw.map((tx) => {
    const buyerId = String(tx?.buyerId || '');
    const sellerId = String(tx?.sellerId || '');
    const money = toNum(tx?.money);
    const quantity = toNum(tx?.quantity);
    const bMu = String(tx?.buyerMuId || '');
    const bCountry = String(tx?.buyerCountryId || '');
    const sMu = String(tx?.sellerMuId || '');
    const sCountry = String(tx?.sellerCountryId || '');
    const buyerSource: 'mu' | 'country' | 'personal' = bMu ? 'mu' : bCountry ? 'country' : 'personal';
    const sellerSource: 'mu' | 'country' | 'personal' = sMu ? 'mu' : sCountry ? 'country' : 'personal';
    return {
      _id: String(tx?._id || tx?.id || ''),
      itemCode: String(tx?.itemCode || itemCode),
      quantity,
      money,
      price: quantity > 0 ? money / quantity : 0,
      createdAt: String(tx?.createdAt || tx?.offerAt || ''),
      buyerId,
      sellerId,
      buyerName: nameOf(buyerId),
      buyerAvatar: avatarOf(buyerId),
      buyerSource,
      buyerCountry: buyerSource === 'country' ? countryLabel(bCountry) : '',
      sellerName: nameOf(sellerId),
      sellerAvatar: avatarOf(sellerId),
      sellerSource,
      sellerCountry: sellerSource === 'country' ? countryLabel(sCountry) : '',
    };
  });

  return {
    itemCode,
    windowHours: hours,
    from,
    to,
    totals: rollingTotals ?? {
      money: totalMoney,
      quantity: totalQuantity,
      txCount: totalTx,
      uniqueBuyers: readOnly && usedDbUsers ? dbUniqueBuyers : buyerAgg.size,
      uniqueSellers: readOnly && usedDbUsers ? dbUniqueSellers : sellerAgg.size,
      avgPrice: totalQuantity > 0 ? totalMoney / totalQuantity : 0,
    },
    ...(rollingWindows.length > 0 ? { windows: rollingWindows } : {}),
    topBuyers: topBuyers.map(withUser),
    topSellers: topSellers.map(withUser),
    recent,
    partial,
    partialReason,
    scanned: readOnly ? dbUserRowCount : scanned,
    pages,
    nextCursor: null,
    source: readOnly ? 'db' : 'live',
    asOf: latestDbBucket ? new Date(latestDbBucket).toISOString() : null,
    buckets: dbBuckets.size,
  };
}
