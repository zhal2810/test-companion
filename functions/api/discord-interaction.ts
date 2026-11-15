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
  const weeklyDamage = weekly?.value
    ? `${nl(weekly.value)}${weekly.rank ? ` · #${nl(weekly.rank)}` : ''}\n${deltaLine(delta?.weeklyDamages ?? null, fmtSignedInt)}`
    : '—';

  const fields: any[] = [
    { name: 'Level', value: `${nl(p.leveling?.level)}${Number(p.leveling?.prestigeLevel) > 0 ? ` (P${p.leveling?.prestigeLevel})` : ''}`, inline: true },
    { name: 'Militer', value: nl(p.militaryRank), inline: true },
    { name: 'Status', value: p.isActive ? 'Aktif' : 'Tidak aktif', inline: true },
    { name: 'Total Damage', value: damageValue, inline: true },
    { name: 'Rank Damage', value: rankDamage, inline: true },
    { name: 'Damage mingguan', value: weeklyDamage, inline: true },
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

// ─── Market ──────────────────────────────────────────────────────────────────

interface MarketItem {
  itemCode: string;
  price: number;
  change24h: number | null;
  change7d: number | null;
  volume24h: number;
  topBuy?: { price: number; qty: number } | null;
  topSell?: { price: number; qty: number } | null;
  bookBuy?: { price: number; quantity: number }[];
  bookSell?: { price: number; quantity: number }[];
}

interface MarketRow {
  code: string;
  name: string;
  price: number;
  liquidity: number;
  change24h: number | null;
  change7d: number | null;
  spreadPct: number | null;
  volume24h: number;
  depthValue: number;
  topBid: number | null;
  topAsk: number | null;
}

async function fetchWithTimeout(url: string, ms = 8000, init: RequestInit = {}): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: controller.signal, headers: { Accept: 'application/json', ...(init.headers ?? {}) } });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchMarketItems(): Promise<MarketItem[]> {
  try {
    const res = await fetchWithTimeout(`${COMPANION_BASE}/api/tracker/market-overview`);
    if (!res.ok) return [];
    const json: any = await res.json();
    const items = json?.data?.items;
    return Array.isArray(items) ? (items as MarketItem[]) : [];
  } catch (e) {
    console.log(`[DISCORD] fetchMarketItems error: ${e}`);
    return [];
  }
}

