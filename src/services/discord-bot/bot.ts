import { Client, GatewayIntentBits } from 'discord.js';
import dotenv from 'dotenv';

dotenv.config();

const client = new Client({ 
  intents: [
    GatewayIntentBits.Guilds, 
    GatewayIntentBits.GuildMessages, 
    GatewayIntentBits.MessageContent
  ] 
});

client.once('ready', () => {
  console.log(`Bot logged in as ${client.user?.tag}`);
});

client.on('messageCreate', async (message) => {
  if (message.author.bot) return;
  
  const regex = /app\.warera\.io\/user\/([a-zA-Z0-9]+)/;
  const match = message.content.match(regex);
  
  if (match) {
    const userId = match[1];
    try {
      // Sesuaikan endpoint fetch dengan API companion
      const response = await fetch(`https://test-companion.pages.dev/saya/profil?id=${userId}`);
      const data = await response.json();
      message.reply(`Profil ditemukan: ${JSON.stringify(data)}`);
    } catch (e) {
      console.error(e);
      message.reply('Gagal ambil data profil.');
    }
  }
});

client.login(process.env.DISCORD_TOKEN);
