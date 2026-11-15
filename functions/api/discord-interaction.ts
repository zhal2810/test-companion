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
import {
  calculateLedger,
  type LedgerEntityMode,
  type LedgerItemTotal,
} from './_shared/ledger';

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
      const detailId = await editFollowup(appId, token, { embeds: [embed] });
      await autoDeleteAfter(appId, token, detailId, 15_000);
      return;
    }

    const embed = {
      color: 0x38bdf8,
      title: 'Market Overview',
      url: `${COMPANION_BASE}/bursa/item`,
      description: marketTable(rows),
      footer: { text: `${rows.length} item · Lik = skor likuiditas 0-100 · Sprd = spread bid/ask` },
    };
    const overviewId = await editFollowup(appId, token, { embeds: [embed] });
    await autoDeleteAfter(appId, token, overviewId, 15_000);
  } catch (e: any) {
    console.log(`[DISCORD] handleMarket error: ${e?.message || e}`);
    await editFollowup(appId, token, { content: 'Gagal ambil data market.' });
  }
}

async function editFollowup(appId: string, token: string, payload: unknown): Promise<string | null> {
  const url = `https://discord.com/api/v10/webhooks/${appId}/${token}/messages/@original`;
  const res = await fetch(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    console.log(`[DISCORD] editFollowup HTTP ${res.status}: ${await res.text()}`);
    return null;
  }
  try {
    const msg: any = await res.json();
    return String(msg?.id || '');
  } catch {
    return null;
  }
}

async function autoDeleteAfter(appId: string, token: string, messageId: string | null, ms: number) {
  if (!messageId || ms <= 0) return;
  const url = `https://discord.com/api/v10/webhooks/${appId}/${token}/messages/${messageId}`;
  await new Promise<void>((resolve) => setTimeout(resolve, ms));
  try {
    const res = await fetch(url, { method: 'DELETE' });
    if (!res.ok) console.log(`[DISCORD] autoDelete HTTP ${res.status}: ${await res.text()}`);
  } catch (e: any) {
    console.log(`[DISCORD] autoDelete error: ${e?.message || e}`);
  }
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

async function depthChartUrl(code: string, bid: SideStats, ask: SideStats): Promise<string | null> {
  const bidLevels = bid.levels.slice(0, 20).reverse();
  const askLevels = ask.levels.slice(0, 20);
  if (bidLevels.length === 0 && askLevels.length === 0) return null;

  const prices = Array.from(
    new Set([...bidLevels.map((l) => l.price), ...askLevels.map((l) => l.price)]),
  ).sort((a, b) => a - b);
  const labels = prices.map((p) => fmtPrice(p));

  const bidQty = new Map(bidLevels.map((l) => [l.price, l.qty]));
  const askQty = new Map(askLevels.map((l) => [l.price, l.qty]));
  const bidCum = new Map(bidLevels.map((l) => [l.price, l.depth]));
  const askCum = new Map(askLevels.map((l) => [l.price, l.depth]));

  return quickChartUrl({
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Bid size',
          data: prices.map((p) => bidQty.get(p) ?? null),
          backgroundColor: 'rgba(34,197,94,0.85)',
          barPercentage: 1,
          categoryPercentage: 0.9,
          yAxisID: 'y',
        },
        {
          label: 'Ask size',
          data: prices.map((p) => askQty.get(p) ?? null),
          backgroundColor: 'rgba(239,68,68,0.85)',
          barPercentage: 1,
          categoryPercentage: 0.9,
          yAxisID: 'y',
        },
        {
          label: 'Bid depth',
          data: prices.map((p) => bidCum.get(p) ?? null),
          type: 'line',
          borderColor: '#22c55e',
          backgroundColor: 'transparent',
          borderWidth: 2,
          pointRadius: 0,
          spanGaps: true,
          yAxisID: 'y1',
        },
        {
          label: 'Ask depth',
          data: prices.map((p) => askCum.get(p) ?? null),
          type: 'line',
          borderColor: '#ef4444',
          backgroundColor: 'transparent',
          borderWidth: 2,
          pointRadius: 0,
          spanGaps: true,
          yAxisID: 'y1',
        },
      ],
    },
    options: {
      plugins: {
        title: {
          display: true,
          text: `${code} · depth (bar = size/level, garis = kumulatif)`,
          color: '#e2e8f0',
          font: { size: 11 },
        },
        legend: { labels: { color: '#e2e8f0', font: { size: 9 }, boxWidth: 10 } },
      },
      scales: {
        x: {
          ticks: { color: '#94a3b8', maxTicksLimit: 14, font: { size: 8 } },
          grid: { display: false },
        },
        y: {
          position: 'left',
          title: { display: true, text: 'size', color: '#64748b', font: { size: 9 } },
          ticks: { color: '#94a3b8', font: { size: 8 } },
          grid: { color: 'rgba(148,163,184,0.10)' },
        },
        y1: {
          position: 'right',
          title: { display: true, text: 'depth', color: '#64748b', font: { size: 9 } },
          ticks: { color: '#94a3b8', font: { size: 8 } },
          grid: { drawOnChartArea: false },
        },
      },
    },
  });
}

