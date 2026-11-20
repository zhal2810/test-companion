// functions/api/_shared/candles.ts
// Helper murni (pure) untuk candle Bursa — dipakai CF Functions & dev server.
// Candle dilipat langsung dari transaksi (tanpa simpan mentah): tiap tx
// meng-update baris bucket-nya (open/high/low/close/volume). Merge dibuat
// independen terhadap urutan kedatangan via open_time/close_time.

export type CandleTF = '1h' | '12h';

export interface CandleTx {
  t: number; // ms epoch
  price: number;
  money: number;
}

export interface CandleRow {
  item_code: string;
  tf: CandleTF;
  bucket_start: string; // ISO
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  tx_count: number;
  open_time: string | null;
  close_time: string | null;
  updated_at: string;
}

export function bucketStartMs(t: number, tf: CandleTF): number {
  const d = new Date(t);
  if (tf === '12h') {
    const half = d.getUTCHours() < 12 ? 0 : 12;
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), half);
  }
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours());
}

export function mergeTxIntoRow(
  itemCode: string,
  tf: CandleTF,
  bucketStartIso: string,
  prev: CandleRow | null,
  tx: CandleTx,
  nowIso: string,
): CandleRow {
  const row: CandleRow = prev
    ? { ...prev }
    : {
        item_code: itemCode,
        tf,
        bucket_start: bucketStartIso,
        open: tx.price,
        high: tx.price,
        low: tx.price,
        close: tx.price,
        volume: 0,
        tx_count: 0,
        open_time: null,
        close_time: null,
        updated_at: nowIso,
      };
  const txIso = new Date(tx.t).toISOString();
  if (!row.open_time || tx.t < new Date(row.open_time).getTime()) {
    row.open = tx.price;
    row.open_time = txIso;
  }
  if (!row.close_time || tx.t > new Date(row.close_time).getTime()) {
    row.close = tx.price;
    row.close_time = txIso;
  }
  if (tx.price > row.high) row.high = tx.price;
  if (row.low <= 0 || tx.price < row.low) row.low = tx.price;
  row.volume += tx.money;
  row.tx_count += 1;
  row.updated_at = nowIso;
  return row;
}

// Daftar item Bursa default (fallback bila getPrices gagal).
export const BURSA_ITEMS_FALLBACK = [
  'ammo', 'bread', 'case1', 'case2', 'coca', 'cocain', 'concrete', 'cookedFish',
  'fish', 'grain', 'heavyAmmo', 'iron', 'lead', 'lightAmmo', 'limestone', 'livestock',
  'oil', 'paper', 'petroleum', 'scraps', 'steel', 'steak', 'wood',
];

// Item yang sudah dihapus dari game. API getPrices masih mengembalikannya,
// jadi harus difilter di semua jalur baca.
export const REMOVED_ITEM_CODES = new Set(['woodenCase']);

export function isValidItemCode(v: string): boolean {
  return /^[a-zA-Z0-9]{1,32}$/.test(v);
}

export function tfSpec(tf: string): { tf: CandleTF; days: number } {
  // month & week sama-sama candle 1h; month hanya rentang lebih panjang (30 hari).
  return tf === 'month' ? { tf: '1h', days: 30 } : { tf: '1h', days: 7 };
}
