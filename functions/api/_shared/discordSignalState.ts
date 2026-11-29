// State dedupe untuk sinyal Discord.
// Disimpan di D1 warera-d1 supaya cron tidak mengirim ulang sinyal yang sama
// dengan harga yang tidak berubah.
//
// Tabel: d1/discord_signal_state.sql

export const MIN_MOVE_PCT = 0.5;

export interface SignalCandidate {
  code: string;
  signal: 'buy' | 'sell';
  confidence: 'high' | 'medium' | 'low';
  price: number;
}

export interface SignalState {
  item_code: string;
  signal: string;
  confidence: string;
  last_price: number;
  sent_at: string;
}

export async function loadSignalStates(
  db: D1Database | undefined,
  codes: string[],
): Promise<Map<string, SignalState>> {
  const map = new Map<string, SignalState>();
  if (!db || codes.length === 0) throw new Error('D1 tidak tersedia');

  const placeholders = codes.map(() => '?').join(',');
  const rows = await db
    .prepare(
      `SELECT item_code, signal, confidence, last_price, sent_at
         FROM discord_signal_state
        WHERE item_code IN (${placeholders})`,
    )
    .bind(...codes)
    .all<SignalState>();

  for (const row of rows.results ?? []) {
    map.set(String(row.item_code).toLowerCase(), row);
  }
  return map;
}

export function shouldSendSignal(
  candidate: SignalCandidate,
  prev: SignalState | undefined,
): boolean {
  if (!prev) return true;
  if (String(prev.signal) !== candidate.signal) return true;
  if (String(prev.confidence) !== candidate.confidence) return true;

  const lastPrice = Number(prev.last_price);
  if (!(lastPrice > 0)) return true;

  const movePct = (Math.abs(candidate.price - lastPrice) / lastPrice) * 100;
  return movePct >= MIN_MOVE_PCT;
}

export async function markSignalSent(
  db: D1Database | undefined,
  rows: SignalCandidate[],
): Promise<void> {
  if (!db || rows.length === 0) return;
  const sentAt = new Date().toISOString();

  const statements = rows.map((row) =>
    db
      .prepare(
        `INSERT INTO discord_signal_state
           (item_code, signal, confidence, last_price, sent_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(item_code) DO UPDATE SET
           signal = excluded.signal,
           confidence = excluded.confidence,
           last_price = excluded.last_price,
           sent_at = excluded.sent_at`,
      )
      .bind(
        row.code.toLowerCase(),
        row.signal,
        row.confidence,
        row.price,
        sentAt,
      ),
  );

  await db.batch(statements);
}