// ─── Order book (depth + atribusi) ───────────────────────────────────────────

interface MarketOrder {
  _id?: string;
  user?: string;
  username?: string;
  quantity?: number;
  price?: number;
  offerAt?: string;
  mu?: string;
  country?: string;
}

interface DepthLevel {
  price: number;
  qty: number;
  orders: number;
  depth: number;
}

interface SideStats {
  levels: DepthLevel[];
  totalQty: number;
  totalValue: number;
  best: number | null;
  personalUsers: number;
  personalQty: number;
  muCount: number;
  muQty: number;
  countryCount: number;
  countryQty: number;
}

async function fetchOrders(
  itemCode: string,
  limit = 100,
): Promise<{ buy: MarketOrder[]; sell: MarketOrder[] }> {
  try {
    const qs = new URLSearchParams({ itemCode, limit: String(limit) }).toString();
    const res = await fetchWithTimeout(`${COMPANION_BASE}/api/warera/orders?${qs}`);
    if (!res.ok) return { buy: [], sell: [] };
    const json: any = await res.json();
    const d = json?.result?.data;
    return {
      buy: Array.isArray(d?.buyOrders) ? (d.buyOrders as MarketOrder[]) : [],
      sell: Array.isArray(d?.sellOrders) ? (d.sellOrders as MarketOrder[]) : [],
    };
  } catch (e) {
    console.log(`[DISCORD] fetchOrders error: ${e}`);
    return { buy: [], sell: [] };
  }
}

function buildSideStats(orders: MarketOrder[], desc: boolean): SideStats {
  const byPrice = new Map<number, { qty: number; n: number }>();
  const personal = new Set<string>();
  const mus = new Set<string>();
  const countries = new Set<string>();
  let totalQty = 0;
  let totalValue = 0;
  let personalQty = 0;
  let muQty = 0;
  let countryQty = 0;

  for (const o of orders) {
    const price = Number(o?.price);
    const qty = Number(o?.quantity) || 0;
    if (!Number.isFinite(price) || price <= 0 || qty <= 0) continue;
    const e = byPrice.get(price) || { qty: 0, n: 0 };
    e.qty += qty;
    e.n += 1;
    byPrice.set(price, e);

    totalQty += qty;
    totalValue += price * qty;

    const mu = String(o?.mu || '').trim();
    const country = String(o?.country || '').trim();
    if (mu) {
      mus.add(mu);
      muQty += qty;
    } else if (country) {
      countries.add(country);
      countryQty += qty;
    } else {
      personal.add(String(o?.user || o?._id || ''));
      personalQty += qty;
    }
  }

  const levels = [...byPrice.entries()]
    .map(([price, e]) => ({ price, qty: e.qty, orders: e.n, depth: 0 }))
    .sort((a, b) => (desc ? b.price - a.price : a.price - b.price));
  let cum = 0;
  for (const l of levels) l.depth = (cum += l.qty);

  return {
    levels,
    totalQty,
    totalValue,
    best: levels.length > 0 ? levels[0].price : null,
    personalUsers: personal.size,
    personalQty,
    muCount: mus.size,
    muQty,
    countryCount: countries.size,
    countryQty,
  };
}

