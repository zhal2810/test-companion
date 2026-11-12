import { callApi2OrCommunity } from './api2';
import { batchGetUsers } from './batchUsers';
import { SbCreds, sbUpsert } from './supabase';

export interface TurnoverUser {
  userId: string;
  username: string;
  avatarUrl: string;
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
  sellerName: string;
  sellerAvatar: string;
}

export interface ItemTurnoverData {
  itemCode: string;
  windowHours: number;
  from: string;
  to: string;
  totals: {
    money: number;
    quantity: number;
    txCount: number;
    uniqueBuyers: number;
    uniqueSellers: number;
    avgPrice: number;
  };
  topBuyers: TurnoverUser[];
  topSellers: TurnoverUser[];
  recent: TurnoverTrade[];
  partial: boolean;
  scanned: number;
  pages: number;
  nextCursor: string | null;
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
}

interface UserAgg {
  quantity: number;
  money: number;
  txCount: number;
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

function pushAgg(map: Map<string, UserAgg>, userId: string, money: number, quantity: number): void {
  const entry = map.get(userId) || { quantity: 0, money: 0, txCount: 0 };
  entry.quantity += quantity;
  entry.money += money;
  entry.txCount += 1;
  map.set(userId, entry);
}

function rankUsers(map: Map<string, UserAgg>, sort: 'quantity' | 'money'): TurnoverUser[] {
  return [...map.entries()]
    .map(([userId, agg]) => ({
      userId,
      username: '',
      avatarUrl: '',
      quantity: agg.quantity,
      money: agg.money,
      txCount: agg.txCount,
      avgPrice: agg.quantity > 0 ? agg.money / agg.quantity : 0,
    }))
    .sort((a, b) => (sort === 'money' ? b.money - a.money : b.quantity - a.quantity) || b.money - a.money)
    .slice(0, 10);
}

export async function fetchItemTurnover(options: TurnoverOptions): Promise<ItemTurnoverData> {
  const itemCode = String(options.itemCode || '').trim();
  const hours = Math.max(1, Math.min(Number(options.hours) || 24, 168));
  const maxPages = Math.max(1, Math.min(Number(options.maxPages) || 10, 25));
  const limit = Math.max(1, Math.min(Number(options.limit) || 100, 100));
  const timeoutMs = Number(options.timeoutMs) || 10000;
  const now = Date.now();
  const fromMs = now - hours * 3600 * 1000;
  const from = new Date(fromMs).toISOString();
  const to = new Date(now).toISOString();
  const itemLower = itemCode.toLowerCase();

  // API resmi maksimal 100 tx/halaman dan 24 jam item ramai bisa >3.000 tx.
  // Solusi: pecah window jadi beberapa slice waktu, tiap slice mulai dari
  // cursor timestamp sendiri → halaman bisa ditarik PARALEL (cursor date-only).
  const MAX_SLICES = 8;
  const sliceMs = Math.max(3, Math.ceil(hours / MAX_SLICES)) * 3600 * 1000;
  const sliceEnds: number[] = [];
  for (let end = now; end > fromMs; end -= sliceMs) sliceEnds.push(end);

  const fetchSlice = async (sliceStart: number, sliceEnd: number, isNewest: boolean) => {
    let cursor: string | null = isNewest ? null : timeCursor(sliceEnd);
    const out: any[] = [];
    let pageCount = 0;
    let hitLimit = false;
    for (let page = 0; page < maxPages; page++) {
      const input: Record<string, any> = { itemCode, transactionType: 'trading', limit };
      if (cursor) input.cursor = cursor;
      let json = await callApi2OrCommunity('transaction.getPaginatedTransactions', input, options.key ?? null, timeoutMs);
      if (!json) {
        // Retry sekali — API resmi kadang menolak burst request.
        json = await callApi2OrCommunity('transaction.getPaginatedTransactions', input, options.key ?? null, timeoutMs);
      }
      if (!json) {
        hitLimit = true;
        break;
      }
      pageCount += 1;
      const data = json?.result?.data;
      const items = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
      const nextCursor = data?.nextCursor ? String(data.nextCursor) : null;
      let reached = false;
      for (const tx of items) {
        const t = txTime(tx);
        if (t > 0 && t < sliceStart) { reached = true; break; }
        if (t > 0 && t > sliceEnd + 60000) continue;
        out.push(tx);
      }
      if (reached || !nextCursor || nextCursor === cursor) break;
      cursor = nextCursor;
      if (page === maxPages - 1) hitLimit = true;
    }
    return { items: out, pages: pageCount, partial: hitLimit };
  };

  const slices = await Promise.all(
    sliceEnds.map(async (end, index) => {
      try {
        return await fetchSlice(Math.max(fromMs, end - sliceMs), end, index === 0);
      } catch {
        return { items: [] as any[], pages: 0, partial: true };
      }
    }),
  );

  // Semua slice gagal → baru lempar error (UI bisa tampilkan "coba lagi").
  if (slices.every((slice) => slice.pages === 0)) {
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
  let partial = slices.some((slice) => slice.partial);

  const buyerAgg = new Map<string, UserAgg>();
  const sellerAgg = new Map<string, UserAgg>();
  const hourAgg = new Map<number, { money: number; quantity: number; txCount: number; buyers: Set<string>; sellers: Set<string> }>();
  const recentRaw: any[] = [];
  let totalMoney = 0;
  let totalQuantity = 0;
  let totalTx = 0;
  let scanned = 0;

  for (const tx of merged) {
    const t = txTime(tx);
    const code = String(tx?.itemCode || itemCode).toLowerCase();
    if (code !== itemLower) continue;
    const money = toNum(tx?.money);
    const quantity = toNum(tx?.quantity);
    const buyerId = String(tx?.buyerId || '');
    const sellerId = String(tx?.sellerId || '');
    if (buyerId) pushAgg(buyerAgg, buyerId, money, quantity);
    if (sellerId) pushAgg(sellerAgg, sellerId, money, quantity);
    totalMoney += money;
    totalQuantity += quantity;
    totalTx += 1;
    if (t > 0) {
      const bucket = Math.floor(t / 3600000) * 3600000;
      const hour = hourAgg.get(bucket) || { money: 0, quantity: 0, txCount: 0, buyers: new Set<string>(), sellers: new Set<string>() };
      hour.money += money;
      hour.quantity += quantity;
      hour.txCount += 1;
      if (buyerId) hour.buyers.add(buyerId);
      if (sellerId) hour.sellers.add(sellerId);
      hourAgg.set(bucket, hour);
    }
    if (recentRaw.length < MAX_RECENT) recentRaw.push(tx);
    scanned += 1;
  }

  // Write-through agregat jam yang sudah lengkap (retensi 3 hari via cron).
  if (options.creds && hourAgg.size > 0) {
    const nowMs2 = Date.now();
    const rows = [...hourAgg.entries()]
      .filter(([bucket]) => bucket >= fromMs && bucket + 3600000 <= nowMs2 - 60000)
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

  const topBuyers = rankUsers(buyerAgg, 'quantity');
  const topSellers = rankUsers(sellerAgg, 'money');
  const userIds = [
    ...topBuyers.map((u) => u.userId),
    ...topSellers.map((u) => u.userId),
    ...recentRaw.flatMap((tx) => [String(tx?.buyerId || ''), String(tx?.sellerId || '')]),
  ].filter(Boolean);
  const users = await batchGetUsers([...new Set(userIds)]);
  const nameOf = (id: string) => {
    const user = users.get(id);
    return user?.username || id.slice(0, 8) || 'Unknown';
  };
  const avatarOf = (id: string) => users.get(id)?.avatarUrl || '';

  const withUser = (user: TurnoverUser): TurnoverUser => ({
    ...user,
    username: nameOf(user.userId),
    avatarUrl: avatarOf(user.userId),
  });

  const recent: TurnoverTrade[] = recentRaw.map((tx) => {
    const buyerId = String(tx?.buyerId || '');
    const sellerId = String(tx?.sellerId || '');
    const money = toNum(tx?.money);
    const quantity = toNum(tx?.quantity);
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
      sellerName: nameOf(sellerId),
      sellerAvatar: avatarOf(sellerId),
    };
  });

  return {
    itemCode,
    windowHours: hours,
    from,
    to,
    totals: {
      money: totalMoney,
      quantity: totalQuantity,
      txCount: totalTx,
      uniqueBuyers: buyerAgg.size,
      uniqueSellers: sellerAgg.size,
      avgPrice: totalQuantity > 0 ? totalMoney / totalQuantity : 0,
    },
    topBuyers: topBuyers.map(withUser),
    topSellers: topSellers.map(withUser),
    recent,
    partial,
    scanned,
    pages,
    nextCursor: null,
  };
}