function itemName(code: string): string {
  return code
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function liquidityScore(turnover24h: number, depthValue: number, spreadPct: number | null): number {
  const volScore = clamp01((Math.log10(turnover24h + 1) - 3) / (Math.log10(5_000_000) - 3));
  const depthScore = clamp01((Math.log10(depthValue + 1) - 4) / (Math.log10(500_000) - 4));
  const spreadScore = spreadPct === null ? 0.3 : clamp01(1 - spreadPct / 2);
  return Math.round(100 * (0.5 * volScore + 0.3 * depthScore + 0.2 * spreadScore));
}

function sumBook(levels: { price?: number; quantity?: number }[] | undefined): number {
  let value = 0;
  for (const l of levels ?? []) {
    const price = Number(l?.price);
    const qty = Number(l?.quantity);
    if (price > 0 && qty > 0) value += price * qty;
  }
  return value;
}

function buildMarketRows(items: MarketItem[]): MarketRow[] {
  return items
    .map((it) => {
      const price = Number(it.price) || 0;
      const bid = Number(it.topBuy?.price) || 0;
      const ask = Number(it.topSell?.price) || 0;
      const topBid = bid > 0 ? bid : null;
      const topAsk = ask > 0 ? ask : null;
      const mid = topBid && topAsk ? (topBid + topAsk) / 2 : 0;
      const spreadPct = topBid && topAsk && mid > 0 ? ((topAsk - topBid) / mid) * 100 : null;
      const depthValue = sumBook(it.bookBuy) + sumBook(it.bookSell);
      const turnover = (Number(it.volume24h) || 0) * price;
      return {
        code: String(it.itemCode || ''),
        name: itemName(String(it.itemCode || '')),
        price,
        liquidity: liquidityScore(turnover, depthValue, spreadPct),
        change24h: Number.isFinite(Number(it.change24h)) ? Number(it.change24h) : null,
        change7d: Number.isFinite(Number(it.change7d)) ? Number(it.change7d) : null,
        spreadPct,
        volume24h: Number(it.volume24h) || 0,
        depthValue,
        topBid,
        topAsk,
      };
    })
    .filter((r) => r.code)
    .sort((a, b) => b.volume24h - a.volume24h);
}

function fmtPrice(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return '—';
  if (n >= 100) return n.toLocaleString('id-ID', { maximumFractionDigits: 0 });
  if (n >= 1) return n.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (n >= 0.01) return n.toFixed(3);
  return n.toFixed(5);
}

function fmtPct(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return '—';
  return `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
}

function pad(s: string, width: number): string {
  return s.length >= width ? s.slice(0, width) : s + ' '.repeat(width - s.length);
}

function padStart(s: string, width: number): string {
  return s.length >= width ? s.slice(0, width) : ' '.repeat(width - s.length) + s;
}

function marketTable(rows: MarketRow[]): string {
  const header =
    `${pad('Item', 12)}${padStart('Price', 9)}${padStart('Lik', 5)}${padStart('24h', 9)}${padStart('7d', 9)}${padStart('Sprd', 7)}`;
  const lines = rows.map((r) =>
    `${pad(r.name, 12)}${padStart(fmtPrice(r.price), 9)}${padStart(String(r.liquidity), 5)}${padStart(fmtPct(r.change24h), 9)}${padStart(fmtPct(r.change7d), 9)}${padStart(r.spreadPct === null ? '—' : r.spreadPct.toFixed(2) + '%', 7)}`,
  );
  return ['```', header, ...lines, '```'].join('\n');
}

async function handleMarket(interaction: any, env: Env): Promise<void> {
  const appId = env.DISCORD_APPLICATION_ID;
  const token = interaction.token;

  try {
    const raw = (getOption(interaction, 'item') || '').trim();
    const items = await fetchMarketItems();
    if (items.length === 0) {
      await editFollowup(appId, token, { content: 'Data market tidak tersedia.' });
      return;
    }

    const rows = buildMarketRows(items);

    if (raw) {
      const q = raw.toLowerCase().replace(/\s+/g, '');
      const row = rows.find(
        (r) => r.code.toLowerCase() === q || r.name.toLowerCase().replace(/\s+/g, '') === q,
      );
      if (!row) {
        await editFollowup(appId, token, {
          content: `Item \`${raw}\` tidak ada. Pilihan: ${rows.map((r) => r.code).join(', ')}`,
        });
        return;
      }

      const embed = {
        color: 0x38bdf8,
        title: `${row.name} (${row.code})`,
        url: `${COMPANION_BASE}/bursa/item/${row.code}`,
        fields: [
          { name: 'Price', value: `${fmtPrice(row.price)} G`, inline: true },
          { name: 'Likuiditas', value: `${row.liquidity}/100`, inline: true },
          { name: 'Spread', value: row.spreadPct === null ? '—' : `${row.spreadPct.toFixed(2)}%`, inline: true },
          { name: '24h', value: fmtPct(row.change24h), inline: true },
          { name: '7d', value: fmtPct(row.change7d), inline: true },
          { name: 'Volume 24h', value: nl(row.volume24h), inline: true },
          { name: 'Top Bid', value: row.topBid ? `${fmtPrice(row.topBid)} G` : '—', inline: true },
          { name: 'Top Ask', value: row.topAsk ? `${fmtPrice(row.topAsk)} G` : '—', inline: true },
          { name: 'Kedalaman Book', value: `${fmtPrice(row.depthValue)} G`, inline: true },
        ],
        footer: { text: 'Sumber: market-overview · diurutkan volume 24h' },
      };
      await editFollowup(appId, token, { embeds: [embed] });
      return;
    }

    const embed = {
      color: 0x38bdf8,
      title: 'Market Overview',
      url: `${COMPANION_BASE}/bursa/item`,
      description: marketTable(rows),
      footer: { text: `${rows.length} item · Lik = skor likuiditas 0-100 · Sprd = spread bid/ask` },
    };
    await editFollowup(appId, token, { embeds: [embed] });
  } catch (e: any) {
    console.log(`[DISCORD] handleMarket error: ${e?.message || e}`);
    await editFollowup(appId, token, { content: 'Gagal ambil data market.' });
  }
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

const ITEM_CHOICES: { code: string; name: string }[] = [
  'ammo', 'bread', 'case1', 'case2', 'coca', 'cocain', 'concrete', 'cookedFish',
  'fish', 'grain', 'heavyAmmo', 'iron', 'lead', 'lightAmmo', 'limestone',
  'livestock', 'oil', 'paper', 'petroleum', 'scraps', 'steak', 'steel', 'wood',
  'woodenCase',
].map((code) => ({ code, name: itemName(code) }));

interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

async function fetchCandles(itemCode: string, tf: string): Promise<Candle[]> {
  try {
    const qs = new URLSearchParams({ itemCode, tf }).toString();
    const res = await fetchWithTimeout(`${COMPANION_BASE}/api/tracker/candles?${qs}`);
    if (!res.ok) return [];
    const json: any = await res.json();
    const list = json?.data?.candles;
    return Array.isArray(list) ? (list as Candle[]) : [];
  } catch (e) {
    console.log(`[DISCORD] fetchCandles error: ${e}`);
    return [];
  }
}

