// scripts/register-discord-command.mjs
// Daftarkan slash commands secara massal (PUT).
// Menimpa semua command lama yang tidak ada di list ini.
// Jalankan: npm run discord:register

import 'dotenv/config';

const token = process.env.DISCORD_TOKEN;
const appId = process.env.DISCORD_APPLICATION_ID;
const guildId = process.env.DISCORD_GUILD_ID || '';

if (!token || !appId) {
  console.error('Set DISCORD_TOKEN dan DISCORD_APPLICATION_ID di .env dulu.');
  process.exit(1);
}

const commands = [
  {
    name: 'profil',
    description: 'Lihat profil WarEra dari username, ID, atau link',
    options: [
      {
        type: 3, // STRING
        name: 'username',
        description: 'Username, ID user, atau link app.warera.io/user/...',
        required: true,
      },
    ],
  },
  {
    name: 'market',
    description: 'Harga, likuiditas, tren 24h/7d, dan spread item bursa',
    options: [
      {
        type: 3, // STRING
        name: 'item',
        description: 'Kode/nama item (kosongkan untuk tabel semua item)',
        required: false,
      },
    ],
  },
  {
    name: 'activity',
    description: 'Top buyer & seller bursa dari agregat turnover',
    options: [
      {
        type: 3, // STRING
        name: 'range',
        description: 'Rentang waktu agregat',
        required: false,
        choices: [
          { name: '24 jam', value: '24h' },
          { name: '7 hari', value: '7d' },
        ],
      },
    ],
  },
  {
    name: 'turnover',
    description: 'Ringkasan turnover 24 jam satu item (top buyer & seller)',
    options: [
      {
        type: 3, // STRING
        name: 'item',
        description: 'Kode/nama item (ketik untuk cari)',
        required: true,
        autocomplete: true,
      },
    ],
  },
  {
    name: 'item',
    description: 'Grafik candle harga + kedalaman market satu item',
    options: [
      {
        type: 3, // STRING
        name: 'item',
        description: 'Pilih item (ketik untuk cari)',
        required: true,
        autocomplete: true,
      },
    ],
  },
  {
    name: 'order',
    description: 'Cek semua order terbuka pemain + posisi antriannya',
    options: [
      {
        type: 3, // STRING
        name: 'user',
        description: 'Username, ID user, atau link WarEra',
        required: true,
      },
      {
        type: 3, // STRING
        name: 'item',
        description: 'Opsional: batasi ke satu item (ketik untuk cari)',
        required: false,
        autocomplete: true,
      },
    ],
  },
  {
    name: 'optimize',
    description: 'Auto optimasi pabrik & rencana mutasi karyawan (Pabrik & Perusahaan)',
    options: [
      {
        type: 3, // STRING
        name: 'username',
        description: 'Username, ID user, atau link app.warera.io/user/...',
        required: true,
      },
    ],
  },
  {
    name: 'combat',
    description: 'Saran skill & gear unit tempur: damage/hari, per hit, atau hemat gold',
    options: [
      {
        type: 3, // STRING
        name: 'user',
        description: 'Username, ID user, atau link app.warera.io/user/...',
        required: true,
      },
      {
        type: 3, // STRING
        name: 'goal',
        description: 'Tujuan optimasi (default: damage per hari)',
        required: false,
        choices: [
          { name: 'Damage per hari', value: 'harian' },
          { name: 'Damage per hit', value: 'damage' },
          { name: 'Paling hemat gold', value: 'hemat' },
        ],
      },
    ],
  },
  {
    name: 'tx',
    description: 'Ringkasan transaksi FIFO 1 hari terakhir (Personal, MU, Negara, Partai)',
    options: [
      {
        type: 3, // STRING
        name: 'user',
        description: 'Username, ID user, atau link WarEra',
        required: true,
      },
    ],
  },
  {
    name: 'help',
    description: 'Tampilkan daftar command & contoh penggunaan bot',
  },
];

const url = guildId
  ? `https://discord.com/api/v10/applications/${appId}/guilds/${guildId}/commands`
  : `https://discord.com/api/v10/applications/${appId}/commands`;

const res = await fetch(url, {
  method: 'PUT',
  headers: {
    Authorization: `Bot ${token}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify(commands),
});

if (!res.ok) {
  console.error(`Gagal register commands: HTTP ${res.status}`);
  console.error(await res.text());
  process.exit(1);
}

const data = await res.json();
console.log('Commands tersinkron:', data.map((c) => '/' + c.name).join(', '));
