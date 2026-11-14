// scripts/register-discord-command.mjs
// Daftarkan slash command /profil ke Discord.
// Butuh di .env: DISCORD_TOKEN, DISCORD_APPLICATION_ID
// Opsional: DISCORD_GUILD_ID (kalau diisi → command langsung aktif di server itu;
// kalau kosong → command global, bisa perlu sampai 1 jam untuk muncul).
//
// Jalankan: node scripts/register-discord-command.mjs

import 'dotenv/config';

const token = process.env.DISCORD_TOKEN;
const appId = process.env.DISCORD_APPLICATION_ID;
const guildId = process.env.DISCORD_GUILD_ID || '';

if (!token || !appId) {
  console.error('Set DISCORD_TOKEN dan DISCORD_APPLICATION_ID di .env dulu.');
  process.exit(1);
}

const command = {
  name: 'profil',
  description: 'Lihat profil WarEra dari link atau ID user',
  options: [
    {
      type: 3, // STRING
      name: 'link',
      description: 'Link in-game (https://app.warera.io/user/...) atau ID user',
      required: true,
    },
  ],
};

const base = `https://discord.com/api/v10/applications/${appId}`;
const url = guildId ? `${base}/guilds/${guildId}/commands` : `${base}/commands`;

const headers = {
  Authorization: `Bot ${token}`,
  'Content-Type': 'application/json',
};

const existingRes = await fetch(url, { headers });
const existing = existingRes.ok ? await existingRes.json() : [];

const found = Array.isArray(existing) ? existing.find((c) => c.name === command.name) : null;

const res = found
  ? await fetch(`${url}/${found.id}`, { method: 'PATCH', headers, body: JSON.stringify(command) })
  : await fetch(url, { method: 'POST', headers, body: JSON.stringify(command) });

if (!res.ok) {
  console.error(`Gagal daftar command: HTTP ${res.status}`);
  console.error(await res.text());
  process.exit(1);
}

const data = await res.json();
console.log(`${found ? 'Diperbarui' : 'Dibuat'} command /${data.name} (id: ${data.id}) di ${guildId ? `guild ${guildId}` : 'global'}.`);
