// functions/api/discord-interaction.ts
import {
  InteractionType,
  InteractionResponseType,
  verifyKey,
} from 'discord-interactions';

const COMPANION_BASE = 'https://test-companion.pages.dev';
const ID_REGEX = /(?:user\/)?([a-f0-9]{24})/i;

interface Env {
  DISCORD_PUBLIC_KEY: string;
  DISCORD_APPLICATION_ID: string;
}

interface WareraProfile {
  _id: string;
  username?: string;
  country?: string;
  avatarUrl?: string;
  isActive?: boolean;
  militaryRank?: number;
  mu?: string;
  leveling?: { level?: number; prestigeLevel?: number };
  rankings?: {
    userWealth?: { value?: number; rank?: number };
    userDamages?: { value?: number; rank?: number };
    weeklyUserDamages?: { value?: number; rank?: number };
  };
  infos?: { isPremium?: boolean };
}

interface CountryInfo { _id: string; name?: string; code?: string }
interface MuInfo { _id: string; name?: string }

const fmt = (n: number | undefined): string =>
  typeof n === 'number' && Number.isFinite(n) ? n.toLocaleString('id-ID') : '—';

async function callProcedure<T>(procedure: string, params: Record<string, string>): Promise<T | null> {
  const qs = new URLSearchParams(params).toString();
  const res = await fetch(`${COMPANION_BASE}/api/players/${procedure}?${qs}`, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) return null;
  const json: any = await res.json();
  return (json?.result?.data as T) ?? null;
}

function flagEmoji(code?: string): string {
  if (!code || code.length !== 2) return '';
  const upper = code.toUpperCase();
  return String.fromCodePoint(...[...upper].map((c) => 0x1f1e6 + (c.charCodeAt(0) - 65)));
}

function buildEmbed(p: WareraProfile, country: CountryInfo | null, mu: MuInfo | null) {
  const wealth = p.rankings?.userWealth;
  const damage = p.rankings?.userDamages;
  const weekly = p.rankings?.weeklyUserDamages;

  const countryName = country?.name
    ? `${flagEmoji(country.code)} ${country.name}`.trim()
    : p.country
      ? `\`${p.country}\``
      : '—';
  const muName = mu?.name || (p.mu ? `\`${p.mu.slice(0, 8)}…\`` : '—');

  return {
    color: p.isActive ? 0x22c55e : 0x64748b,
    title: p.username || p._id,
    url: `https://app.warera.io/user/${p._id}`,
    thumbnail: p.avatarUrl ? { url: p.avatarUrl } : undefined,
    footer: { text: `ID: ${p._id}` },
    fields: [
      { name: 'Level', value: `${fmt(p.leveling?.level)}${Number(p.leveling?.prestigeLevel) > 0 ? ` (P${p.leveling?.prestigeLevel})` : ''}`, inline: true },
      { name: 'Militer', value: fmt(p.militaryRank), inline: true },
      { name: 'Status', value: p.isActive ? 'Aktif' : 'Tidak aktif', inline: true },
      { name: 'Damage total', value: `${fmt(damage?.value)}${damage?.rank ? ` · #${fmt(damage.rank)}` : ''}`, inline: true },
      { name: 'Damage mingguan', value: `${fmt(weekly?.value)}${weekly?.rank ? ` · #${fmt(weekly.rank)}` : ''}`, inline: true },
      { name: 'Wealth', value: `${fmt(wealth?.value)}${wealth?.rank ? ` · #${fmt(wealth.rank)}` : ''}`, inline: true },
      { name: 'Negara', value: countryName, inline: true },
      { name: 'MU', value: muName, inline: true },
      { name: 'Premium', value: p.infos?.isPremium ? 'Ya' : 'Tidak', inline: true },
    ],
  };
}

function getOption(interaction: any, name: string): string | null {
  const options: any[] = interaction?.data?.options ?? [];
  const found = options.find((o) => o.name === name);
  return typeof found?.value === 'string' ? found.value : null;
}

async function editFollowup(appId: string, token: string, payload: unknown): Promise<void> {
  const url = `https://discord.com/api/v10/webhooks/${appId}/${token}/messages/@original`;
  const res = await fetch(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) console.log(`[DISCORD] editFollowup HTTP ${res.status}: ${await res.text()}`);
}

async function handleProfil(interaction: any, env: Env): Promise<void> {
  const appId = env.DISCORD_APPLICATION_ID;
  const token = interaction.token;

  try {
    const raw = getOption(interaction, 'link');
    const match = raw ? raw.match(ID_REGEX) : null;
    if (!match) {
      await editFollowup(appId, token, { content: 'Link/ID tidak valid.' });
      return;
    }

    const userId = match[1].toLowerCase();
    const profile = await callProcedure<WareraProfile>('user.getUserLite', { userId });
    if (!profile || !profile._id) {
      await editFollowup(appId, token, { content: 'Profil tidak ditemukan.' });
      return;
    }

    const [country, mu] = await Promise.all([
      profile.country ? callProcedure<CountryInfo>('country.getCountryById', { countryId: profile.country }) : Promise.resolve(null),
      profile.mu ? callProcedure<MuInfo>('mu.getById', { muId: profile.mu }) : Promise.resolve(null),
    ]);

    await editFollowup(appId, token, { embeds: [buildEmbed(profile, country, mu)] });
  } catch (e: any) {
    await editFollowup(appId, token, { content: 'Gagal ambil data profil.' });
  }
}

export const onRequest: PagesFunction<Env> = async (context) => {
  const { request, env } = context;
  if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });

  const signature = request.headers.get('x-signature-ed25519') || '';
  const timestamp = request.headers.get('x-signature-timestamp') || '';
  const rawBody = await request.text();

  if (!env.DISCORD_PUBLIC_KEY) return new Response('Server Config Error', { status: 500 });

  const isValid = await verifyKey(rawBody, signature, timestamp, env.DISCORD_PUBLIC_KEY);
  if (!isValid) return new Response('Invalid request signature', { status: 401 });

  const interaction = JSON.parse(rawBody);

  if (interaction.type === InteractionType.PING) {
    return Response.json({ type: InteractionResponseType.PONG });
  }

  if (interaction.type === InteractionType.APPLICATION_COMMAND) {
    if (interaction.data?.name === 'profil') {
      context.waitUntil(handleProfil(interaction, env));
      return Response.json({ type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE });
    }
  }

  return new Response('Not implemented', { status: 501 });
};
