// functions/api/discord-interaction.ts
// Cloudflare Pages Function: Discord HTTP Interactions endpoint.
// Bot tidak pakai gateway/WebSocket → tidak perlu proses Node hidup 24/7.
// Daftarkan URL ini di Discord Developer Portal → General Information →
// Interactions Endpoint URL: https://<domain>/api/discord-interaction
//
// Secret yang dibutuhkan:
//   DISCORD_PUBLIC_KEY       (Developer Portal → General Information)
//   DISCORD_APPLICATION_ID   (Developer Portal → General Information)
// Binding D1 (opsional tapi disarankan): DB → warera-d1, untuk delta harian.
// (DISCORD_TOKEN hanya dipakai script pendaftaran slash command, bukan di sini)

import {
  InteractionType,
  InteractionResponseType,
  verifyKey,
} from 'discord-interactions';
import {
  computeDelta,
  fmtSignedInt,
  fmtSignedMoney,
  getLatestBaseline,
  trendDot,
  upsertToday,
  utcToday,
  type SnapshotDelta,
} from './_shared/profileSnapshot';

const COMPANION_BASE = 'https://test-companion.pages.dev';
const ID_REGEX = /(?:user\/)?([a-f0-9]{24})/i;
const SHOW_IDS = false; // true = tampilkan ID mentah di footer field debug

interface Env {
  DISCORD_PUBLIC_KEY: string;
  DISCORD_APPLICATION_ID: string;
  DB?: D1Database;
}

interface WareraProfile {
  dates?: { 
    lastConnectionAt?: string;
  };
  _id: string;
  username?: string;
  country?: string;
  avatarUrl?: string;
  isActive?: boolean;
  militaryRank?: number;
  mu?: string;
  party?: string;
  leveling?: { level?: number; prestigeLevel?: number };
  stats?: {
    damagesCount?: number;
    wealth?: {
      companies?: number;
      items?: number;
      money?: number;
      equipments?: number;
      weapons?: number;
      total?: number;
    };
  };
  rankings?: {
    userWealth?: { value?: number; rank?: number };
    userDamages?: { value?: number; rank?: number };
    weeklyUserDamages?: { value?: number; rank?: number };
  };
  infos?: { isPremium?: boolean };
}

interface CountryInfo { _id: string; name?: string; code?: string }
interface MuInfo { _id: string; name?: string }
interface PartyInfo { _id: string; name?: string; leader?: string }

const nl = (n: number | undefined): string =>
  typeof n === 'number' && Number.isFinite(n) ? n.toLocaleString('id-ID') : '—';

const money = (n: number | undefined): string =>
  typeof n === 'number' && Number.isFinite(n)
    ? `${n.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} G`
    : '—';

async function callProcedure<T>(procedure: string, params: Record<string, string>): Promise<T | null> {
  const qs = new URLSearchParams(params).toString();
  const res = await fetch(`${COMPANION_BASE}/api/players/${procedure}?${qs}`, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) return null;
  const json: any = await res.json();
  return (json?.result?.data as T) ?? null;
}

async function resolveUserId(input: string): Promise<string | null> {
  const idMatch = input.match(ID_REGEX);
  if (idMatch) return idMatch[1].toLowerCase();

  const search = await callProcedure<{ userIds?: string[] }>('search.searchAnything', {
    searchText: input.trim(),
  });
  const first = search?.userIds?.[0];
  return typeof first === 'string' && first.length > 0 ? first.toLowerCase() : null;
}

function flagEmoji(code?: string): string {
  if (!code || code.length !== 2) return '';
  const upper = code.toUpperCase();
  return String.fromCodePoint(...[...upper].map((c) => 0x1f1e6 + (c.charCodeAt(0) - 65)));
}

