// functions/api/_shared/purchaseSearch.ts
// Ambil transaksi pembelian (trading) untuk satu entitas dari API live WarEra.
// Dipakai slash command /search — window default 30 hari, tanpa Supabase.

import { callApi2 } from './api2';

export type PurchaseEntityType = 'user' | 'mu' | 'country' | 'party';

export interface PurchaseSearchTarget {
  type: PurchaseEntityType;
  id: string;
  label: string;
}

export interface Purchase {
  id: string;
  at: number;
  itemCode: string;
  quantity: number;
  money: number;
  unitPrice: number;
  buyerId: string;
  sellerId: string;
}

export interface PurchaseSearchResult {
  txs: Purchase[];
  truncated: boolean;
  fromMs: number;
}

const MAX_PAGES = 10;
const PAGE_LIMIT = 100;

// Paginasi API berjalan mundur dari item terbaru. Tidak ada cursor awal:
// berhenti begitu halaman menyentuh createdAt lebih tua dari batas window.

function txTime(tx: any): number {
  const t = new Date(tx?.createdAt || tx?.offerCreatedAt || tx?.offerAt || 0).getTime();
  return Number.isFinite(t) ? t : 0;
}

// Filter muId/partyId/countryId belum terverifikasi di API, jadi tetap
// saring sisi klien berdasarkan field pembeli yang dikirim transaksi.
function isBuyForTarget(tx: any, target: PurchaseSearchTarget): boolean {
  switch (target.type) {
    case 'user':
      return String(tx?.buyerId || '') === target.id;
    case 'mu':
      return String(tx?.buyerMuId || '') === target.id;
    case 'country':
      return String(tx?.buyerCountryId || '') === target.id;
    case 'party':
      return String(tx?.buyerPartyId || '') === target.id;
  }
}

export async function fetchPurchases(options: {
  target: PurchaseSearchTarget;
  itemCode: string;
  days?: number;
  ownerToken: string | null;
}): Promise<PurchaseSearchResult> {
  const days = Math.max(1, Math.min(30, Number(options.days) || 30));
  const fromMs = Date.now() - days * 86400000;
  const itemCode = options.itemCode.trim().toLowerCase();
  const filterKey = options.target.type === 'user' ? 'userId' : `${options.target.type}Id`;

  const seen = new Set<string>();
  const txs: Purchase[] = [];
  let cursor: string | null = null;
  let truncated = false;

  for (let page = 0; page < MAX_PAGES; page++) {
    const input: Record<string, unknown> = {
      [filterKey]: options.target.id,
      itemCode,
      transactionType: 'trading',
      limit: PAGE_LIMIT,
    };
    if (cursor) input.cursor = cursor;

    const json = await callApi2(
      'transaction.getPaginatedTransactions',
      input,
      options.ownerToken,
      10000,
    );
    const data = json?.result?.data;
    const items: any[] = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
    if (items.length === 0) break;

    let pageOldest = 0;
    for (const tx of items) {
      const at = txTime(tx);
      if (at > 0 && (!pageOldest || at < pageOldest)) pageOldest = at;
      if (!at || at < fromMs) continue;
      if (String(tx?.transactionType || '') !== 'trading') continue;
      if (String(tx?.itemCode || '').toLowerCase() !== itemCode) continue;
      if (!isBuyForTarget(tx, options.target)) continue;

      const id = String(tx?._id || tx?.id || `${at}-${tx?.buyerId || ''}-${itemCode}`);
      if (seen.has(id)) continue;
      seen.add(id);

      const quantity = Number(tx?.quantity) || 0;
      const money = Number(tx?.money ?? tx?.amount ?? tx?.price) || 0;
      txs.push({
        id,
        at,
        itemCode: String(tx?.itemCode || itemCode),
        quantity,
        money,
        unitPrice: quantity > 0 ? money / quantity : 0,
        buyerId: String(tx?.buyerId || ''),
        sellerId: String(tx?.sellerId || ''),
      });
    }

    const next = data?.nextCursor || data?.cursor || null;
    if (!next) break;
    cursor = String(next);
    if (pageOldest && pageOldest < fromMs) break;
    if (page === MAX_PAGES - 1) truncated = true;
  }

  return {
    txs: txs.sort((a, b) => b.at - a.at),
    truncated,
    fromMs,
  };
}
