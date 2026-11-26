// functions/api/_shared/ledger.ts
export type LedgerEntityMode = 'personal' | 'mu' | 'country' | 'party';

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

function sideEntity(tx: any, userId: string) {
  const isBuyer = tx?.buyerId === userId;
  const isSeller = tx?.sellerId === userId;
  return {
    isBuyer,
    isSeller,
    country: String((isBuyer ? tx?.buyerCountryId : isSeller ? tx?.sellerCountryId : '') || ''),
    mu: String((isBuyer ? tx?.buyerMuId : isSeller ? tx?.sellerMuId : '') || ''),
    party: String((isBuyer ? tx?.buyerPartyId : isSeller ? tx?.sellerPartyId : '') || ''),
  };
}

function matchEntity(tx: any, userId: string, mode: LedgerEntityMode): boolean {
  const s = sideEntity(tx, userId);
  if (!s.isBuyer && !s.isSeller) return false;
  const hasCountry = !!s.country;
  const hasMu = !!s.mu;
  const hasParty = !!s.party;
  if (mode === 'personal') return !hasCountry && !hasMu && !hasParty;
  if (mode === 'country') return hasCountry;
  if (mode === 'mu') return hasMu;
  return hasParty;
}

export interface LedgerItemTotal {
  itemCode: string;
  buyQty: number;
  buyMoney: number;
  sellQty: number;
  sellMoney: number;
  profit: number;
  untrackedQty: number;
}

export interface InventoryItem {
  itemCode: string;
  qty: number;
  totalCost: number;
  avgCost: number;
}

export interface LedgerResult {
  rows: any[];
  items: LedgerItemTotal[];
  untrackedItems: LedgerItemTotal[];
  inventoryItems: InventoryItem[];
  totalRealizedProfit: number;
  totalInvested: number;
  untrackedTotalQty: number;
  buyGold: number;
  sellGold: number;
  netGold: number;
  firstAt: number | null;
  lastAt: number | null;
  closedTrades: number;
  winTrades: number;
  lossTrades: number;
  breakevenTrades: number;
}