function fmtQtyK(v: number): string {
  if (v >= 1_000_000) return `${parseFloat((v / 1_000_000).toFixed(2)).toLocaleString('id-ID')}M`;
  if (v >= 1_000) return `${parseFloat((v / 1_000).toFixed(1)).toLocaleString('id-ID')}K`;
  return Math.round(v).toLocaleString('id-ID');
}

function sideAttribution(side: SideStats): string {
  const rows: [string, string, string][] = [
    ['▸ Personal', `${side.personalUsers} orang`, fmtQtyK(side.personalQty)],
    ['▸ MU', `${side.muCount} MU`, fmtQtyK(side.muQty)],
    ['▸ Country', `${side.countryCount} negara`, fmtQtyK(side.countryQty)],
  ];
  return [
    '```',
    ...rows.map(([label, count, qty]) => `${pad(label, 13)}${pad(count, 12)}${padStart(qty, 9)}`),
    '```',
  ].join('\n');
}

function formatDepthTable(side: SideStats, isBid: boolean): string {
  const levels = side.levels.slice(0, 10);
  if (levels.length === 0) return 'Tidak ada order.';

  const fmtP = (p: number) =>
    p >= 100 ? p.toFixed(0) : p >= 1 ? p.toFixed(2) : p >= 0.01 ? p.toFixed(3) : p.toFixed(4);

  if (isBid) {
    const header = `${padStart('DEPTH', 8)} ${padStart('SIZE', 8)} ${padStart('PRICE', 7)} ${padStart('ORD', 4)} ${padStart('TOTAL', 9)}`;
    const lines = levels.map((l) => {
      const cells = [fmtQtyK(l.depth), fmtQtyK(l.qty), fmtP(l.price), String(l.orders), fmtQtyK(l.price * l.qty)];
      const widths = [8, 8, 7, 4, 9];
      return cells.map((c, i) => padStart(c, widths[i])).join(' ');
    });
    return ['```', header, ...lines, '```'].join('\n');
  }

  const header = `${padStart('TOTAL', 9)} ${padStart('ORD', 4)} ${padStart('PRICE', 7)} ${padStart('SIZE', 8)} ${padStart('DEPTH', 8)}`;
  const lines = levels.map((l) => {
    const cells = [fmtQtyK(l.price * l.qty), String(l.orders), fmtP(l.price), fmtQtyK(l.qty), fmtQtyK(l.depth)];
    const widths = [9, 4, 7, 8, 8];
    return cells.map((c, i) => padStart(c, widths[i])).join(' ');
  });
  return ['```', header, ...lines, '```'].join('\n');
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

    const [items, candles, orders] = await Promise.all([
      fetchMarketItems(),
      fetchCandles(match.code, 'week'),
      fetchOrders(match.code, 100),
    ]);
    const bidSide = buildSideStats(orders.buy, true);
    const askSide = buildSideStats(orders.sell, false);
    const hasDepth = bidSide.levels.length > 0 || askSide.levels.length > 0;
    console.log(
      `[DISCORD] /item ${match.code} items=${items.length} candles=${candles.length} bid=${orders.buy.length} ask=${orders.sell.length}`,
    );
    const item = items.find((it) => String(it.itemCode) === match.code);
    const rows = buildMarketRows(item ? [item] : []);
    const row = rows[0] ?? null;

    const [priceUrl, depthUrl] = await Promise.all([
      candles.length > 0 ? priceChartUrl(match.code, candles) : Promise.resolve(null),
      hasDepth ? depthChartUrl(match.name, bidSide, askSide) : Promise.resolve(null),
    ]);
    console.log(`[DISCORD] /item charts price=${priceUrl?.length ?? 0} depth=${depthUrl?.length ?? 0}`);

    const embeds: any[] = [];

    if (candles.length > 0 && priceUrl) {
      embeds.push({
        color: 0x38bdf8,
        title: `${match.name} · Price Chart (7d)`,
        url: `${COMPANION_BASE}/bursa/item/${match.code}`,
        image: { url: priceUrl },
        footer: { text: `${candles.length} candle · tf week · ` },
      });
    }

    if (depthUrl) {
      embeds.push({
        color: 0x0f3c91,
        title: `${match.name} · Market Depth`,
        image: { url: depthUrl },
        footer: { text: 'Bar = size per harga · garis = depth kumulatif' },
      });
    }

    if (hasDepth) {
      const spreadAbs =
        bidSide.best !== null && askSide.best !== null ? askSide.best - bidSide.best : null;
      const mid =
        bidSide.best !== null && askSide.best !== null ? (askSide.best + bidSide.best) / 2 : null;
      const spreadPct = spreadAbs !== null && mid ? (spreadAbs / mid) * 100 : null;

      embeds.push({
        color: 0x22c55e,
        title: `${match.name} · Bid (Beli)`,
        description: formatDepthTable(bidSide, true),
        fields: [{ name: 'Bid · user total', value: sideAttribution(bidSide), inline: false }],
        footer: { text: `Spread ${spreadAbs === null ? '—' : `${spreadAbs < 1 ? spreadAbs.toFixed(4) : fmtPrice(spreadAbs)} G (${(spreadPct ?? 0).toFixed(2)}%)`}` },
      });

      embeds.push({
        color: 0xef4444,
        title: `${match.name} · Ask (Jual)`,
        description: formatDepthTable(askSide, false),
        fields: [{ name: 'Ask · user total', value: sideAttribution(askSide), inline: false }],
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

    const itemId = await editFollowup(appId, token, { embeds });
    await autoDeleteAfter(appId, token, itemId, 15_000);
  } catch (e: any) {
    console.log(`[DISCORD] handleItem error: ${e?.message || e}`);
    await editFollowup(appId, token, { content: 'Gagal ambil detail item.' });
  }
}

// ─── Order (posisi antrian user) ─────────────────────────────────────────────

function rankSide(orders: MarketOrder[], desc: boolean): Map<string, { pos: number; order: MarketOrder }> {
  const ranked = [...orders].sort(
    (a, b) =>
      (desc ? Number(b?.price) - Number(a?.price) : Number(a?.price) - Number(b?.price)) ||
      new Date(a?.offerAt || 0).getTime() - new Date(b?.offerAt || 0).getTime(),
  );
  const out = new Map<string, { pos: number; order: MarketOrder }>();
  ranked.forEach((o, i) => {
    const id = String(o?._id || '');
    if (id) out.set(id, { pos: i + 1, order: o });
  });
  return out;
}

function orderLine(entry: { pos: number; order: MarketOrder }): string {
  const o = entry.order;
  const qty = fmtQtyK(Number(o?.quantity) || 0);
  const price = fmtPrice(Number(o?.price) || 0);
  const mu = String(o?.mu || '').trim();
  const country = String(o?.country || '').trim();
  const tag = mu ? '🛡 MU' : country ? '🏛 Country' : '';
  return `#${entry.pos} @${price} · ${qty}${tag ? ` · ${tag}` : ''}`;
}

const TX_MODES: { key: LedgerEntityMode; label: string }[] = [
  { key: 'personal', label: 'Personal' },
  { key: 'mu', label: 'MU' },
  { key: 'country', label: 'Country' },
  { key: 'party', label: 'Party' },
];

function txComponents(userId: string, active: LedgerEntityMode | null) {
  return [{
    type: 1,
    components: TX_MODES.map((m) => ({
      type: 2,
      style: active === m.key ? 3 : 2,
      label: m.label,
      custom_id: `tx_${m.key}_${userId}`,
    })),
  }];
}

const fmtGold = (n: number): string => {
  if (!Number.isFinite(n)) return '0';
  if (Math.abs(n) >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  return parseFloat(n.toFixed(2)).toString();
};

async function fetchWareraTxs(userId: string): Promise<any[]> {
  const all: any[] = [];
  let cursor: string | null = null;
  const seen = new Set<string>();
  for (let page = 0; page < 6; page++) {
    const params: Record<string, string> = { userId, limit: '100' };
    if (cursor) params.cursor = cursor;
    const qs = new URLSearchParams(params).toString();
    const res = await fetchWithTimeout(
      `${COMPANION_BASE}/api/players/transaction.getPaginatedTransactions?${qs}`,
      15000,
    );
    if (!res.ok) break;
    const json: any = await res.json();
    const d = json?.result?.data;
    const items: any[] = Array.isArray(d) ? d : Array.isArray(d?.items) ? d.items : [];
    if (items.length === 0) break;

    let added = 0;
    for (const it of items) {
      const id = String(it?._id || it?.id || '');
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      all.push(it);
      added++;
    }

    const next = d?.nextCursor || d?.cursor || null;
    if (!next || added === 0) break;
    cursor = String(next);

    // Cukup histori untuk cost basis FIFO — hentikan bila sudah > 30 hari.
    const oldest = items[items.length - 1]?.createdAt;
    if (oldest && Date.now() - new Date(oldest).getTime() > 30 * 86400000) break;
  }
  return all;
}

async function fetchAccountTxs(userId: string): Promise<any[]> {
  try {
    const qs = new URLSearchParams({ userId, from: '2026-10-01', limit: '20000' }).toString();
    const res = await fetchWithTimeout(`${COMPANION_BASE}/api/tracker/account-txs?${qs}`, 15000);
    if (res.ok) {
      const json: any = await res.json();
      const txs = Array.isArray(json?.data?.txs) ? json.data.txs : [];
      if (txs.length > 0) return txs;
    }
  } catch (e) {
    console.log(`[DISCORD] fetchAccountTxs (supabase) error: ${(e as any)?.message || e}`);
  }
  // Fallback: Supabase kosong → ambil langsung dari WarEra (paginated).
  try {
    const txs = await fetchWareraTxs(userId);
    console.log(`[DISCORD] fetchAccountTxs fallback warera=${txs.length}`);
    return txs;
  } catch (e) {
    console.log(`[DISCORD] fetchAccountTxs (warera) error: ${(e as any)?.message || e}`);
    return [];
  }
}

async function handleTx(interaction: any, env: Env): Promise<void> {
  const appId = env.DISCORD_APPLICATION_ID;
  const token = interaction.token;

  try {
    const rawUser = (getOption(interaction, 'user') || '').trim();
    if (!rawUser) {
      await editFollowup(appId, token, { content: 'Isi username, ID, atau link WarEra.' });
      return;
    }
    const userId = await resolveUserId(rawUser);
    if (!userId) {
      await editFollowup(appId, token, { content: `User \`${rawUser}\` tidak ditemukan.` });
      return;
    }

    await editFollowup(appId, token, {
      content: `Pilih entity untuk riwayat transaksi **FIFO 1 hari**: \`${userId}\``,
      components: txComponents(userId, null),
    });
  } catch (e: any) {
    console.log(`[DISCORD] handleTx error: ${e?.message || e}`);
    await editFollowup(appId, token, { content: 'Gagal buka pilihan entity.' });
  }
}

// Handler component click (button entity)
async function handleComponent(interaction: any, env: Env): Promise<void> {
  const appId = env.DISCORD_APPLICATION_ID;
  const token = interaction.token;
  const customId = String(interaction.data?.custom_id || '');
  const parts = customId.split('_');
  if (parts[0] !== 'tx' || parts.length < 3) return;

  const mode = parts[1] as LedgerEntityMode;
  const userId = parts[2];
  const modeLabel = TX_MODES.find((m) => m.key === mode)?.label || mode;

  try {
    const txs = await fetchAccountTxs(userId);
    // "1 hari saja": hanya transaksi 24 jam terakhir yang dihitung.
    // FIFO tetap memakai seluruh histori untuk cost basis; cutoff hanya
    // menyaring baris & total periode (7d/30d tidak ikut terambil).
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    const ledger = calculateLedger(txs, userId, mode, cutoff);

    const topProfit = ledger.items
      .filter((i) => i.profit > 0)
      .sort((a, b) => b.profit - a.profit)[0] || null;
    const topLosing = ledger.items
      .filter((i) => i.profit < 0)
      .sort((a, b) => a.profit - b.profit)[0] || null;

    const itemLine = (i: LedgerItemTotal): string =>
      `${itemName(i.itemCode)} · ${i.sellQty.toLocaleString('id-ID')} qty · ${i.profit >= 0 ? '+' : '−'}${fmtGold(Math.abs(i.profit))} G`;

    const dateRange = ledger.firstAt && ledger.lastAt
      ? `${new Date(ledger.firstAt).toLocaleDateString('id-ID', { day: '2-digit', month: 'short' })} → ${new Date(ledger.lastAt).toLocaleDateString('id-ID', { day: '2-digit', month: 'short' })}`
      : '—';

    const fields: any[] = [
      { name: 'Realized Profit', value: `${ledger.totalRealizedProfit >= 0 ? '+' : '−'}${fmtGold(Math.abs(ledger.totalRealizedProfit))} G`, inline: true },
      { name: 'Inventory Value', value: `${fmtGold(ledger.totalInvested)} G`, inline: true },
      { name: 'Arus Gold (Beli − Jual)', value: `${fmtGold(ledger.netGold)} G\nB ${fmtGold(ledger.buyGold)} · J ${fmtGold(ledger.sellGold)}`, inline: true },
      { name: 'Top Profit', value: topProfit ? itemLine(topProfit) : '—', inline: false },
      { name: 'Top Losing', value: topLosing ? itemLine(topLosing) : '—', inline: false },
    ];

    const embed = {
      color: mode === 'country' ? 0x38bdf8 : mode === 'mu' ? 0xa78bfa : mode === 'party' ? 0xf59e0b : 0x22c55e,
      title: `Transaksi FIFO 1 Hari · ${modeLabel}`,
      url: `${COMPANION_BASE}/saya/transaksi`,
      description: ledger.rows.length === 0
        ? 'Tidak ada transaksi dalam 24 jam terakhir.'
        : `**${ledger.rows.length} transaksi** · ${dateRange}`,
      fields,
      footer: { text: `User ${userId} · FIFO lot · 7d/30d tidak dihitung` },
    };

    await editFollowup(appId, token, {
      content: '',
      embeds: [embed],
      components: txComponents(userId, mode),
    });
  } catch (e: any) {
    console.log(`[DISCORD] handleComponent error: ${e?.message || e}`);
    await editFollowup(appId, token, {
      content: 'Gagal hitung FIFO transaksi.',
      components: txComponents(userId, mode),
    });
  }
}

async function handleOrder(interaction: any, env: Env): Promise<void> {
  const appId = env.DISCORD_APPLICATION_ID;
  const token = interaction.token;

  try {
    const rawItem = (getOption(interaction, 'item') || '').trim();
    const rawUser = (getOption(interaction, 'user') || '').trim();
    if (!rawItem) {
      await editFollowup(appId, token, { content: 'Pilih item dulu.' });
      return;
    }
    if (!rawUser) {
      await editFollowup(appId, token, { content: 'Isi username/ID yang ordermu mau dicari.' });
      return;
    }

    const q = rawItem.toLowerCase().replace(/\s+/g, '');
    const match = ITEM_CHOICES.find(
      (it) => it.code.toLowerCase() === q || it.name.toLowerCase().replace(/\s+/g, '') === q,
    );
    if (!match) {
      await editFollowup(appId, token, { content: `Item \`${rawItem}\` tidak ada.` });
      return;
    }

    const userId = await resolveUserId(rawUser);
    if (!userId) {
      await editFollowup(appId, token, { content: `User \`${rawUser}\` tidak ditemukan.` });
      return;
    }

    const [orders, profile] = await Promise.all([
      fetchOrders(match.code, 100),
      callProcedure<WareraProfile>('user.getUserById', { userId }),
    ]);

    const buys = orders.buy.filter((o) => String(o?.user || '') === userId);
    const sells = orders.sell.filter((o) => String(o?.user || '') === userId);
    const bidRank = rankSide(orders.buy, true);
    const askRank = rankSide(orders.sell, false);

    const bidLines = buys
      .map((o) => bidRank.get(String(o?._id || '')))
      .filter((e): e is { pos: number; order: MarketOrder } => !!e)
      .map(orderLine);
    const askLines = sells
      .map((o) => askRank.get(String(o?._id || '')))
      .filter((e): e is { pos: number; order: MarketOrder } => !!e)
      .map(orderLine);

    const bidTotal = buys.reduce((s, o) => s + (Number(o?.quantity) || 0), 0);
    const askTotal = sells.reduce((s, o) => s + (Number(o?.quantity) || 0), 0);

    const affiliation: string[] = [];
    if (profile?.mu) affiliation.push('⚔ MU');
    if (profile?.party) affiliation.push('🏛 Partai');
    if (profile?.country) affiliation.push(`🏳 ${profile.country.slice(0, 6)}…`);

    const embed = {
      color: 0x38bdf8,
      title: `${match.name} · Order ${profile?.username || rawUser}`,
      url: `${COMPANION_BASE}/bursa/item/${match.code}`,
      description: [
        bidLines.length > 0 ? `**Beli** ${fmtQtyK(bidTotal)}\n${bidLines.join('\n')}` : '**Beli** — tidak ada',
        askLines.length > 0 ? `**Jual** ${fmtQtyK(askTotal)}\n${askLines.join('\n')}` : '**Jual** — tidak ada',
      ].join('\n\n'),
      fields: affiliation.length > 0
        ? [{ name: 'Afiliasi', value: affiliation.join(' · '), inline: false }]
        : [],
      footer: {
        text: `#posisi = antrian di book · ${orders.buy.length} bid / ${orders.sell.length} ask (maks 100)`,
      },
    };

    const orderMsgId = await editFollowup(appId, token, { embeds: [embed] });
    await autoDeleteAfter(appId, token, orderMsgId, 15_000);
  } catch (e: any) {
    console.log(`[DISCORD] handleOrder error: ${e?.message || e}`);
    await editFollowup(appId, token, { content: 'Gagal ambil data order.' });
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

    const profilId = await editFollowup(appId, token, {
      embeds: [buildEmbed(profile, country, mu, party, delta, baseline?.snapshot_date ?? null)],
    });
    await autoDeleteAfter(appId, token, profilId, 15_000);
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
    if (focused?.name && focused.name !== 'item') {
      return Response.json({
        type: InteractionResponseType.APPLICATION_COMMAND_AUTOCOMPLETE_RESULT,
        data: { choices: [] },
      });
    }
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

  if (interaction.type === InteractionType.MESSAGE_COMPONENT) {
    context.waitUntil(handleComponent(interaction, env));
    return Response.json({ type: InteractionResponseType.DEFERRED_UPDATE_MESSAGE });
  }

  if (interaction.type === InteractionType.APPLICATION_COMMAND) {
    if (interaction.data?.name === 'profil') {
      context.waitUntil(handleProfil(interaction, env));
      return Response.json({ type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE });
    }
    if (interaction.data?.name === 'tx') {
      context.waitUntil(handleTx(interaction, env));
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
      context.waitUntil(handleOrder(interaction, env));
      return Response.json({ type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE });
    }
  }

  return new Response('Not implemented', { status: 501 });
};