function round(n: number, digits = 5): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function quickChartLongUrl(config: unknown): string {
  const c = encodeURIComponent(JSON.stringify(config));
  return `https://quickchart.io/chart?w=900&h=360&bkg=%230C0D13&v=4&c=${c}`;
}

/**
 * Discord menolak embed image.url > 2048 karakter, sementara config candlestick
 * ~5.7k karakter. Jadi render dulu ke QuickChart, ambil URL pendek /chart/render/…
 * Fallback ke URL panjang kalau service-nya gagal.
 */
async function quickChartUrl(config: unknown): Promise<string> {
  try {
    const res = await fetchWithTimeout(
      'https://quickchart.io/chart/create',
      10000,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          version: '4',
          backgroundColor: '#0C0D13',
          width: 900,
          height: 360,
          chart: config,
        }),
      },
    );
    if (res.ok) {
      const json: any = await res.json();
      if (typeof json?.url === 'string' && json.url.length <= 2000) return json.url;
    }
    console.log(`[DISCORD] quickchart create HTTP ${res.status}`);
  } catch (e) {
    console.log(`[DISCORD] quickchart create error: ${e}`);
  }
  return quickChartLongUrl(config);
}

async function priceChartUrl(code: string, candles: Candle[]): Promise<string> {
  // Batasi ~48 candle terakhir supaya URL tidak kepanjangan.
  const slice = candles.slice(-48);
  const data = slice.map((c) => ({
    x: c.time * 1000,
    o: round(c.open),
    h: round(c.high),
    l: round(c.low),
    c: round(c.close),
  }));

  return quickChartUrl({
    type: 'candlestick',
    data: {
      datasets: [
        {
          label: code,
          data,
          color: { up: '#22c55e', down: '#ef4444', unchanged: '#94a3b8' },
        },
      ],
    },
    options: {
      plugins: { legend: { display: false } },
      scales: {
        x: {
          type: 'timeseries',
          time: { unit: 'hour' },
          ticks: { color: '#94a3b8', maxTicksLimit: 7, font: { size: 9 } },
          grid: { color: 'rgba(148,163,184,0.12)' },
        },
        y: {
          ticks: { color: '#94a3b8', font: { size: 9 } },
          grid: { color: 'rgba(148,163,184,0.12)' },
        },
      },
    },
  });
}

async function depthChartUrl(item: MarketItem): Promise<string> {
  const bids = (item.bookBuy ?? [])
    .map((l) => ({ price: Number(l.price), qty: Number(l.quantity) }))
    .filter((l) => l.price > 0 && l.qty > 0)
    .sort((a, b) => b.price - a.price)
    .slice(0, 18);
  const asks = (item.bookSell ?? [])
    .map((l) => ({ price: Number(l.price), qty: Number(l.quantity) }))
    .filter((l) => l.price > 0 && l.qty > 0)
    .sort((a, b) => a.price - b.price)
    .slice(0, 18);

  const bidCum = new Map<number, number>();
  let acc = 0;
  for (const l of bids) {
    acc += l.qty;
    bidCum.set(l.price, acc);
  }
  const askCum = new Map<number, number>();
  acc = 0;
  for (const l of asks) {
    acc += l.qty;
    askCum.set(l.price, acc);
  }

  const prices = Array.from(new Set([...bidCum.keys(), ...askCum.keys()])).sort((a, b) => a - b);
  const labels = prices.map((p) => fmtPrice(p));

  return quickChartUrl({
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Bid (kumulatif)',
          data: prices.map((p) => bidCum.get(p) ?? null),
          backgroundColor: '#22c55e',
          barPercentage: 1,
          categoryPercentage: 1,
        },
        {
          label: 'Ask (kumulatif)',
          data: prices.map((p) => askCum.get(p) ?? null),
          backgroundColor: '#ef4444',
          barPercentage: 1,
          categoryPercentage: 1,
        },
      ],
    },
    options: {
      plugins: { legend: { labels: { color: '#e2e8f0', font: { size: 10 } } } },
      scales: {
        x: {
          ticks: { color: '#94a3b8', maxTicksLimit: 8, font: { size: 9 } },
          grid: { display: false },
        },
        y: {
          ticks: { color: '#94a3b8', font: { size: 9 } },
          grid: { color: 'rgba(148,163,184,0.12)' },
        },
      },
    },
  });
}

