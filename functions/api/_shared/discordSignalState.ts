// functions/api/_shared/discordSignalState.ts
// State dedupe untuk sinyal Discord.
// Dulu di D1 warera-d1; sekarang di PostgreSQL lokal lewat PostgREST.
//
// Tabel: migration/discord_state.sql (discord_signal_state)

import { getTableCreds, sbSelect, sbUpsert } from './supabase';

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

type EnvLike = Record<string, any> | undefined | null;

export async function loadSignalStates(
  env: EnvLike,
  codes: string[],
): Promise<Map<string, SignalState>> {
  const map = new Map<string, SignalState>();
  if (!env || codes.length === 0) throw new Error('Database tidak tersedia');

  const creds = getTableCreds(env, 'discord_signal_state');
  if (!creds) throw new Error('Kredensial database tidak tersedia');

  const list = codes.map((c) => encodeURIComponent(c.toLowerCase())).join(',');
  const rows = await sbSelect(
    creds,
    'discord_signal_state',
    `select=item_code,signal,confidence,last_price,sent_at&item_code=in.(${list})`,
  );

  for (const row of rows ?? []) {
    map.set(String(row.item_code).toLowerCase(), row as SignalState);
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
  env: EnvLike,
  rows: SignalCandidate[],
): Promise<void> {
  if (rows.length === 0) return;

  const creds = getTableCreds(env, 'discord_signal_state');
  if (!creds) throw new Error('Kredensial database tidak tersedia');

  const sentAt = new Date().toISOString();
  await sbUpsert(
    creds,
    'discord_signal_state',
    rows.map((row) => ({
      item_code: row.code.toLowerCase(),
      signal: row.signal,
      confidence: row.confidence,
      last_price: row.price,
      sent_at: sentAt,
    })),
    'item_code',
  );
}
