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
    name: 'profit',
    description: 'Item paling profit per company, sadar limit skill & internal supply',
    options: [
      {
        type: 3, // STRING
        name: 'user',
        description: 'Username, ID user, atau link app.warera.io/user/...',
        required: true,
      },
      {
        type: 3, // STRING
        name: 'mode',
        description: 'Mode kalkulasi: auto (default), buy, internal',
        required: false,
        choices: [
          { name: 'auto', value: 'auto' },
          { name: 'buy', value: 'buy' },
          { name: 'internal', value: 'internal' },
        ],
      },
    ],
  },
  {
    name: 'ae',
    description: 'Ranking 20 item produksi dari engine AE level 1-7 (tanpa user, tanpa upah)',
    options: [
      {
        type: 4, // INTEGER
        name: 'level',
        description: 'Level AE 1-7, ketik manual (1 = 24 PP/hari)',
        required: true,
      },
    ],
  },
  {
    name: 'combat',
    description: 'Build Soldier dari /tools/optimizer · rate 0 = auto + Prev/Next; rate >0 = satu build terbaik',
    options: [
      {
        type: 3, // STRING
        name: 'user',
        description: 'Username, ID user, atau link app.warera.io/user/...',
        required: true,
      },
      {
        type: 10, // NUMBER
        name: 'rate',
        description: 'Bounty G per 1k. 0 = auto + semua kandidat (default); >0 = satu build netCost terbaik',
        required: false,
        min_value: 0,
        max_value: 2,
      },
      {
        type: 10, // NUMBER
        name: 'bonus',
        description: 'Battle bonus dalam persen (0–95). Default: 75',
        required: false,
        min_value: 0,
        max_value: 95,
      },
    ],
  },
  {
    name: 'skills',
    description: 'Optimasi skill saja · gear profil dikunci',
    options: [
      {
        type: 3, // STRING
        name: 'user',
        description: 'Username, ID user, atau link app.warera.io/user/...',
        required: true,
      },
      {
        type: 10, // NUMBER
        name: 'rate',
        description: 'Bounty G per 1k. 0 = auto + semua kandidat (default); >0 = satu build netCost terbaik',
        required: false,
        min_value: 0,
        max_value: 2,
      },
      {
        type: 10, // NUMBER
        name: 'bonus',
        description: 'Battle bonus dalam persen (0–95). Default: 75',
        required: false,
        min_value: 0,
        max_value: 95,
      },
    ],
  },
  {
    name: 'gear',
    description: 'Optimasi gear saja · plan + ekonomi tetap',
    options: [
      {
        type: 3, // STRING
        name: 'user',
        description: 'Username, ID user, atau link app.warera.io/user/...',
        required: true,
      },
      {
        type: 10, // NUMBER
        name: 'rate',
        description: 'Bounty G per 1k. 0 = auto + semua kandidat (default); >0 = satu build netCost terbaik',
        required: false,
        min_value: 0,
        max_value: 2,
      },
      {
        type: 10, // NUMBER
        name: 'bonus',
        description: 'Battle bonus dalam persen (0–95). Default: 75',
        required: false,
        min_value: 0,
        max_value: 95,
      },
      {
        type: 3, // STRING
        name: 'preset',
        description: 'Batasi tier gear. Default: auto (dicari bebas)',
        required: false,
        choices: [
          { name: 'Auto', value: 'auto' },
          { name: 'Current', value: 'current' },
          { name: 'Rare', value: 'rare' },
          { name: 'Epic', value: 'epic' },
          { name: 'Legendary', value: 'legendary' },
          { name: 'Mythic', value: 'mythic' },
        ],
      },
    ],
  },
  {
    name: 'tx',
    description: 'Ringkasan FIFO trading 1–30 hari (default 1, max = 30), mulai Personal',
    options: [
      {
        type: 3, // STRING
        name: 'user',
        description: 'Username, ID user, atau link WarEra',
        required: true,
      },
      {
        type: 3, // STRING
        name: 'durasi',
        description: 'Durasi 1–30 hari atau "max" (30 hari). Default: 1',
        required: false,
      },
    ],
  },
  {
    name: 'search',
    description: 'Cari transaksi pembelian item 30 hari dari user/country/MU/party',
    options: [
      {
        type: 3, // STRING
        name: 'query',
        description: 'Format: <nama> <item>. Contoh: zxz steel, indonesia iron',
        required: true,
      },
    ],
  },
  {
    name: 'run',
    description: 'Burst, damage live, dan total 8 jam dari skill + gear yang dipakai',
    options: [
      {
        type: 3, // STRING
        name: 'username',
        description: 'Username, ID user, atau link app.warera.io/user/...',
        required: true,
      },
      {
        type: 10, // NUMBER
        name: 'bonus',
        description: 'Battle bonus dalam persen (0–95)',
        required: true,
        min_value: 0,
        max_value: 95,
      },
      {
        type: 3, // STRING
        name: 'food',
        description: 'Makanan yang dipakai',
        required: true,
        choices: [
          { name: 'Bread (+10%)', value: 'bread' },
          { name: 'Steak (+15%)', value: 'steak' },
          { name: 'Cooked Fish (+20%)', value: 'cookedFish' },
        ],
      },
    ],
  },
  {
    name: 'top',
    description: 'Top damage hari ini (default: user)',
    options: [
      {
        type: 3, // STRING
        name: 'kategori',
        description: 'Kelompokkan berdasarkan total damage hari ini',
        required: false,
        choices: [
          { name: 'User', value: 'user' },
          { name: 'MU', value: 'mu' },
          { name: 'Country', value: 'country' },
        ],
      },
    ],
  },
  // ── Admin monitoring (tidak muncul di /help, hanya untuk Administrator) ──
  {
    name: 'log',
    description: 'Admin: tampilkan log terbaru service VPS',
    default_member_permissions: '8',
    dm_permission: false,
    options: [
      {
        type: 3, // STRING
        name: 'unit',
        description: 'Service yang dicek (default era-web)',
        required: false,
        choices: [
          { name: 'era-web', value: 'era-web' },
          { name: 'era-discord-signal', value: 'era-discord-signal' },
          { name: 'era-bursa', value: 'era-bursa' },
          { name: 'era-turnover', value: 'era-turnover' },
          { name: 'era-market-tax', value: 'era-market-tax' },
          { name: 'era-countries', value: 'era-countries' },
          { name: 'era-contract-baseline', value: 'era-contract-baseline' },
        ],
      },
      {
        type: 4, // INTEGER
        name: 'lines',
        description: 'Jumlah baris (5-40, default 20)',
        required: false,
        min_value: 5,
        max_value: 40,
      },
    ],
  },
  {
    name: 'error',
    description: 'Admin: ringkasan unit gagal & warning/error terbaru',
    default_member_permissions: '8',
    dm_permission: false,
  },
  {
    name: 'status',
    description: 'Admin: status VPS, timer, dan cron terakhir',
    default_member_permissions: '8',
    dm_permission: false,
  },
  {
    name: 'progress',
    description: 'Admin: cek progres ingest/sync (dim_user + crawl cursor)',
    default_member_permissions: '8',
    dm_permission: false,
    options: [{
      type: 3, // STRING
      name: 'section',
      description: 'all/detail/crawl (default all)',
      required: false,
      choices: [
        { name: 'all', value: 'all' },
        { name: 'detail (dim_user)', value: 'detail' },
        { name: 'crawl (cursor)', value: 'crawl' },
      ],
    }],
  },
  {
    name: 'usage',
    description: 'Cek statistik pemakaian ammo harian',
    options: [
      {
        type: 3, // STRING
        name: 'item',
        description: 'Kode ammo (contoh: heavyAmmo)',
        required: false,
        autocomplete: true,
      },
    ],
  },
  {
    name: 'signal',
    description: 'Lihat sinyal market food/ammo (BUY/SELL/BALANCED)',
    options: [
      {
        type: 3, // STRING
        name: 'item',
        description: 'Kode item (contoh: heavyAmmo, cookedFish)',
        required: false,
        autocomplete: true,
      },
    ],
  },
  {
    name: 'battle',
    description: 'Lihat daftar battle aktif + damage hari ini',
    options: [
      {
        type: 10, // NUMBER
        name: 'limit',
        description: 'Jumlah battle (5-20, default 10)',
        required: false,
        min_value: 5,
        max_value: 20,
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
