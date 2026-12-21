-- migration/era_battle_loot.sql
-- Add loot tracking to battle_damage: loot_summary jsonb per user/battle.
-- Structure: {"items": [{"code": "...", "name": "...", "qty": 1, "side": "attacker"}]}
-- Fetched from api2 battleLootSummary.getByBattleAndUser during ingest.
-- Apply: sudo -u postgres psql -v ON_ERROR_STOP=1 -d era -f era_battle_loot.sql
-- lalu:  NOTIFY pgrst, 'reload schema';

ALTER TABLE battle_damage ADD COLUMN IF NOT EXISTS loot_summary jsonb DEFAULT NULL;
CREATE INDEX IF NOT EXISTS idx_battle_damage_loot ON battle_damage USING GIN (loot_summary);

GRANT SELECT ON battle_damage TO era_service;
GRANT SELECT ON battle_damage_agg TO era_service;

