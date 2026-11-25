// functions/api/_shared/profileCard.ts
// Adapter kartu /profil ke renderer umum discordCards/render.ts.

import { avatarDataUrl, renderDiscordCard } from './discordCards/render';
import { COLOR } from './profileCardLayout';

export interface ProfileCardData {
  username: string;
  avatarUrl?: string;
  rankName?: string;
  level?: number;
  prestigeLevel?: number;
  isActive?: boolean;
  damages: number;
  wealth: number;
  rankDamages: number;
  rankWealth: number;
  weeklyDamages: number;
  rankWeeklyDamages: number;
  countryName?: string;
  muName?: string;
  partyName?: string;
}

const nl = (n: number | undefined): string =>
  typeof n === 'number' && Number.isFinite(n)
    ? Math.round(n).toLocaleString('id-ID')
    : '—';

const money = (n: number | undefined): string =>
  typeof n === 'number' && Number.isFinite(n)
    ? `${n.toLocaleString('id-ID', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })} G`
    : '—';

const truncate = (value: string, max: number): string =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;

export async function renderProfileCard(data: ProfileCardData, assetBase: string): Promise<Uint8Array> {
  const levelText = `L${nl(data.level ?? 0)}${Number(data.prestigeLevel) > 0 ? ` · P${data.prestigeLevel}` : ''}`;
  const avatar = await avatarDataUrl(data.avatarUrl);

  return renderDiscordCard(
    {
      title: truncate((data.username || 'Unknown').toUpperCase(), 20),
      subtitle: `${data.rankName || 'Initiate'} · ${levelText}`,
      status: {
        text: `STATUS  ${data.isActive ? 'ACTIVE' : 'INACTIVE'}`,
        color: data.isActive ? COLOR.green : COLOR.muted,
      },
      avatar,
      sections: [
        { label: 'DAMAGE', value: nl(data.damages), sub: `RANK #${nl(data.rankDamages)}` },
        { label: 'WEALTH', value: money(data.wealth), sub: `RANK #${nl(data.rankWealth)}` },
        {
          label: 'WEEKLY DAMAGE',
          value: nl(data.weeklyDamages),
          sub: `WEEK #${nl(data.rankWeeklyDamages)} · GLOBAL #${nl(data.rankDamages)}`,
        },
        {
          label: 'AFFILIATION',
          value: truncate(data.countryName || '—', 26),
          sub: `MU: ${truncate(data.muName || '—', 14)} · PARTY: ${truncate(data.partyName || '—', 14)}`,
          valueFontSize: 22,
        },
      ],
    },
    assetBase,
  );
}