async function handleItem(interaction: any, env: Env): Promise<void> {
  const appId = env.DISCORD_APPLICATION_ID;
  const token = interaction.token;

  try {
    const raw = (getOption(interaction, 'item') || '').trim();
    console.log(`[DISCORD] /item raw="${raw}"`);
    if (!raw) {
      await editFollowup(appId, token, { content: 'Pilih item dulu.' });
      return;
    }

    const q = raw.toLowerCase().replace(/\s+/g, '');
    const match = ITEM_CHOICES.find(
      (it) => it.code.toLowerCase() === q || it.name.toLowerCase().replace(/\s+/g, '') === q,
    );
    if (!match) {
      console.log(`[DISCORD] /item no match for "${raw}"`);
      await editFollowup(appId, token, {
        content: `Item \`${raw}\` tidak ada. Pilihan: ${ITEM_CHOICES.map((i) => i.code).join(', ')}`,
      });
      return;
    }

    const [items, candles] = await Promise.all([
      fetchMarketItems(),
      fetchCandles(match.code, 'week'),
    ]);
    console.log(`[DISCORD] /item ${match.code} items=${items.length} candles=${candles.length}`);
    const item = items.find((it) => String(it.itemCode) === match.code);
    const rows = buildMarketRows(item ? [item] : []);
    const row = rows[0] ?? null;

    const [priceUrl, depthUrl] = await Promise.all([
      candles.length > 0 ? priceChartUrl(match.code, candles) : Promise.resolve(null),
      item ? depthChartUrl(item) : Promise.resolve(null),
    ]);
    console.log(`[DISCORD] /item charts price=${priceUrl?.length ?? 0} depth=${depthUrl?.length ?? 0}`);

    const embeds: any[] = [];

    if (candles.length > 0 && priceUrl) {
      embeds.push({
        color: 0x38bdf8,
        title: `${match.name} · Price Chart (7d)`,
        url: `${COMPANION_BASE}/bursa/item/${match.code}`,
        image: { url: priceUrl },
        footer: { text: `${candles.length} candle · tf week · sumber: /api/tracker/candles` },
      });
    }

    if (item && depthUrl) {
      embeds.push({
        color: 0x22c55e,
        title: `${match.name} · Market Depth`,
        image: { url: depthUrl },
        footer: { text: 'Bid hijau = kumulatif beli · Ask merah = kumulatif jual' },
      });
    }

    if (row) {
      embeds.push({
        color: 0x0ea5e9,
        title: `${match.name} (${match.code})`,
        url: `${COMPANION_BASE}/bursa/item/${match.code}`,
        fields: [
          { name: 'Price', value: `${fmtPrice(row.price)} G`, inline: true },
          { name: 'Likuiditas', value: `${row.liquidity}/100`, inline: true },
          { name: 'Spread', value: row.spreadPct === null ? '—' : `${row.spreadPct.toFixed(2)}`, inline: true },
          { name: '24h', value: fmtPct(row.change24h), inline: true },
          { name: '7d', value: fmtPct(row.change7d), inline: true },
          { name: 'Volume 24h', value: nl(row.volume24h), inline: true },
          { name: 'Top Bid', value: row.topBid ? `${fmtPrice(row.topBid)} G` : '—', inline: true },
          { name: 'Top Ask', value: row.topAsk ? `${fmtPrice(row.topAsk)} G` : '—', inline: true },
          { name: 'Kedalaman Book', value: `${fmtPrice(row.depthValue)} G`, inline: true },
        ],
      });
    }

    if (embeds.length === 0) {
      await editFollowup(appId, token, { content: 'Data item tidak tersedia.' });
      return;
    }

    await editFollowup(appId, token, { embeds });
  } catch (e: any) {
    console.log(`[DISCORD] handleItem error: ${e?.message || e}`);
    await editFollowup(appId, token, { content: 'Gagal ambil detail item.' });
  }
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
      weeklyDamages: Number(profile.rankings?.weeklyUserDamages?.value ?? 0),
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

  if (interaction.type === InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE) {
    const focused = (interaction.data?.options ?? []).find((o: any) => o.focused);
    const text = String(focused?.value ?? '').toLowerCase().replace(/\s+/g, '');
    const choices = ITEM_CHOICES
      .filter((it) =>
        !text ||
        it.code.toLowerCase().includes(text) ||
        it.name.toLowerCase().replace(/\s+/g, '').includes(text),
      )
      .slice(0, 25)
      .map((it) => ({ name: `${it.name} (${it.code})`, value: it.code }));

    return Response.json({
      type: InteractionResponseType.APPLICATION_COMMAND_AUTOCOMPLETE_RESULT,
      data: { choices },
    });
  }

  if (interaction.type === InteractionType.APPLICATION_COMMAND) {
    if (interaction.data?.name === 'profil') {
      context.waitUntil(handleProfil(interaction, env));
      return Response.json({ type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE });
    }
    if (interaction.data?.name === 'market') {
      context.waitUntil(handleMarket(interaction, env));
      return Response.json({ type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE });
    }
    if (interaction.data?.name === 'item') {
      context.waitUntil(handleItem(interaction, env));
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
