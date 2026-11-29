-- State dedupe sinyal Discord.
-- Jalankan sekali di database D1 warera-d1:
--   npx wrangler d1 execute warera-d1 --file=d1/discord_signal_state.sql --remote
--
-- State hanya di-update saat pesan benar-benar terkirim.

CREATE TABLE IF NOT EXISTS discord_signal_state (
  item_code  TEXT PRIMARY KEY,
  signal     TEXT NOT NULL,
  confidence TEXT NOT NULL,
  last_price REAL NOT NULL,
  sent_at    TEXT NOT NULL
);
