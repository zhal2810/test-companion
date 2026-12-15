-- migration/seed_ingest_catalog.sql
-- Seed catalog endpoint untuk ingest generik (G1 cron, G2-G4 disabled).
-- Apply:
--   sudo -u postgres psql -v ON_ERROR_STOP=1 -d era -f ~/era-repo/migration/seed_ingest_catalog.sql
--   sudo -u postgres psql -d era -c "NOTIFY pgrst, 'reload schema';"

INSERT INTO public.ingest_endpoint_catalog (procedure, domain, mode, ttl_sec, tier, enabled, notes) VALUES
-- Config & Stat (TTL 1 hari)
('gameConfig.getGameConfig', 'game', 'static', 86400, 'low', true, 'global config'),
('gameConfig.getDates', 'game', 'static', 86400, 'low', true, 'date config'),
('gameConfig.getMaxBountyRate', 'game', 'static', 86400, 'low', true, 'bounty config'),
('gameStat.getEquipmentAvgByCode', 'game', 'latest', 86400, 'low', true, 'equipment stat'),
('gameStat.getPpMoneyValue', 'game', 'latest', 86400, 'low', true, 'pp value'),
('gameStat.getWorldDevelopment', 'game', 'latest', 86400, 'low', true, 'world dev'),
('gameStat.getMilestoneStats', 'game', 'latest', 86400, 'low', true, 'milestone stat'),
('gameStat.getPpMoneyValueByItem', 'game', 'latest', 86400, 'low', true, 'item pp value'),
-- Country & Region (TTL 6 jam)
('country.getAllCountries', 'country', 'static', 21600, 'low', true, 'list'),
('country.getStrategicResourceBonuses', 'country', 'latest', 21600, 'low', true, 'bonuses'),
('countryDiplomacy.getByCountry', 'country', 'latest', 21600, 'low', true, 'diplomacy'),
('region.getAll', 'region', 'static', 21600, 'low', true, 'all regions'),
('region.getRegionsObject', 'region', 'static', 21600, 'low', false, 'redundant/canonical_of region.getAll'),
-- Country state (TTL 1 jam)
('country.getCountryById', 'country', 'latest', 3600, 'med', true, 'country detail'),
('country.getUnrestData', 'country', 'latest', 3600, 'med', true, 'unrest'),
('government.getByCountryId', 'gov', 'latest', 3600, 'med', true, 'gov detail'),
('government.getCongressSeats', 'gov', 'latest', 3600, 'med', true, 'congress'),
('stateArmyExpense.getOverview', 'gov', 'latest', 3600, 'med', true, 'army overview'),
('stateArmyExpense.getLedger', 'gov', 'latest', 3600, 'med', true, 'army ledger'),
('company.getById', 'company', 'latest', 3600, 'med', true, 'company detail'),
-- Alliance (TTL 6 jam)
('alliance.getById', 'alliance', 'latest', 21600, 'low', true, 'alliance detail'),
('alliance.getStrategicResourceBonuses', 'alliance', 'latest', 21600, 'low', true, 'alliance bonuses'),
-- Ranking & Donasi (TTL 30 menit)
('donation.getManyPaginated', 'social', 'latest', 1800, 'med', true, 'donations by countryId'),
('donation.getTotalDonations', 'social', 'latest', 1800, 'med', true, 'donation totals'),
('rankingSnapshot.getEntityRecentRanks', 'ranking', 'latest', 1800, 'med', true, 'recent ranks'),
('rankingSnapshot.getHistory', 'ranking', 'latest', 1800, 'med', true, 'rank history'),
('rankingSnapshot.getPreviousRanks', 'ranking', 'latest', 1800, 'med', true, 'prev ranks'),
-- Tournament & Event (TTL 30 menit)
('event.getEventsPaginated', 'social', 'paginated', 1800, 'med', true, 'events'),
('tournament.getById', 'tournament', 'latest', 1800, 'med', true, 'tournament detail'),
('tournament.getLastTournament', 'tournament', 'latest', 1800, 'med', true, 'last tourney'),
('tournament.getManyPaginated', 'tournament', 'paginated', 1800, 'med', true, 'tourney list'),
('tournamentTeam.getById', 'tournament', 'latest', 1800, 'med', false, 'disabled: 400 tournamentTeamId undefined'),
('tournamentTeam.getByTournamentId', 'tournament', 'latest', 1800, 'med', true, 'teams by tourney'),
-- Pasar & Transaksi (TTL 10 menit)
('company.getCompanies', 'company', 'paginated', 21600, 'high', true, 'per-user active discovery (dim_user.is_active=true)'),
('tradingOrder.getTopOrders', 'market', 'latest', 600, 'high', true, 'top market'),
('tradingOrder.getTopOrdersPerItemCode', 'market', 'latest', 600, 'high', true, 'orders by item'),
('transaction.getPaginatedTransactions', 'market', 'paginated', 600, 'high', true, 'transactions'),
-- Battle (TTL 5 menit)
('round.getLastHits', 'battle', 'latest', 300, 'high', true, 'last hits'),
-- DISABLED/On-Demand
('gameStat.getBadgeStats', 'game', 'latest', 86400, 'low', false, 'probe failure'),
('region.getById', 'region', 'latest', 3600, 'low', false, 'on-demand'),
('round.getById', 'battle', 'latest', 3600, 'med', false, 'on-demand'),
('battle.getById', 'battle', 'latest', 3600, 'high', true, 'battle detail by roundId'),
('battle.getCurrentBattles', 'battle', 'latest', 1800, 'high', true, 'current battles'),
('tradingOrder.getPublicOrdersByOwner', 'market', 'latest', 3600, 'med', false, 'owner-only'),
('employee.getCompanyEmployees', 'company', 'latest', 3600, 'med', true, 'companyId from company.getCompanies{userId}/global discovery'),
('employee.getCompanyRoster', 'company', 'latest', 3600, 'med', true, 'companyId from company.getCompanies{userId}/global discovery'),
('employee.getCompanyEstimate', 'company', 'latest', 3600, 'med', true, 'companyId from company.getCompanies{userId}/global discovery'),
('employee.getManagerPointValue', 'company', 'latest', 3600, 'med', true, 'companyId from company.getCompanies{userId}/global discovery'),
('employee.getById', 'company', 'latest', 3600, 'med', true, 'employeeId from employee.getCompanyEmployees'),
('manager.getByCompanyId', 'company', 'latest', 3600, 'med', true, 'companyId from company.getCompanies{userId}/global discovery'),
('search.searchAnything', 'social', 'latest', 3600, 'low', false, 'user-input'),
('search.searchMus', 'social', 'latest', 3600, 'low', false, 'user-input'),
('search.searchUsers', 'social', 'latest', 3600, 'low', false, 'user-input'),
('ranking.getRanking', 'ranking', 'latest', 3600, 'low', false, 'deprecated'),
('ranking.getRankingPage', 'ranking', 'latest', 3600, 'low', false, 'deprecated'),
('ranking.getRankingAround', 'ranking', 'latest', 3600, 'low', false, 'deprecated')
ON CONFLICT (procedure) DO UPDATE SET
  domain = EXCLUDED.domain,
  mode = EXCLUDED.mode,
  ttl_sec = EXCLUDED.ttl_sec,
  tier = EXCLUDED.tier,
  enabled = EXCLUDED.enabled,
  notes = EXCLUDED.notes,
  updated_at = now();
