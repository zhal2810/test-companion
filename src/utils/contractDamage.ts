export type BattleSide = 'attacker' | 'defender';

export interface ContractAuctionRow {
  id: string;
  side: BattleSide;
  minimumDamage: number;
  budget: number;
  perK: number;
  winnerMu: string;
  status: string;
  createdAt: string;
  expiresAt: string;
}

export interface PrivateMercenaryDamage {
  attacker: number;
  defender: number;
  ground?: { attacker: number; defender: number };
  money?: { attacker: number; defender: number };
}

export interface MuRankValue {
  rank: number;
  value: number;
}

export type MuRankMap = Record<BattleSide, Record<string, MuRankValue>>;

export interface ContractMuRow {
  auctionId: string;
  side: BattleSide;
  mu: string;
  rank: number;
  cumulative: number;
  quota: number;
  done: number | null;
  remaining: number;
  exact: boolean;
  status: string;
}

export interface ContractSideSummary {
  current: number;
  done: number;
  quota: number;
  remaining: number;
  projected: number;
  progressPct: number;
  rows: ContractMuRow[];
  unfinishedMuCount: number;
  unknownBaseline: boolean;
}

export interface ContractDamageSummary {
  attacker: ContractSideSummary;
  defender: ContractSideSummary;
  projectedDiff: number;
  leadingSide: BattleSide | null;
  fetchedAt: number;
}

export function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function isBattleSide(v: unknown): v is BattleSide {
  return v === 'attacker' || v === 'defender';
}

export function toContractAuctionRow(a: any): ContractAuctionRow | null {
  const id = String(a?._id || a?.id || '');
  const side = String(a?.forCountrySide || '');
  if (!id || !isBattleSide(side)) return null;
  return {
    id,
    side,
    minimumDamage: num(a?.minimumDamage),
    budget: num(a?.budget),
    perK: num(a?.currentPerK ?? a?.perK ?? a?.initialPerK),
    winnerMu: String(a?.currentWinner || a?.bids?.[0]?.mu || ''),
    status: String(a?.status || ''),
    createdAt: String(a?.createdAt || ''),
    expiresAt: String(a?.expiresAt || a?.expiredAt || ''),
  };
}

export function buildContractSummary(params: {
  auctions: ContractAuctionRow[];
  privateDamage: PrivateMercenaryDamage | null;
  muRanks: MuRankMap;
  baselines: Record<string, number>;
  liveDamage: Record<BattleSide, number>;
  fetchedAt?: number;
}): ContractDamageSummary {
  const { auctions, privateDamage, muRanks, baselines, liveDamage, fetchedAt = Date.now() } = params;

  const sides: BattleSide[] = ['attacker', 'defender'];
  const out = {} as Record<BattleSide, ContractSideSummary>;

  for (const side of sides) {
    const sideAuctions = auctions.filter((a) => a.side === side);
    const quota = sideAuctions.reduce((sum, a) => sum + a.minimumDamage, 0);
    const done = Math.max(0, num(privateDamage?.[side]));
    const remaining = Math.max(0, quota - done);
    const current = Math.max(0, num(liveDamage[side]));
    const projected = current + remaining;
    const progressPct = quota > 0 ? clamp((done / quota) * 100, 0, 100) : 0;

    // MU yang menang beberapa kontrak: alokasikan delta ranking secara kronologis
    // supaya damage yang sama tidak dihitung dua kali.
    const allocated = new Map<string, number>();
    const byMu = new Map<string, ContractAuctionRow[]>();
    for (const a of sideAuctions) {
      if (!a.winnerMu || a.status === 'active' || baselines[a.id] === undefined) continue;
      const list = byMu.get(a.winnerMu) || [];
      list.push(a);
      byMu.set(a.winnerMu, list);
    }
    for (const [mu, list] of byMu.entries()) {
      list.sort((a, b) => {
        const ta = new Date(a.expiresAt || a.createdAt).getTime();
        const tb = new Date(b.expiresAt || b.createdAt).getTime();
        return (Number.isFinite(ta) ? ta : 0) - (Number.isFinite(tb) ? tb : 0);
      });
      const first = list[0];
      let pool = clamp(
        num(muRanks[side]?.[mu]?.value) - num(baselines[first.id]),
        0,
        list.reduce((sum, a) => sum + a.minimumDamage, 0),
      );
      for (const a of list) {
        const used = Math.min(a.minimumDamage, pool);
        allocated.set(a.id, used);
        pool -= used;
      }
    }

    const allRows: ContractMuRow[] = sideAuctions
      .filter((a) => !!a.winnerMu)
      .map((a) => {
        const rank = muRanks[side]?.[a.winnerMu];
        const cumulative = num(rank?.value);
        const baseline = baselines[a.id];
        let doneRow: number | null = allocated.has(a.id)
          ? allocated.get(a.id) ?? null
          : null;
        let exact = doneRow !== null;

        if (a.status === 'active') {
          // Kontrak belum selesai → damage sebelum won tidak ikut dihitung.
          doneRow = 0;
          exact = true;
        } else if (baseline !== undefined && !allocated.has(a.id)) {
          doneRow = clamp(cumulative - baseline, 0, a.minimumDamage);
          exact = true;
        }

        const remainingRow =
          doneRow === null ? a.minimumDamage : Math.max(0, a.minimumDamage - doneRow);

        return {
          auctionId: a.id,
          side,
          mu: a.winnerMu,
          rank: num(rank?.rank),
          cumulative,
          quota: a.minimumDamage,
          done: doneRow,
          remaining: remainingRow,
          exact,
          status: a.status,
        };
      });

    // Tampilkan kontrak paling hampir selesai. Baris bertanda '?' sengaja
    // didorong ke belakang supaya tidak menutupi baris yang baseline-nya valid.
    const rows = [...allRows].sort((a, b) => {
      if (a.exact !== b.exact) return a.exact ? -1 : 1;
      return a.remaining - b.remaining;
    }).slice(0, 5);

    // Hitung MU unik yang masih punya kontrak belum tuntas. Baseline tidak
    // diketahui → remaining = kuota penuh, jadi tetap dihitung belum selesai.
    const unfinishedMuCount = new Set(
      allRows.filter((r) => r.remaining > 0).map((r) => r.mu),
    ).size;

    out[side] = {
      current,
      done,
      quota,
      remaining,
      projected,
      progressPct,
      rows,
      unfinishedMuCount,
      unknownBaseline: allRows.some((r) => !r.exact),
    };
  }

  const diff = out.attacker.projected - out.defender.projected;
  const leadingSide: BattleSide | null =
    Math.abs(diff) < 1 ? null : diff > 0 ? 'attacker' : 'defender';

  return {
    attacker: out.attacker,
    defender: out.defender,
    projectedDiff: Math.abs(diff),
    leadingSide,
    fetchedAt,
  };
}

export function formatMillions(v: number | null | undefined, digits = 2): string {
  if (v === null) return '—';
  return (num(v) / 1_000_000).toFixed(digits);
}
