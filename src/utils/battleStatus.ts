// Status battle yang masih berjalan.
// Dipakai daftar /tools/perang dan counter war aktif supaya pakai aturan sama.
// API kadang balas battle yang baru selesai dengan isActive belum ke-update,
// jadi cek juga jumlah ronde menang terhadap roundsToWin.
// Tournament tetap dianggap battle aktif, tapi dipisah dari perang.

type LooseBattle = Record<string, any>;

function toNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function isTournamentBattle(b: LooseBattle | null | undefined, gb?: LooseBattle | null): boolean {
  if (!b) return false;
  return String(b.type || gb?.type || '').toLowerCase() === 'tournament';
}

export function isLiveBattle(b: LooseBattle | null | undefined, gb?: LooseBattle | null): boolean {
  if (!b) return false;

  if (
    b.isActive === false ||
    b.isActive === 0 ||
    String(b.isActive).toLowerCase() === 'false'
  ) {
    return false;
  }

  const needRaw = b.roundsToWin;
  const roundsToWin = needRaw == null ? (toNumber(gb?.rounds_to_win) || 2) : (toNumber(needRaw) || 2);

  const attWonRaw = b.attacker?.wonRoundsCount;
  const defWonRaw = b.defender?.wonRoundsCount;
  const attackerWon = attWonRaw == null ? toNumber(gb?.attacker?.won_rounds) : toNumber(attWonRaw);
  const defenderWon = defWonRaw == null ? toNumber(gb?.defender?.won_rounds) : toNumber(defWonRaw);

  if (attackerWon >= roundsToWin || defenderWon >= roundsToWin) return false;

  return true;
}

export function isWarBattle(b: LooseBattle | null | undefined, gb?: LooseBattle | null): boolean {
  return isLiveBattle(b, gb) && !isTournamentBattle(b, gb);
}
