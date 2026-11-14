import { Client, GatewayIntentBits, EmbedBuilder, Message } from 'discord.js';
import 'dotenv/config';

const COMPANION_BASE = 'https://test-companion.pages.dev';
const LINK_REGEX = /app\.warera\.io\/user\/([a-f0-9]{24})/i;

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

interface WareraProfile {
  _id: string;
  username?: string;
  country?: string;
  avatarUrl?: string;
  isActive?: boolean;
  militaryRank?: number;
  createdAt?: string;
  mu?: string;
  leveling?: { level?: number; prestigeLevel?: number; totalXp?: number };
  stats?: { damagesCount?: number };
  rankings?: {
    userWealth?: { value?: number; rank?: number; tier?: string };
    userDamages?: { value?: number; rank?: number; tier?: string };
    weeklyUserDamages?: { value?: number; rank?: number; tier?: string };
  };
  infos?: { isPremium?: boolean };
}

const fmt = (n: number | undefined): string =>
  typeof n === 'number' && Number.isFinite(n) ? n.toLocaleString('id-ID') : '—';

async function fetchProfile(userId: string): Promise<WareraProfile | null> {
  const url = `${COMPANION_BASE}/api/players/user.getUserLite?userId=${encodeURIComponent(userId)}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json: any = await res.json();
  const data = json?.result?.data ?? null;
  return data && data._id ? (data as WareraProfile) : null;
}
function scheduleMessageDeletion(message: Message, botReply: Message): void {
  setTimeout(async () => {
    try {
      await message.delete();
      await botReply.delete();
    } catch (err) {
      console.log('Gagal menghapus pesan (pastikan bot punya izin Manage Messages):', err);
    }
  }, 300000); // 5 menit
}
  
function buildEmbed(p: WareraProfile): EmbedBuilder {
  const wealth = p.rankings?.userWealth;
  const damage = p.rankings?.userDamages;
  const weekly = p.rankings?.weeklyUserDamages;

  const embed = new EmbedBuilder()
    .setColor(p.isActive ? 0x22c55e : 0x64748b)
    .setTitle(p.username || p._id)
    .setURL(`https://app.warera.io/user/${p._id}`)
    .setFooter({ text: `ID: ${p._id}` })
    .addFields(
      { name: 'Level', value: `${fmt(p.leveling?.level)}${Number(p.leveling?.prestigeLevel) > 0 ? ` (P${p.leveling?.prestigeLevel})` : ''}`, inline: true },
      { name: 'Militer', value: fmt(p.militaryRank), inline: true },
      { name: 'Status', value: p.isActive ? 'Aktif' : 'Tidak aktif', inline: true },
      { name: 'Damage total', value: `${fmt(damage?.value)}${damage?.rank ? ` · #${fmt(damage.rank)}` : ''}`, inline: true },
      { name: 'Damage mingguan', value: `${fmt(weekly?.value)}${weekly?.rank ? ` · #${fmt(weekly.rank)}` : ''}`, inline: true },
      { name: 'Wealth', value: `${fmt(wealth?.value)}${wealth?.rank ? ` · #${fmt(wealth.rank)}` : ''}`, inline: true },
      { name: 'Negara', value: p.country ? `\`${p.country}\`` : '—', inline: true },
      { name: 'MU', value: p.mu ? `\`${p.mu}\`` : '—', inline: true },
      { name: 'Premium', value: p.infos?.isPremium ? 'Ya' : 'Tidak', inline: true },
    );

  if (p.avatarUrl) embed.setThumbnail(p.avatarUrl);
  return embed;
}

client.once('clientReady', () => {
  console.log(`Bot logged in as ${client.user?.tag}`);
});

client.on('messageCreate', async (message) => {
  if (message.author.bot) return;

  const match = message.content.match(LINK_REGEX);
  if (!match) return;

  const userId = match[1].toLowerCase();

  try {
    const profile = await fetchProfile(userId);
    if (!profile) {
      const botReply = await message.reply('Profil tidak ditemukan.');
      scheduleMessageDeletion(message, botReply);
      return;
    }
    const botReply = await message.reply({ embeds: [buildEmbed(profile)] });
    scheduleMessageDeletion(message, botReply);
  } catch (e: any) {
    console.error('fetchProfile error:', e?.message || e);
    const botReply = await message.reply(`Gagal ambil data profil: ${e?.message || 'unknown error'}`);
    scheduleMessageDeletion(message, botReply);
  }
});

client.login(process.env.DISCORD_TOKEN);