function buildEmbed(
  p: WareraProfile,
  country: CountryInfo | null,
  mu: MuInfo | null,
  party: PartyInfo | null,
  delta: SnapshotDelta | null,
  baselineDate: string | null,
) {
  const wealth = p.rankings?.userWealth;
  const damage = p.rankings?.userDamages;
  const weekly = p.rankings?.weeklyUserDamages;

  // Angka "hidup" dari stats (update tiap aksi, bukan nunggu tick ranking harian).
  const liveDamage = Number(p.stats?.damagesCount ?? damage?.value ?? 0);
  const liveWealth = Number(p.stats?.wealth?.total ?? wealth?.value ?? 0);
  const w = p.stats?.wealth;

  const countryName = country?.name
    ? `${flagEmoji(country.code)} ${country.name}`.trim()
    : p.country
      ? `\`${p.country}\``
      : '—';
  const muName = mu?.name || (p.mu ? `\`${p.mu.slice(0, 8)}…\`` : '—');
  const partyName = party?.name || (p.party ? `\`${p.party.slice(0, 8)}…\`` : '—');

  const deltaLine = (diff: number | null, format: (n: number) => string): string => {
    if (diff === null) return '_baseline disimpan, delta besok_';
    return `${trendDot(diff)} ${format(diff)} ${delta?.label ?? ''}`.trim();
  };

  const damageValue = `${nl(liveDamage)}\n${deltaLine(delta?.damages ?? null, fmtSignedInt)}`;
  const wealthValue = `${money(liveWealth)}\n${deltaLine(delta?.wealth ?? null, fmtSignedMoney)}`;

  const rankDamage = damage?.rank
    ? `#${nl(damage.rank)}${delta?.rankDamages != null ? ` ${trendDot(delta.rankDamages)} ${fmtSignedInt(delta.rankDamages)}` : ''}`
    : '—';
  const rankWealth = wealth?.rank
    ? `#${nl(wealth.rank)}${delta?.rankWealth != null ? ` ${trendDot(delta.rankWealth)} ${fmtSignedInt(delta.rankWealth)}` : ''}`
    : '—';

  const fields: any[] = [
    { name: 'Level', value: `${nl(p.leveling?.level)}${Number(p.leveling?.prestigeLevel) > 0 ? ` (P${p.leveling?.prestigeLevel})` : ''}`, inline: true },
    { name: 'Militer', value: nl(p.militaryRank), inline: true },
    { name: 'Status', value: p.isActive ? 'Aktif' : 'Tidak aktif', inline: true },
    { name: 'Total Damage', value: damageValue, inline: true },
    { name: 'Rank Damage', value: rankDamage, inline: true },
    { name: 'Damage mingguan', value: `${nl(weekly?.value)}${weekly?.rank ? ` · #${nl(weekly.rank)}` : ''}`, inline: true },
    { name: 'Total Wealth', value: wealthValue, inline: true },
    { name: 'Rank Wealth', value: rankWealth, inline: true },
    { name: 'Negara', value: countryName, inline: true },
    { name: 'MU', value: muName, inline: true },
    { name: 'Partai', value: partyName, inline: true },
    { name: 'Premium', value: p.infos?.isPremium ? 'Ya' : 'Tidak', inline: true },
  ];

  if (w) {
    fields.push({
      name: 'Rincian Wealth',
value: [
  `🏭 Perusahaan: **${money(w.companies)}**`,
  `📦 Item: **${money(w.items)}**`,
  `💲 Uang: **${money(w.money)}**`,
  `👔 Equipment: **${money(w.equipments)}**`,
  `⚔️ Senjata: **${money(w.weapons)}**`,
].join('\n'),
inline: false,
    });
  }

  const embed: any = {
    color: p.isActive ? 0x22c55e : 0x64748b,
    title: p.username || p._id,
    url: `https://app.warera.io/user/${p._id}`,
    thumbnail: p.avatarUrl ? { url: p.avatarUrl } : undefined,
    footer: { text: `ID: ${p._id}${baselineDate ? ` · baseline ${baselineDate}` : ''}` },
    fields,
  };

  if (SHOW_IDS) {
    embed.fields.push({ name: 'Debug', value: `country:${p.country || '-'} mu:${p.mu || '-'} party:${p.party || '-'}`, inline: false });
  }

  return embed;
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
    const raw = getOption(interaction, 'username') ?? getOption(interaction, 'user');
    if (!raw || !raw.trim()) {
      await editFollowup(appId, token, { content: 'Isi username, ID, atau link WarEra.' });
      return;
    }

    const userId = await resolveUserId(raw);
    if (!userId) {
      await editFollowup(appId, token, {
        content: `User \`${raw.trim()}\` tidak ditemukan.`,
      });
      return;
    }

    const profile = await callProcedure<WareraProfile>('user.getUserById', { userId });
    if (!profile || !profile._id) {
      await editFollowup(appId, token, { content: 'Profil tidak ditemukan.' });
      return;
    }

    const [country, mu, party] = await Promise.all([
      profile.country ? callProcedure<CountryInfo>('country.getCountryById', { countryId: profile.country }) : Promise.resolve(null),
      profile.mu ? callProcedure<MuInfo>('mu.getById', { muId: profile.mu }) : Promise.resolve(null),
      profile.party ? callProcedure<PartyInfo>('party.getById', { partyId: profile.party }) : Promise.resolve(null),
    ]);

    // Delta pakai angka "hidup": stats.damagesCount & stats.wealth.total.
    // Ranking tetap dipakai untuk posisi global (update-nya harian).
    const current = {
      damages: Number(profile.stats?.damagesCount ?? profile.rankings?.userDamages?.value ?? 0),
      wealth: Number(profile.stats?.wealth?.total ?? profile.rankings?.userWealth?.value ?? 0),
      rankDamages: Number(profile.rankings?.userDamages?.rank ?? 0),
      rankWealth: Number(profile.rankings?.userWealth?.rank ?? 0),
    };

    const today = utcToday();
    const baseline = await getLatestBaseline(env.DB, profile._id, today);
    const delta = computeDelta(current, baseline, today);
    await upsertToday(env.DB, profile._id, today, current);

    await editFollowup(appId, token, {
      embeds: [buildEmbed(profile, country, mu, party, delta, baseline?.snapshot_date ?? null)],
    });
  } catch (e: any) {
    console.log(`[DISCORD] handleProfil error: ${e?.message || e}`);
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
    if (interaction.data?.name === 'order') {
      // TODO: Implementasi logika /order
      return Response.json({
        type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
        data: { content: 'Fitur /order sedang dalam pengembangan.' }
      });
    }
  }

  return new Response('Not implemented', { status: 501 });
};