export function calculateLedger(
  transactions: any[],
  userId: string,
  entityMode: LedgerEntityMode = 'personal',
  cutoffMs = 0,
  types: string[] = ['trading', 'itemMarket'],
): LedgerResult {
  const sortedTx = [...transactions]
    .filter((tx) => types.includes(tx.transactionType))
    .filter((tx) => matchEntity(tx, userId, entityMode))
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

  const lots: Record<string, { qty: number; unitCost: number; boughtAt: number }[]> = {};
  const itemTotals: Record<string, LedgerItemTotal> = {};
  let totalRealizedProfit = 0;
  let untrackedTotalQty = 0;
  let buyGold = 0;
  let sellGold = 0;
  let firstAt: number | null = null;
  let lastAt: number | null = null;
  let closedTrades = 0;
  let winTrades = 0;
  let lossTrades = 0;
  let breakevenTrades = 0;

  const rows = sortedTx.map((tx) => {
    const isBuy = tx.buyerId === userId;
    const isSell = tx.sellerId === userId;
    const qty = num(tx.quantity);
    const money = num(tx.money || tx.amount || tx.price);
    const price = qty > 0 && Number.isFinite(money) ? money / qty : NaN;
    const code = (tx.itemCode || 'unknown').toLowerCase();
    const createdAtMs = new Date(tx.createdAt).getTime();
    const inPeriod = !Number.isFinite(cutoffMs) || cutoffMs <= 0 || (Number.isFinite(createdAtMs) && createdAtMs >= cutoffMs);
    let profit = 0;
    let costBasis = 0;
    let untrackedQty = 0;
    let matchedQty = 0;

    if (!itemTotals[code]) {
      itemTotals[code] = { itemCode: tx.itemCode || code, buyQty: 0, buyMoney: 0, sellQty: 0, sellMoney: 0, profit: 0, untrackedQty: 0 };
    }
    if (!lots[code]) lots[code] = [];

    if (isBuy && Number.isFinite(price) && qty > 0) {
      lots[code].push({ qty, unitCost: price, boughtAt: createdAtMs });
      costBasis = price;
    } else if (isSell && Number.isFinite(price) && qty > 0) {
      const queue = lots[code];
      let remaining = qty;
      matchedQty = 0;
      let matchedCost = 0;

      while (remaining > 1e-9 && queue.length > 0) {
        const lot = queue[0];
        const take = Math.min(lot.qty, remaining);
        matchedCost += take * lot.unitCost;
        matchedQty += take;
        lot.qty -= take;
        remaining -= take;
        if (lot.qty <= 1e-9) queue.shift();
      }

      untrackedQty = remaining;
      costBasis = matchedQty > 0 ? matchedCost / matchedQty : 0;
      const proceedsTracked = price * matchedQty;
      profit = matchedQty > 0 ? proceedsTracked - matchedCost : 0;
    }

    if (inPeriod && (isBuy || isSell)) {
      if (firstAt === null || (Number.isFinite(createdAtMs) && createdAtMs < firstAt)) firstAt = createdAtMs;
      if (lastAt === null || (Number.isFinite(createdAtMs) && createdAtMs > lastAt)) lastAt = createdAtMs;
    }

    if (isBuy && Number.isFinite(price)) {
      if (inPeriod) {
        itemTotals[code].buyQty += qty;
        itemTotals[code].buyMoney += money;
        buyGold += money;
      }
    } else if (isSell && Number.isFinite(price)) {
      if (inPeriod) {
        totalRealizedProfit += profit;
        itemTotals[code].sellQty += qty;
        itemTotals[code].sellMoney += money;
        itemTotals[code].profit += profit;
        itemTotals[code].untrackedQty += untrackedQty;
        untrackedTotalQty += untrackedQty;
        sellGold += money;
        if (matchedQty > 0) {
          closedTrades++;
          if (profit > 1e-9) winTrades++;
          else if (profit < -1e-9) lossTrades++;
          else breakevenTrades++;
        }
      }
    }

    return {
      ...tx,
      side: isBuy ? 'buy' : isSell ? 'sell' : 'other',
      unitPrice: price,
      costBasis,
      profitThisTx: profit,
      untrackedQty,
      inPeriod,
    };
  });

  // Inventory Value mengikuti durasi: hanya lot yang dibeli dalam window yang
  // dihitung. FIFO tetap memakai seluruh histori untuk cost basis.
  const inventoryItems: InventoryItem[] = [];
  let totalInvested = 0;
  for (const [code, queue] of Object.entries(lots)) {
    let qty = 0;
    let totalCost = 0;
    for (const lot of queue) {
      if (lot.qty <= 1e-9) continue;
      if (cutoffMs > 0 && !(Number.isFinite(lot.boughtAt) && lot.boughtAt >= cutoffMs)) continue;
      const value = Number.isFinite(lot.qty * lot.unitCost) ? lot.qty * lot.unitCost : 0;
      qty += lot.qty;
      totalCost += value;
    }
    if (qty <= 1e-9) continue;
    totalInvested += totalCost;
    inventoryItems.push({ itemCode: code, qty, totalCost, avgCost: totalCost / qty });
  }
  inventoryItems.sort((a, b) => b.totalCost - a.totalCost);
  const items = Object.values(itemTotals)
    .filter((i) => i.buyQty > 0 && i.sellQty > 0)
    .sort((a, b) => (b.buyMoney + b.sellMoney) - (a.buyMoney + a.sellMoney));
  const untrackedItems = Object.values(itemTotals)
    .filter((i) => i.untrackedQty > 0)
    .sort((a, b) => b.untrackedQty - a.untrackedQty);

  return {
    rows: rows.reverse(),
    items,
    untrackedItems,
    inventoryItems,
    totalRealizedProfit,
    totalInvested,
    untrackedTotalQty,
    buyGold,
    sellGold,
    netGold: buyGold - sellGold,
    firstAt,
    lastAt,
    closedTrades,
    winTrades,
    lossTrades,
    breakevenTrades,
  };
}
