import { getPlayerDamageToday } from './functions/api/_shared/playerDamage';

const id = '69b6e417eb350ea7e6ec9bc6';
const t0 = Date.now();
const data = await getPlayerDamageToday(id, { force: true });
console.log('ms', Date.now() - t0, 'total', data.totalDamage, 'battles', data.battles.length, 'kandidat', data.candidateCount);
for (const b of data.battles) {
  console.log(' ', b.battleId, b.side, b.damage, `#${b.rank}/${b.totalParticipants}`, b.ownCountryCode, '->', b.opponentCountryCode, 'active', b.isActive, 'ended', b.endedAt);
}
