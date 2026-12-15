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
} from "discord-interactions";
import {
  computeDelta,
  fmtSignedInt,
  fmtSignedMoney,
  getLatestBaseline,
  trendDot,
  upsertToday,
  utcToday,
  type SnapshotDelta,
} from "./_shared/profileSnapshot";
import {
  calculateLedger,
  type InventoryItem,
  type LedgerEntityMode,
  type LedgerItemTotal,
} from "./_shared/ledger";
import {
  buildOptimization,
  OPTIMIZE_DAYS,
  type OptimizeReport,
} from "./_shared/companyOptimizer";
import {
  getPausedActivePairs,
  type PlanEmployee,
  type PlanStep,
} from "../../src/services/optimizer/laborOptimizer";
import {
  buildEngineRanking,
  buildProfitRanking,
  clip,
  profitFooter,
  profitItemName,
  type ProfitReport,
} from "./_shared/profitRanking";
import {
  buildCombatCandidateList,
  buildRunDamageReport,
  CombatBlockedError,
  type CombatBuildView,
  type CombatMoney,
  type CombatPageData,
  type CombatSkillChange,
  type RunDamageReport,
} from "./_shared/combatOptimizer";
import { getOwnerToken } from "./_shared/api2";
import {
  fetchPurchases,
  type Purchase,
  type PurchaseEntityType,
  type PurchaseSearchResult,
  type PurchaseSearchTarget,
} from "./_shared/purchaseSearch";
import { REMOVED_ITEM_CODES } from "./_shared/candles";

import {
  getMilitaryRankByLevel,
  getNextMilitaryRank,
  SLOT_LABEL,
  STAT_LABELS,
  type GearSlot,
  type GearStatKey,
  type GearPiece,
} from "../../src/data/combatConfig";
import { renderProfileCard } from "./_shared/profileCard";
import {
  renderDiscordCard,
  type DiscordCardData,
} from "./_shared/discordCards/render";
import { renderTurnoverCard } from "./_shared/discordCards/turnoverCard";
import { renderTxCard } from "./_shared/discordCards/txCard";
import { renderProfitCard } from "./_shared/discordCards/profitCard";
import { renderOrderCard } from "./_shared/discordCards/orderCard";
import { renderSearchCard } from "./_shared/discordCards/searchCard";
import { renderOptimizeCard } from "./_shared/discordCards/optimizeCard";
import { renderRunCard } from "./_shared/discordCards/runCard";
import { getMarketActivityData } from "./_shared/marketActivity";
import { fmtPriceUnit, fmtCompact } from "./_shared/discordFormat";
import { itemName, ITEM_CHOICES } from "./_shared/discordItems";
import {
  renderMarketItemCard,
  renderMarketOverviewCard,
  renderMarketDepthCard,
} from "./_shared/discordCards/marketCard";
import { COLOR } from "./_shared/profileCardLayout";
import {
  buildErrorReport,
  buildLogReport,
  buildProgressReport,
  buildStatusReport,
} from "./_shared/adminMonitor";

const DEFAULT_COMPANION_BASE = "http://127.0.0.1:3000";
let COMPANION_BASE = DEFAULT_COMPANION_BASE;
const ID_REGEX = /(?:user\/)?([a-f0-9]{24})/i;
const SHOW_IDS = false; // true = tampilkan ID mentah di footer field debug

interface Env {
  DISCORD_PUBLIC_KEY: string;
  DISCORD_APPLICATION_ID: string;
  COMPANION_BASE?: string;
  /** Opsional: daftar user ID admin (dipisah koma). Kosong = pakai izin Administrator. */
  DISCORD_ADMIN_IDS?: string;
  [key: string]: any;
}

// Command monitoring admin. Sengaja TIDAK dimasukkan ke daftar /help.
const ADMIN_COMMANDS = new Set(["log", "error", "status", "progress"]);
const ADMIN_PERMISSION = 8n; // Discord permission bit: Administrator

function isAdminInteraction(interaction: any, env: Env): boolean {
  const allow = String(env.DISCORD_ADMIN_IDS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const userId = String(
    interaction?.member?.user?.id || interaction?.user?.id || "",
  );
  if (allow.length > 0) return allow.includes(userId);

  const perms = interaction?.member?.permissions;
  if (perms == null) return false;
  try {
    return (BigInt(perms) & ADMIN_PERMISSION) === ADMIN_PERMISSION;
  } catch {
    return false;
  }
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
    userWealth?: { value?: number; rank?: number; tier?: string };
    userDamages?: { value?: number; rank?: number; tier?: string };
    weeklyUserDamages?: { value?: number; rank?: number; tier?: string };
  };
  infos?: { isPremium?: boolean };
}

interface CountryInfo {
  _id: string;
  name?: string;
  code?: string;
}
interface MuInfo {
  _id: string;
  name?: string;
}
interface PartyInfo {
  _id: string;
  name?: string;
  leader?: string;
}
interface DamageTodayLite {
  totalDamage?: number;
  battles?: unknown[];
  against?: Array<{
    name?: string;
    code?: string;
    damage?: number;
    battles?: number;
  }>;
}

const nl = (n: number | undefined): string => fmtCompact(n);

const money = (n: number | undefined): string => {
  const v = fmtCompact(n);
  return v === "—" ? "—" : `${v} G`;
};

async function callProcedure<T>(
  procedure: string,
  params: Record<string, string>,
): Promise<T | null> {
  const qs = new URLSearchParams(params).toString();
  const res = await fetchWithTimeout(
    `${COMPANION_BASE}/api/players/${procedure}?${qs}`,
    8000,
    {
      headers: { Accept: "application/json" },
    },
  );
  if (!res.ok) return null;
  const json: any = await res.json();
  return (json?.result?.data as T) ?? null;
}

/**
 * Panah rank konsisten dengan Rankings di /saya/profil:
 * rank(H-1) dari rankingSnapshot.getHistory − rank(live).
 */
async function rankTrend(
  entityId: string,
  rankingType: string,
  liveRank: number,
): Promise<number | null> {
  try {
    const rows = await callProcedure<any[]>("rankingSnapshot.getHistory", {
      entityId,
      rankingType,
      range: "30d",
    });
    if (!Array.isArray(rows) || rows.length === 0 || !Number(liveRank))
      return null;
    const prevRank = Number(rows[rows.length - 1]?.rank) || 0;
    return prevRank > 0 ? prevRank - Number(liveRank) : null;
  } catch {
    return null;
  }
}

async function resolveUserId(input: string): Promise<string | null> {
  const idMatch = input.match(ID_REGEX);
  if (idMatch) return idMatch[1].toLowerCase();

  const search = await callProcedure<{ userIds?: string[] }>(
    "search.searchAnything",
    {
      searchText: input.trim(),
    },
  );
  const first = search?.userIds?.[0];
  return typeof first === "string" && first.length > 0
    ? first.toLowerCase()
    : null;
}

function flagEmoji(code?: string): string {
  if (!code || code.length !== 2) return "";
  const upper = code.toUpperCase();
  return String.fromCodePoint(
    ...[...upper].map((c) => 0x1f1e6 + (c.charCodeAt(0) - 65)),
  );
}

/**
 * Render kartu profil Discord 1000x563 via Satori + resvg-wasm.
 * Layout khusus profile-v2 ada di functions/api/_shared/profileCard.ts.
 */
async function profileCardBytes(
  p: any,
  rankInfo: any,
  country: any,
  mu: any,
  party: any,
  current: any,
  delta: SnapshotDelta | null,
  baselineDate: string | null,
  damageToday: DamageTodayLite | null,
  rankArrows: {
    damages: number | null;
    wealth: number | null;
    weeklyDamages: number | null;
  },
): Promise<{ bytes: Uint8Array | null; error?: string }> {
  const countryName = country?.name
    ? `${country.code ? `${String(country.code).toUpperCase()} ` : ""}${country.name}`
    : "—";
  const nextRankInfo = getNextMilitaryRank(Number(p.militaryRank) || 0);
  const currentRankDamage = Number(rankInfo?.lifetimeDamage) || 0;
  const progress = nextRankInfo
    ? Math.min(
        100,
        Math.max(
          0,
          ((Number(current.damages) - currentRankDamage) /
            Math.max(1, nextRankInfo.lifetimeDamage - currentRankDamage)) *
            100,
        ),
      )
    : 100;
  const topDamage = [...(damageToday?.against ?? [])]
    .sort((a, b) => Number(b?.damage) - Number(a?.damage))
    .slice(0, 2)
    .map((row) => ({
      name: String(row?.name || row?.code || "—"),
      damage: Number(row?.damage) || 0,
    }));

  try {
    const bytes = await renderProfileCard(
      {
        username: String(p.username || p._id || "Unknown"),
        avatarUrl: typeof p.avatarUrl === "string" ? p.avatarUrl : undefined,
        rankName: String(rankInfo?.name || "Initiate").toUpperCase(),
        level: Number(p.leveling?.level) || 0,
        prestigeLevel: Number(p.leveling?.prestigeLevel) || 0,
        isActive: Boolean(p.isActive),
        damages: Number(current.damages) || 0,
        wealth: Number(current.wealth) || 0,
        rankDamages: Number(current.rankDamages) || 0,
        rankWealth: Number(current.rankWealth) || 0,
        weeklyDamages: Number(current.weeklyDamages) || 0,
        rankWeeklyDamages: Number(current.rankWeeklyDamages) || 0,
        countryName,
        muName: mu?.name || "—",
        partyName: party?.name || "—",
        progress,
        valueDeltas: {
          damages: delta?.damages ?? null,
          wealth: delta?.wealth ?? null,
          weeklyDamages: delta?.weeklyDamages ?? null,
        },
        rankArrows,
        tiers: {
          damages: String(p.rankings?.userDamages?.tier || ""),
          wealth: String(p.rankings?.userWealth?.tier || ""),
          weeklyDamages: String(p.rankings?.weeklyUserDamages?.tier || ""),
        },
        damageToday: {
          total: Number(damageToday?.totalDamage) || 0,
          top: topDamage,
        },
        wealthBreakdown: {
          companies: Number(p.stats?.wealth?.companies) || undefined,
          items: Number(p.stats?.wealth?.items) || undefined,
          money: Number(p.stats?.wealth?.money) || undefined,
          equipments: Number(p.stats?.wealth?.equipments) || undefined,
          weapons: Number(p.stats?.wealth?.weapons) || undefined,
        },
        baselineDate,
      },
      COMPANION_BASE,
    );
    return { bytes };
  } catch (e) {
    const err = e as any;
    const message = err?.message || String(e);
    console.error("[DISCORD] profile card render error:", err?.stack || e);
    return { bytes: null, error: message };
  }
}

async function editFollowupWithAttachment(
  appId: string,
  token: string,
  payload: unknown,
  bytes: Uint8Array,
): Promise<string> {
  const url = `https://discord.com/api/v10/webhooks/${appId}/${token}/messages/@original`;
  const form = new FormData();
  form.append("payload_json", JSON.stringify(payload));
  form.append(
    "files[0]",
    new Blob([new Uint8Array(bytes)], { type: "image/png" }),
    "profile-card.png",
  );

  const res = await fetch(url, { method: "PATCH", body: form });
  if (!res.ok) {
    const body = await res.text();
    console.log(
      `[DISCORD] editFollowup(attachment) HTTP ${res.status}: ${body}`,
    );
    return `PATCH HTTP ${res.status}: ${body.slice(0, 200)}`;
  }
  return "OK";
}

async function editFollowupWithAttachments(
  appId: string,
  token: string,
  payload: unknown,
  files: { bytes: Uint8Array; name: string }[],
): Promise<string> {
  const url = `https://discord.com/api/v10/webhooks/${appId}/${token}/messages/@original`;
  const form = new FormData();
  form.append("payload_json", JSON.stringify(payload));
  files.forEach((file, i) => {
    form.append(
      `files[${i}]`,
      new Blob([new Uint8Array(file.bytes)], { type: "image/png" }),
      file.name,
    );
  });

  const res = await fetch(url, { method: "PATCH", body: form });
  if (!res.ok) {
    const body = await res.text();
    console.log(
      `[DISCORD] editFollowup(attachments) HTTP ${res.status}: ${body}`,
    );
    return `PATCH HTTP ${res.status}: ${body.slice(0, 200)}`;
  }
  return "OK";
}

/** Render kartu umum lalu tempel sebagai attachment ke pesan followup yang sudah ada. */
async function attachCard(
  appId: string,
  token: string,
  payload: any,
  card: DiscordCardData | Uint8Array,
): Promise<void> {
  try {
    const bytes =
      card instanceof Uint8Array
        ? card
        : await renderDiscordCard(card, COMPANION_BASE);
    const embeds = Array.isArray(payload?.embeds) ? payload.embeds : [];
    const targetEmbed = embeds[embeds.length - 1] ?? null;
    if (targetEmbed)
      targetEmbed.image = { url: "attachment://profile-card.png" };
    const result = await editFollowupWithAttachment(
      appId,
      token,
      payload,
      bytes,
    );
    if (result !== "OK") console.log(`[DISCORD] attachCard: ${result}`);
  } catch (e) {
    console.log(`[DISCORD] attachCard error: ${(e as any)?.message || e}`);
  }
}

function buildEmbed(
  p: WareraProfile,
  country: CountryInfo | null,
  mu: MuInfo | null,
  party: PartyInfo | null,
  delta: SnapshotDelta | null,
  baselineDate: string | null,
  damageToday: DamageTodayLite | null,
  cardUrl: string | null = null,
) {
  const wealth = p.rankings?.userWealth;
  const damage = p.rankings?.userDamages;
  const weekly = p.rankings?.weeklyUserDamages;

  // Angka "hidup" dari stats (update tiap aksi, bukan nunggu tick ranking harian).
  const liveDamage = Number(p.stats?.damagesCount ?? damage?.value ?? 0);
  const liveWealth = Number(p.stats?.wealth?.total ?? wealth?.value ?? 0);

  const countryName = country?.name
    ? `${flagEmoji(country.code)} ${country.name}`.trim()
    : p.country
      ? `\`${p.country}\``
      : "—";
  const muName = mu?.name || (p.mu ? `\`${p.mu.slice(0, 8)}…\`` : "—");
  const partyName =
    party?.name || (p.party ? `\`${p.party.slice(0, 8)}…\`` : "—");

  const deltaLine = (
    diff: number | null,
    format: (n: number) => string,
  ): string => {
    if (diff === null) return "_baseline disimpan, delta besok_";
    return `${trendDot(diff)} ${format(diff)} ${delta?.label ?? ""}`.trim();
  };

  const rankDamage = damage?.rank
    ? `#${nl(damage.rank)}${delta?.rankDamages != null ? ` ${trendDot(delta.rankDamages)} ${fmtSignedInt(delta.rankDamages)}` : ""}`
    : "—";
  const rankWealth = wealth?.rank
    ? `#${nl(wealth.rank)}${delta?.rankWealth != null ? ` ${trendDot(delta.rankWealth)} ${fmtSignedInt(delta.rankWealth)}` : ""}`
    : "—";
  const weeklyHead = weekly?.value
    ? `${nl(weekly.value)}${weekly.rank ? ` · #${nl(weekly.rank)}` : ""}`
    : "—";

  const dmgDelta = delta ? `\n${deltaLine(delta.damages, fmtSignedInt)}` : "";
  const wealthDelta = delta
    ? `\n${deltaLine(delta.wealth, fmtSignedMoney)}`
    : "";
  const weeklyDelta = delta
    ? `\n${deltaLine(delta.weeklyDamages, fmtSignedInt)}`
    : "";

  const damageTodayRows: string[] = [];
  if (
    damageToday &&
    (Number(damageToday.totalDamage) > 0 ||
      (damageToday.against?.length ?? 0) > 0)
  ) {
    const battleCount = Array.isArray(damageToday.battles)
      ? damageToday.battles.length
      : 0;
    damageTodayRows.push(
      `Total: ${nl(Number(damageToday.totalDamage) || 0)}${battleCount > 0 ? ` · ${battleCount} battle` : ""}`,
    );
    const top = [...(damageToday.against ?? [])]
      .sort((a, b) => Number(b?.damage) - Number(a?.damage))
      .slice(0, 5);
    for (const row of top) {
      const flag = flagEmoji(String(row?.code || "").toUpperCase());
      const name = String(row?.name || row?.code || "Unknown");
      damageTodayRows.push(
        `${flag ? `${flag} ` : ""}${name}: ${nl(Number(row?.damage) || 0)}`,
      );
    }
    const hidden = (damageToday.against?.length ?? 0) - top.length;
    if (hidden > 0) damageTodayRows.push(`_…${hidden} negara lain_`);
  }

  const fields: any[] = [
    {
      name: "🪖 Profile",
      value: [
        `Level: ${nl(p.leveling?.level)}${Number(p.leveling?.prestigeLevel) > 0 ? ` (P${p.leveling?.prestigeLevel})` : ""}`,
        `Status: ${p.isActive ? "Aktif" : "Tidak aktif"}`,
      ].join("\n"),
      inline: false,
    },
    {
      name: "⚔ Combat",
      value: [
        `Damage: ${nl(liveDamage)}${dmgDelta}`,
        `Rank damage: ${rankDamage}`,
        `Damage mingguan: ${weeklyHead}${weeklyDelta}`,
      ].join("\n"),
      inline: false,
    },
    {
      name: "💰 Ekonomi",
      value: [
        `Wealth: ${money(liveWealth)}${wealthDelta}`,
        `Rank wealth: ${rankWealth}`,
      ].join("\n"),
      inline: false,
    },
    {
      name: "🏳 Afiliasi",
      value: [
        `Negara: ${countryName}`,
        `MU: ⚔ ${muName}`,
        `Partai: 🏛 ${partyName}`,
      ].join("\n"),
      inline: false,
    },
  ];

  if (damageTodayRows.length > 0) {
    fields.splice(2, 0, {
      name: "🎯 Damage hari ini",
      value: damageTodayRows.join("\n"),
      inline: false,
    });
  }

  const embed: any = {
    color: p.isActive ? 0x22c55e : 0x64748b,
    title: p.username || p._id,
    url: `https://app.warera.io/user/${p._id}`,
    thumbnail: p.avatarUrl ? { url: p.avatarUrl } : undefined,
    image: cardUrl ? { url: cardUrl } : undefined,
    footer: {
      text: `ID: ${p._id}${baselineDate ? ` · baseline ${baselineDate}` : ""}`,
    },
    fields,
  };

  if (SHOW_IDS) {
    embed.fields.push({
      name: "Debug",
      value: `country:${p.country || "-"} mu:${p.mu || "-"} party:${p.party || "-"}`,
      inline: false,
    });
  }

  return embed;
}

function getOption(interaction: any, name: string): string | null {
  const options: any[] = interaction?.data?.options ?? [];
  const found = options.find((o) => o.name === name);
  return typeof found?.value === "string" ? found.value : null;
}

function getNumberOption(interaction: any, name: string): number | null {
  const options: any[] = interaction?.data?.options ?? [];
  const found = options.find((o) => o.name === name);
  if (found?.value === undefined || found.value === null) return null;
  const value = Number(found.value);
  return Number.isFinite(value) ? value : null;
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
  spreadAbs: number | null;
  volume24h: number;
  depthValue: number;
  topBid: number | null;
  topAsk: number | null;
}

async function fetchWithTimeout(
  url: string,
  ms = 8000,
  init: RequestInit = {},
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: { Accept: "application/json", ...(init.headers ?? {}) },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchImageBytes(url: string): Promise<Uint8Array | null> {
  try {
    const res = await fetchWithTimeout(url, 10000);
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    return buf.byteLength > 0 ? new Uint8Array(buf) : null;
  } catch (e) {
    console.log(`[DISCORD] fetchImageBytes error: ${e}`);
    return null;
  }
}

async function fetchDamageToday(
  userId: string,
): Promise<DamageTodayLite | null> {
  try {
    const qs = new URLSearchParams({ userId }).toString();
    const res = await fetchWithTimeout(
      `${COMPANION_BASE}/api/tracker/player-damage?${qs}`,
      8000,
    );
    if (!res.ok) return null;
    const json: any = await res.json();
    return json?.success ? (json.data as DamageTodayLite) : null;
  } catch (e) {
    console.log(`[DISCORD] fetchDamageToday error: ${e}`);
    return null;
  }
}

async function fetchMarketItems(): Promise<MarketItem[]> {
  try {
    const res = await fetchWithTimeout(
      `${COMPANION_BASE}/api/tracker/market-overview`,
    );
    if (!res.ok) return [];
    const json: any = await res.json();
    const items = json?.data?.items;
    return Array.isArray(items)
      ? (items as MarketItem[]).filter(
          (it) => !REMOVED_ITEM_CODES.has(String(it?.itemCode)),
        )
      : [];
  } catch (e) {
    console.log(`[DISCORD] fetchMarketItems error: ${e}`);
    return [];
  }
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function liquidityScore(
  turnover24h: number,
  depthValue: number,
  spreadPct: number | null,
): number {
  const volScore = clamp01(
    (Math.log10(turnover24h + 1) - 3) / (Math.log10(5_000_000) - 3),
  );
  const depthScore = clamp01(
    (Math.log10(depthValue + 1) - 4) / (Math.log10(500_000) - 4),
  );
  const spreadScore = spreadPct === null ? 0.3 : clamp01(1 - spreadPct / 2);
  return Math.round(
    100 * (0.5 * volScore + 0.3 * depthScore + 0.2 * spreadScore),
  );
}

function sumBook(
  levels: { price?: number; quantity?: number }[] | undefined,
): number {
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
      const spreadAbs = topBid && topAsk ? topAsk - topBid : null;
      const spreadPct =
        topBid && topAsk && mid > 0 ? ((topAsk - topBid) / mid) * 100 : null;
      const depthValue = sumBook(it.bookBuy) + sumBook(it.bookSell);
      // volume24h dari candle = omzet (money), jangan dikali price lagi.
      const turnover = Number(it.volume24h) || 0;
      return {
        code: String(it.itemCode || ""),
        name: itemName(String(it.itemCode || "")),
        price,
        liquidity: liquidityScore(turnover, depthValue, spreadPct),
        change24h: Number.isFinite(Number(it.change24h))
          ? Number(it.change24h)
          : null,
        change7d: Number.isFinite(Number(it.change7d))
          ? Number(it.change7d)
          : null,
        spreadPct,
        spreadAbs,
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
  return fmtPriceUnit(n);
}

function fmtPct(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return "—";
  return `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;
}

/** Versi mobile: satu item = 2 baris pendek, tanpa tabel monospace. */
function marketMobile(rows: MarketRow[]): string {
  if (rows.length === 0) return "_Data market kosong_";
  return rows
    .map((r) =>
      [
        `**${r.name}** · ${fmtPrice(r.price)} G`,
        `24h ${fmtPct(r.change24h)} · 7d ${fmtPct(r.change7d)} · Lik ${r.liquidity}%`,
      ].join("\n"),
    )
    .join("\n");
}

async function handleMarket(interaction: any, env: Env): Promise<void> {
  const appId = env.DISCORD_APPLICATION_ID;
  const token = interaction.token;

  try {
    const raw = (getOption(interaction, "item") || "").trim();
    await editFollowup(appId, token, {
      content: `⏳ Sabar Ya Anak Baik sedang menyiapkan ${raw ? ` **${raw}**` : ""}...`,
    });
    const items = await fetchMarketItems();
    if (items.length === 0) {
      await editFollowup(appId, token, {
        content: "Data market tidak tersedia.",
      });
      return;
    }

    const rows = buildMarketRows(items);

    if (raw) {
      const q = raw.toLowerCase().replace(/\s+/g, "");
      const row = rows.find(
        (r) =>
          r.code.toLowerCase() === q ||
          r.name.toLowerCase().replace(/\s+/g, "") === q,
      );
      if (!row) {
        await editFollowup(appId, token, {
          content: `Item \`${raw}\` tidak ada. Pilihan: ${rows.map((r) => r.code).join(", ")}`,
        });
        return;
      }

      const embed = {
        color: 0x38bdf8,
        title: `${row.name} (${row.code})`,
        url: `${COMPANION_BASE}/bursa/item/${row.code}`,
        fields: [
          { name: "Price", value: `${fmtPrice(row.price)} G`, inline: true },
          { name: "Likuiditas", value: `${row.liquidity}%`, inline: true },
          {
            name: "Spread",
            value:
              row.spreadAbs === null ? "—" : `${fmtPrice(row.spreadAbs)} G`,
            inline: true,
          },
          { name: "24h", value: fmtPct(row.change24h), inline: true },
          { name: "7d", value: fmtPct(row.change7d), inline: true },
          { name: "Volume 24h", value: money(row.volume24h), inline: true },
          {
            name: "Top Bid",
            value: row.topBid ? `${fmtPrice(row.topBid)} G` : "—",
            inline: true,
          },
          {
            name: "Top Ask",
            value: row.topAsk ? `${fmtPrice(row.topAsk)} G` : "—",
            inline: true,
          },
          {
            name: "Kedalaman Book",
            value: `${fmtPrice(row.depthValue)} G`,
            inline: true,
          },
        ],
        footer: { text: "Sumber: Trust Me bruh · diurutkan volume 24h" },
      };
      try {
        const bytes = await renderMarketItemCard(row, COMPANION_BASE);
        await attachCard(
          appId,
          token,
          {
            embeds: [
              {
                color: 0x38bdf8,
                title: embed.title,
                url: embed.url,
                footer: embed.footer,
              },
            ],
            content: "",
          },
          bytes,
        );
      } catch (cardErr) {
        console.log(
          `[DISCORD] market card error: ${(cardErr as any)?.message || cardErr}`,
        );
        await editFollowup(appId, token, { embeds: [embed], content: "" });
      }
      return;
    }

    const embed = {
      color: 0x38bdf8,
      title: "Market Overview",
      url: `${COMPANION_BASE}/bursa/item`,
      description: clip(marketMobile(rows), 4096),
      footer: {
        text: `${rows.length} item · Lik = likuiditas % · Sprd = spread ask-bid (G)`,
      },
    };
    try {
      const bytes = await renderMarketOverviewCard(rows, COMPANION_BASE);
      await attachCard(
        appId,
        token,
        {
          embeds: [
            {
              color: 0x38bdf8,
              title: embed.title,
              url: embed.url,
              footer: embed.footer,
            },
          ],
          content: "",
        },
        bytes,
      );
    } catch (cardErr) {
      console.log(
        `[DISCORD] market overview card error: ${(cardErr as any)?.message || cardErr}`,
      );
      await editFollowup(appId, token, { embeds: [embed], content: "" });
    }
  } catch (e: any) {
    console.log(`[DISCORD] handleMarket error: ${e?.message || e}`);
    await editFollowup(appId, token, { content: "Gagal ambil data market." });
  }
}

// ─── Market Activity (top buyer/seller agregat) ───────────────────────────────

interface ActivityUser {
  userId: string;
  username: string;
  avatarUrl: string;
  country?: string;
  mu?: string;
  source?: "mu" | "country" | "personal";
  money: number;
  quantity: number;
  txCount: number;
  avgPrice: number;
}

interface ActivityData {
  range: "24h" | "7d";
  lastUpdated: string | null;
  totals: {
    money: number;
    quantity: number;
    txCount: number;
    uniqueBuyers: number;
    uniqueSellers: number;
  };
  topBuyers: ActivityUser[];
  topSellers: ActivityUser[];
}

async function fetchMarketActivity(
  range: "24h" | "7d",
  env: Env,
): Promise<ActivityData | null> {
  try {
    const data = await getMarketActivityData(env, range);
    return data ? (data as unknown as ActivityData) : null;
  } catch (e) {
    console.log(`[DISCORD] fetchMarketActivity error: ${e}`);
    return null;
  }
}

interface TurnoverUser {
  userId: string;
  username: string;
  avatarUrl: string;
  quantity: number;
  money: number;
  txCount: number;
  avgPrice: number;
}

interface TurnoverData {
  itemCode: string;
  windowHours: number;
  totals: {
    money: number;
    quantity: number;
    txCount: number;
    uniqueBuyers: number;
    uniqueSellers: number;
    avgPrice: number;
  };
  topBuyers: TurnoverUser[];
  topSellers: TurnoverUser[];
  partial: boolean;
  partialReason: "page-cap" | "api-failed" | "db-gap" | null;
  scanned: number;
  pages: number;
  source?: "db" | "live";
  asOf?: string | null;
  buckets?: number;
}

async function fetchItemTurnover(
  itemCode: string,
  mode: "read" | "compute" = "compute",
): Promise<TurnoverData | null> {
  try {
    const qs = new URLSearchParams({
      itemCode,
      hours: "24",
      pages: "12",
      mode,
    }).toString();
    // read (DB-only) harusnya <beberapa detik; compute live bisa puluhan
    // detik saat cold — beri 45s, followup token Discord berlaku 15 menit.
    const res = await fetchWithTimeout(
      `${COMPANION_BASE}/api/tracker/item-turnover?${qs}`,
      mode === "read" ? 8000 : 45000,
    );
    if (!res.ok) return null;
    const json: any = await res.json();
    return json?.success && json?.data ? (json.data as TurnoverData) : null;
  } catch (e) {
    console.log(`[DISCORD] fetchItemTurnover error: ${e}`);
    return null;
  }
}

interface FlowSummary {
  totals: {
    money: number;
    quantity: number;
    txCount: number;
    uniqueBuyers: number;
    uniqueSellers: number;
    avgPrice: number;
  };
  partial: boolean;
}

async function fetchItemFlow(itemCode: string): Promise<FlowSummary | null> {
  try {
    const qs = new URLSearchParams({
      itemCode,
      hours: "6",
      rolling: "1",
      pages: "12",
    }).toString();
    const res = await fetchWithTimeout(
      `${COMPANION_BASE}/api/tracker/item-turnover?${qs}`,
      20000,
    );
    if (!res.ok) return null;
    const json: any = await res.json();
    const data = json?.data;
    if (!data?.totals) return null;
    return { totals: data.totals, partial: !!data.partial };
  } catch (e) {
    console.log(`[DISCORD] fetchItemFlow error: ${e}`);
    return null;
  }
}

function compactId(n: number): string {
  return fmtCompact(n);
}

function formatFlowBlock(flow: FlowSummary, candles: Candle[]): string {
  const t = flow.totals;
  const cs = candles.slice(-6);
  const open = Number(cs[0]?.open ?? 0);
  const close = Number(cs[cs.length - 1]?.close ?? open);
  let directionLine = "➡️ — · ⚪ NETRAL (arah harga tak tersedia)";
  if (open > 0 && cs.length > 0) {
    const pct = ((close - open) / open) * 100;
    const icon = pct > 0 ? "📈" : pct < 0 ? "📉" : "➡️";
    const sign = pct > 0 ? "+" : "-";
    const pressure = pct > 0 ? "🟢 BUY" : pct < 0 ? "🔴 JUAL" : "⚪ NETRAL";
    directionLine = `${icon} ${sign}${Math.abs(pct).toFixed(1)}% · ${pressure} (${fmtPriceUnit(open)}→${fmtPriceUnit(close)} G)`;
  }
  const header = `Breakdown 6 jam terakhir${flow.partial ? " · parsial" : ""}`;
  return [
    header,
    `🛒 ${fmtCompact(t.quantity)} unit @${fmtPriceUnit(t.avgPrice)} G`,
    `👥 ${fmtCompact(t.uniqueBuyers)} beli / ${fmtCompact(t.uniqueSellers)} jual`,
    directionLine,
  ].join("\n");
}

const MEDALS = ["🥇", "🥈", "🥉"];

const safe = (s: string) => (s.length > 1024 ? s.slice(0, 1020) + "…" : s);

function activityLines(users: ActivityUser[]): string {
  if (users.length === 0) return "_Belum ada data_";
  return safe(
    users
      .slice(0, 10)
      .map((u, i) => {
        const name = String(u.username || u.userId.slice(0, 8))
          .replace(/[\r\n`*_]/g, "")
          .slice(0, 20);
        const rank = MEDALS[i] ?? `\`${String(i + 1).padStart(2, " ")}\``;
        const sourceLabel =
          u.source === "mu"
            ? "(mu)"
            : u.source === "country"
              ? String(u.country || "").replace(/[\r\n`*_]/g, "") || "(country)"
              : "Pribadi";
        return `${rank} **${name}** · ${sourceLabel} · ${compactId(u.money)} G\n┗ ${compactId(u.quantity)} item · ${compactId(u.txCount)} tx`;
      })
      .join("\n"),
  );
}

function activityFooter(lastUpdated: string | null): string {
  const ms = lastUpdated ? Date.parse(lastUpdated) : NaN;
  if (!Number.isFinite(ms))
    return "Agregat item_turnover_users · update tiap 5 menit";
  const waktu = new Date(ms).toLocaleString("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  return `Update server: ${waktu} WIB`;
}

async function handleActivity(interaction: any, env: Env): Promise<void> {
  const appId = env.DISCORD_APPLICATION_ID;
  const token = interaction.token;

  try {
    const raw = getOption(interaction, "range");
    const range: "24h" | "7d" = raw === "7d" ? "7d" : "24h";
    await editFollowup(appId, token, {
      content: `⏳ Sabar Ya Anak Baik , pilihan**${range}**...`,
    });
    const data = await fetchMarketActivity(range, env);
    if (!data) {
      await editFollowup(appId, token, {
        content: "Gagal ambil data aktivitas pasar. Coba lagi sebentar.",
      });
      return;
    }
    if (data.topBuyers.length === 0 && data.topSellers.length === 0) {
      await editFollowup(appId, token, {
        content: "Belum ada data aktivitas pasar untuk rentang ini.",
      });
      return;
    }

    const label = range === "24h" ? "24 jam" : "7 hari";
    const ms = data.lastUpdated ? Date.parse(data.lastUpdated) : NaN;
    const validTs = Number.isFinite(ms);

    const fullEmbed: any = {
      color: 0x38bdf8,
      title: `Aktivitas Pasar · ${label}`,
      url: `${COMPANION_BASE}/bursa/activity`,
      fields: [
        {
          name: "🔁 Transaksi",
          value: `**${nl(data.totals.txCount)}**`,
          inline: true,
        },
        {
          name: "💰 Volume",
          value: `**${compactId(data.totals.money)} G**\n${compactId(data.totals.quantity)} item`,
          inline: true,
        },
        {
          name: "👥 Pelaku",
          value: `${nl(data.totals.uniqueBuyers)} buyer\n${nl(data.totals.uniqueSellers)} seller`,
          inline: true,
        },
        {
          name: "🟢 Top Buyer",
          value: activityLines(data.topBuyers),
          inline: false,
        },
        {
          name: "🔴 Top Seller",
          value: activityLines(data.topSellers),
          inline: false,
        },
      ],
      footer: {
        text: validTs
          ? `Data ${label} terakhir`
          : activityFooter(data.lastUpdated),
      },
    };
    if (validTs) fullEmbed.timestamp = new Date(ms).toISOString();

    try {
      const bytes = await renderTurnoverCard(
        {
          itemName: "Market",
          itemCode: `ACTIVITY ${range.toUpperCase()}`,
          windowHours: range === "24h" ? 24 : 168,
          title: `AKTIVITAS PASAR · ${range.toUpperCase()}`,
          subtitle: `${label} · ${nl(data.totals.txCount)} transaksi · ${data.totals.uniqueBuyers} buyer / ${data.totals.uniqueSellers} seller`,
          totals: {
            money: data.totals.money || 0,
            quantity: data.totals.quantity || 0,
            txCount: data.totals.txCount || 0,
            avgPrice:
              data.totals.quantity > 0
                ? data.totals.money / data.totals.quantity
                : 0,
            uniqueBuyers: data.totals.uniqueBuyers || 0,
            uniqueSellers: data.totals.uniqueSellers || 0,
          },
          topBuyers: (data.topBuyers || []).slice(0, 10) as any,
          topSellers: (data.topSellers || []).slice(0, 10) as any,
          partial: false,
        },
        COMPANION_BASE,
      );
      const minimalEmbed: any = {
        color: 0x38bdf8,
        title: `Aktivitas Pasar · ${label}`,
        url: `${COMPANION_BASE}/bursa/activity`,
        footer: {
          text: `${range.toUpperCase()} · gambar · sumber: trustme bro :)`,
        },
      };
      if (validTs) minimalEmbed.timestamp = new Date(ms).toISOString();
      await attachCard(
        appId,
        token,
        { embeds: [minimalEmbed], content: "" },
        bytes,
      );
    } catch (cardErr) {
      console.log(
        `[DISCORD] activity card error: ${(cardErr as any)?.message || cardErr}`,
      );
      await editFollowup(appId, token, { embeds: [fullEmbed], content: "" });
    }
  } catch (e: any) {
    console.log(`[DISCORD] handleActivity error: ${e?.message || e}`);
    await editFollowup(appId, token, {
      content: "Gagal ambil data aktivitas pasar.",
    });
  }
}
async function fetchTopDamage(
  group: "user" | "mu" | "country",
  env: Env,
): Promise<any | null> {
  try {
    const qs = new URLSearchParams({ group, limit: "10" }).toString();
    const res = await fetchWithTimeout(
      `${COMPANION_BASE}/api/tracker/top-damage?${qs}`,
      30000,
    );
    if (!res.ok) return null;
    const json: any = await res.json();
    return json?.success && json?.data ? json.data : null;
  } catch (e) {
    console.log(`[DISCORD] fetchTopDamage error: ${e}`);
    return null;
  }
}

async function handleTop(interaction: any, env: Env): Promise<void> {
  const appId = env.DISCORD_APPLICATION_ID;
  const token = interaction.token;

  try {
    const raw = String(
      getOption(interaction, "kategori") || "user",
    ).toLowerCase();
    const group: "user" | "mu" | "country" =
      raw === "mu" || raw === "country" ? raw : "user";
    await editFollowup(appId, token, { content: "⏳ Sabar Ya Anak Baik..." });
    const data = await fetchTopDamage(group, env);
    const rows: any[] = Array.isArray(data?.rows) ? data.rows : [];
    if (!data || rows.length === 0) {
      await editFollowup(appId, token, {
        content:
          "Belum ada data top damage hari ini. Coba lagi setelah ingest battle berjalan.",
      });
      return;
    }

    const clean = (v: any) =>
      String(v || "")
        .replace(/[\r\n`*_]/g, "")
        .slice(0, 32);
    // Satu baris per peringkat: "# nama · damage" — sengaja ringkas.
    const lines = rows
      .slice(0, 10)
      .map((r: any, i: number) => {
        const rank = MEDALS[i] ?? `\`${String(i + 1).padStart(2, " ")}\``;
        const dmg = nl(Number(r.totalDamage) || 0);
        const name =
          group === "country"
            ? clean(r.countryName || r.countryCode || r.countryId)
            : group === "mu"
              ? clean(r.muName || r.muId)
              : clean(r.username || r.userId);
        return `${rank} **${name}** · ${dmg}`;
      })
      .join("\n");

    const groupLabel =
      group === "user" ? "User" : group === "mu" ? "MU" : "Country";
    await editFollowup(appId, token, {
      embeds: [
        {
          color: 0xf43f5e,
          title: `⚔️ Top Damage · Today — ${groupLabel}`,
          url: `${COMPANION_BASE}/`,
          description: safe(lines),
          footer: {
            text: `${data.date || ""} · filter: /top kategori:user · mu · country`.trim(),
          },
        },
      ],
      content: "",
    });
  } catch (e: any) {
    console.log(`[DISCORD] handleTop error: ${e?.message || e}`);
    await editFollowup(appId, token, {
      content: "Gagal ambil data top damage.",
    });
  }
}

// ─── Auto Optimizer (Pabrik & Perusahaan) ─────────────────────────────────────

function cleanName(value: string | undefined, max = 20): string {
  return String(value || "Tanpa nama")
    .replace(/[\r\n`*_]/g, "")
    .slice(0, max);
}

function clampField(value: string, max = 1000): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function stepGainLabel(step: PlanStep): string {
  const gain = step.goldDelta ?? 0;
  if (gain === 0) return "0 G/hari [setup]";
  return `${gain > 0 ? "+" : ""}${compactId(gain)} G/hari`;
}

function formatStepLine(s: PlanStep): string {
  const gain = stepGainLabel(s);
  if (s.kind === "swap") {
    const who = `${cleanName(s.name, 14)} ⇄ ${cleanName(s.otherName, 14)}`;
    const route =
      s.from && s.to
        ? ` · ${cleanName(s.from, 14)} ⇄ ${cleanName(s.to, 14)}`
        : "";
    return `\`${s.order}\` ${who}${route} · ${gain}`;
  }
  if (s.kind === "tool") {
    const action = s.toolAction === "takeOff" ? "Lepas" : "Berikan";
    const tool = cleanName(s.tool?.label || s.tool?.code, 12);
    const who = `${cleanName(s.giverName, 14)} → ${cleanName(s.name, 14)}`;
    const route =
      s.from && s.to
        ? ` · ${cleanName(s.from, 14)} → ${cleanName(s.to, 14)}`
        : "";
    return `\`${s.order}\` ${action} ${tool} · ${who}${route} · ${gain}`;
  }
  const route =
    s.from && s.to
      ? ` · ${cleanName(s.from, 14)} → ${cleanName(s.to, 14)}`
      : "";
  return `\`${s.order}\` ${cleanName(s.name, 18)}${route} · ${gain}`;
}

function formatSwapSuggestion(pair: {
  paused: PlanEmployee;
  active: PlanEmployee;
}): string {
  return `• ${cleanName(pair.paused.name, 14)} (${pair.paused.potentialProductionPerDay.toFixed(1)} pp) ⇄ ${cleanName(pair.active.name, 14)} (net ${pair.active.netProfitPerDay.toFixed(2)} G/hari) · ${cleanName(pair.active.company, 14)}`;
}

function optimizeMainSteps(report: OptimizeReport): string | null {
  const steps = report.steps.filter((s) => (s.goldDelta ?? 0) > 0);
  if (steps.length === 0) return null;
  const lines = steps.slice(0, 8).map(formatStepLine);
  if (steps.length > 8)
    lines.push(`_…${steps.length - 8} langkah lain di web_`);
  return clampField(lines.join("\n"));
}

function optimizeSetupSteps(report: OptimizeReport): string | null {
  const steps = report.steps.filter((s) => (s.goldDelta ?? 0) === 0);
  if (steps.length === 0) return null;
  const lines = steps.slice(0, 8).map(formatStepLine);
  if (steps.length > 8)
    lines.push(`_…${steps.length - 8} langkah setup lain di web_`);
  return clampField(lines.join("\n"));
}

function optimizeSwapSuggestions(report: OptimizeReport): string | null {
  const d = report.diagnostics;
  if (d.pausedEmployees <= 0) return null;
  const pairs = getPausedActivePairs(report.roster ?? [], 5);
  const lines: string[] = [];
  if (pairs.length > 0) {
    lines.push(...pairs.map(formatSwapSuggestion));
    lines.push("Swap langsung di game; tidak perlu menunggu kursi kosong.");
  } else if (d.pausedCompanies > 0) {
    lines.push(
      `Paused: ${d.pausedCompanies} pabrik · ${d.pausedEmployees} karyawan · potensi ${compactId(d.pausedPPPerDay)} PP`,
    );
    lines.push("Belum ada pasangan swap aman yang terdeteksi.");
  }
  return lines.length ? clampField(lines.join("\n")) : null;
}

function optimizeComponents(userId: string, stepCount: number) {
  if (stepCount <= 8) return [];
  return [
    {
      type: 1,
      components: [
        {
          type: 2,
          style: 2,
          label: `Lihat semua langkah (${stepCount})`,
          custom_id: `opt_all_${userId}`,
        },
      ],
    },
  ];
}

function chunkMutationText(
  header: string,
  lines: string[],
  max = 1900,
): string[] {
  const chunks: string[] = [];
  let current = header;
  for (const line of lines) {
    const addition = `\n${line}`;
    if (current.length + addition.length > max) {
      chunks.push(current);
      current = `**Semua langkah (lanjutan)**\n${line}`;
    } else {
      current += addition;
    }
  }
  chunks.push(current);
  return chunks;
}

function buildOptimizeEmbed(report: OptimizeReport) {
  const gain = report.gainPerDay;
  const d = report.diagnostics;
  const activeCompanies = d.companies - d.pausedCompanies;
  const activeEmployees = d.employees - d.pausedEmployees;
  const main = optimizeMainSteps(report);
  const setup = optimizeSetupSteps(report);
  const suggestions = optimizeSwapSuggestions(report);

  const fields: Array<{ name: string; value: string; inline: boolean }> = [];
  if (main) fields.push({ name: "Langkah Utama", value: main, inline: false });
  if (setup)
    fields.push({
      name: "Langkah Setup (+0 G/hari)",
      value: setup,
      inline: false,
    });
  if (suggestions)
    fields.push({
      name: "Saran Swap Paused -> Aktif",
      value: suggestions,
      inline: false,
    });
  if (fields.length === 0) {
    fields.push({
      name: "Status",
      value: clampField(
        [
          "Sudah optimal. Tidak ada langkah dengan gain >= 3 BTC / 30 hari.",
          `Karyawan ${d.employees} · company ${d.companies} (${d.fullCompanies} penuh) · ${d.countries} negara`,
          `Kandidat: ${d.candidateMoves} move · ${d.candidateSwaps} swap · ${d.pricedItems} harga item`,
        ].join("\n"),
      ),
      inline: false,
    });
  }

  return {
    color: gain > 0 ? 0x22c55e : 0x64748b,
    title: `Optimasi Pabrik · ${report.username}`,
    url: `${COMPANION_BASE}/tools/pabrik`,
    description: [
      `Company aktif: ${activeCompanies}/${report.companies}`,
      `Karyawan aktif: ${activeEmployees}/${report.employees}`,
      `Profit: ${compactId(report.baselineProfit)} → ${compactId(report.finalProfit)} G/hari`,
      `Gain: **+${compactId(gain)} G/hari**`,
      `Langsung: +${compactId(report.immediateGainPerDay)} G/hari`,
      `${OPTIMIZE_DAYS} hari: +${compactId(gain * OPTIMIZE_DAYS)} G`,
      `PP: ${compactId(report.baselinePP)} → ${compactId(report.finalPP)}` +
        ` (${report.finalPP - report.baselinePP >= 0 ? "+" : ""}${compactId(report.finalPP - report.baselinePP)})`,
    ].join("\n"),
    fields,
    footer: {
      text: `Auto-optimasi · aktif/total · detail: /tools/pabrik · ${report.userId.slice(0, 8)}`,
    },
  };
}

async function handleOptimize(interaction: any, env: Env): Promise<void> {
  const appId = env.DISCORD_APPLICATION_ID;
  const token = interaction.token;

  try {
    const raw =
      getOption(interaction, "username") ?? getOption(interaction, "user");
    if (!raw || !raw.trim()) {
      await editFollowup(appId, token, {
        content: "Isi username, ID, atau link WarEra.",
      });
      return;
    }

    const userId = await resolveUserId(raw);
    if (!userId) {
      await editFollowup(appId, token, {
        content: `User \`${raw.trim()}\` tidak ditemukan.`,
      });
      return;
    }

    await editFollowup(appId, token, {
      content: `Menjalankan optimizer untuk **${raw.trim()}**…`,
    });

    const report = await buildOptimization(COMPANION_BASE, userId);
    if (!report || report.employees === 0) {
      await editFollowup(appId, token, {
        content: "username tidak ditemukan.",
      });
      return;
    }

    const stepCount = report.steps.length;
    const setupCount = report.steps.filter(
      (s) => (s.goldDelta ?? 0) === 0,
    ).length;
    const embed = buildOptimizeEmbed(report);
    const components = optimizeComponents(userId, stepCount);
    const d = report.diagnostics;
    try {
      const bytes = await renderOptimizeCard(
        {
          username: report.username,
          companies: report.companies,
          activeCompanies: d.companies - d.pausedCompanies,
          employees: report.employees,
          activeEmployees: d.employees - d.pausedEmployees,
          baselineProfit: report.baselineProfit,
          finalProfit: report.finalProfit,
          gainPerDay: report.gainPerDay,
          immediateGainPerDay: report.immediateGainPerDay,
          baselinePP: report.baselinePP,
          finalPP: report.finalPP,
          stepCount,
          setupCount,
          steps: report.steps.map(formatStepLine),
        },
        COMPANION_BASE,
      );
      await attachCard(
        appId,
        token,
        {
          content: "",
          embeds: [
            {
              color: embed.color,
              title: embed.title,
              url: embed.url,
              footer: embed.footer,
            },
          ],
          components,
        },
        bytes,
      );
    } catch (cardErr) {
      console.log(
        `[DISCORD] optimize card error: ${(cardErr as any)?.message || cardErr}`,
      );
      await editFollowup(appId, token, {
        content: "",
        embeds: [embed],
        components,
      });
    }
  } catch (e: any) {
    console.log(`[DISCORD] handleOptimize error: ${e?.message || e}`);
    await editFollowup(appId, token, {
      content: "Gagal menjalankan optimizer perusahaan.",
    });
  }
}

// ─── Profit ranking ───────────────────────────────────────────────────────────

/** Versi mobile: ranking jadi daftar, bukan tabel monospace lebar. */
function profitListMobile(report: ProfitReport, showPrice = false): string {
  if (report.rows.length === 0) return "_Tidak ada item_";
  return report.rows
    .map((row, i) => {
      const mode = row.mode === "internal" ? "INT" : "BUY";
      const price = showPrice ? ` · ${fmtPriceUnit(row.price)} G` : "";
      return `${i + 1}. **${row.name}** — ${row.profitPerDay.toFixed(2)} G/hari\n↳ ${mode}${price}`;
    })
    .join("\n");
}

async function handleProfit(interaction: any, env: Env): Promise<void> {
  const appId = env.DISCORD_APPLICATION_ID;
  const token = interaction.token;

  try {
    const rawUser = (getOption(interaction, "user") || "").trim();
    if (!rawUser) {
      await editFollowup(appId, token, { content: "User wajib diisi." });
      return;
    }

    const rawMode = String(
      getOption(interaction, "mode") || "auto",
    ).toLowerCase();
    const mode = (
      ["auto", "buy", "internal"].includes(rawMode) ? rawMode : "auto"
    ) as "auto" | "buy" | "internal";

    await editFollowup(appId, token, { content: `⏳ Sabar Ya Anak Baik` });
    const report = await buildProfitRanking(COMPANION_BASE, rawUser, mode);
    if (!report) {
      await editFollowup(appId, token, {
        content: `User \`${clip(rawUser, 80)}\` tidak ditemukan atau tidak punya company aktif.`,
      });
      return;
    }

    const lines: string[] = [];
    lines.push(
      `Company: **${report.selectedCompanies}/${report.totalCompanies}**${report.companyLimit > 0 ? ` (limit skill ${report.companyLimit})` : ""}`,
    );
    lines.push(
      `Mode: **${report.mode}** · PP ${Math.round(report.ppPerDay)}/hari`,
    );
    lines.push(`Upah: ${report.wagesPerDay.toFixed(2)} G/hari`);
    lines.push("");
    lines.push(`Top profit jika ${report.selectedCompanies} company diganti:`);
    lines.push(profitListMobile(report));

    const best = report.rows[0];
    if (best?.mode === "internal" && best.internalSplit) {
      const s = best.internalSplit;
      lines.push(
        `Internal supply terbaik: **${best.name}** — ${s.targetCompanies.toFixed(0)}% PP ${profitItemName(s.targetCode)}, ${s.inputCompanies.toFixed(0)}% PP ${profitItemName(s.inputCode)}`,
      );
    }

    if (report.suggestions.length > 0) {
      lines.push("");
      lines.push(`Saran pabrik (${report.selectedCompanies} slot):`);
      for (const s of report.suggestions) {
        const status =
          s.disabled && s.fromName.startsWith("disable ")
            ? "Swap"
            : s.disabled
              ? "Enable"
              : "Ganti";
        lines.push(`• ${status}: ${s.fromName} → ${s.toName}`);
        lines.push(`  ↳ +${s.deltaPerDay.toFixed(2)} G/hari`);
      }
    }

    lines.push("");
    if (report.switchCount > 0) {
      lines.push(`Ganti prod: ${report.switchCount} pabrik × 5 concrete`);
      lines.push(
        `Biaya: ${report.switchCostConcrete} concrete (~${report.switchCostGold.toFixed(2)} G)`,
      );
      lines.push(
        `Payback: ${report.paybackDays !== null ? `${report.paybackDays.toFixed(2)} hari` : "—"}`,
      );
    } else {
      lines.push("Ganti prod: tidak ada saran (sudah optimal/limit).");
    }

    const embed = {
      color: 0x22c55e,
      title: clip(`Profit/Hari — ${report.username}`, 256),
      description: clip(lines.join("\n"), 4096),
      footer: { text: clip(profitFooter(report), 2048) },
    };
    try {
      const bytes = await renderProfitCard(report, COMPANION_BASE);
      await attachCard(
        appId,
        token,
        {
          content: "",
          embeds: [
            {
              color: embed.color,
              title: embed.title,
              url: `${COMPANION_BASE}/tools/pabrik`,
              footer: embed.footer,
            },
          ],
        },
        bytes,
      );
    } catch (cardErr) {
      console.log(
        `[DISCORD] profit card error: ${(cardErr as any)?.message || cardErr}`,
      );
      await editFollowup(appId, token, { content: "", embeds: [embed] });
    }
  } catch (e: any) {
    console.log(`[DISCORD] handleProfit error: ${e?.message || e}`);
    await editFollowup(appId, token, { content: "Gagal menghitung profit." });
  }
}

// ─── AE engine-only ranking ───────────────────────────────────────────────────

async function handleAe(interaction: any, env: Env): Promise<void> {
  const appId = env.DISCORD_APPLICATION_ID;
  const token = interaction.token;

  try {
    // getOption() hanya menerima value string; opsi INTEGER Discord bertipe number.
    const rawLevel = (interaction?.data?.options ?? []).find(
      (o: any) => o.name === "level",
    )?.value;
    const level = Number(rawLevel);
    if (!Number.isInteger(level) || level < 1 || level > 7) {
      await editFollowup(appId, token, { content: "AE cuma 1–7 KOCAK" });
      return;
    }

    const report = await buildEngineRanking(COMPANION_BASE, level);
    if (!report) {
      await editFollowup(appId, token, {
        content: "Data market tidak tersedia.",
      });
      return;
    }

    const embed = {
      color: 0x38bdf8,
      title: clip(`AE ${level} · ${report.username}`, 256),
      description: clip(
        [
          `PP ${Math.round(report.ppPerDay)}/hari`,
          "",
          profitListMobile(report, true),
        ].join("\n"),
        4096,
      ),
      footer: { text: clip(profitFooter(report), 2048) },
    };
    await editFollowup(appId, token, { embeds: [embed] });
  } catch (e: any) {
    console.log(`[DISCORD] handleAe error: ${e?.message || e}`);
    await editFollowup(appId, token, {
      content: "Gagal menghitung ranking AE.",
    });
  }
}

async function editFollowup(
  appId: string,
  token: string,
  payload: unknown,
): Promise<boolean> {
  const url = `https://discord.com/api/v10/webhooks/${appId}/${token}/messages/@original`;
  const res = await fetch(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    console.log(
      `[DISCORD] editFollowup HTTP ${res.status}: ${await res.text()}`,
    );
    return false;
  }
  return true;
}

async function createFollowup(
  appId: string,
  token: string,
  payload: unknown,
): Promise<void> {
  const url = `https://discord.com/api/v10/webhooks/${appId}/${token}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    console.log(
      `[DISCORD] createFollowup HTTP ${res.status}: ${await res.text()}`,
    );
  }
}

async function handleOptimizeAll(
  appId: string,
  token: string,
  userId: string,
): Promise<void> {
  try {
    const report = await buildOptimization(COMPANION_BASE, userId);
    if (!report || report.employees === 0) {
      await editFollowup(appId, token, {
        content: "Data optimizer tidak tersedia.",
      });
      return;
    }
    const steps = report.steps;
    const setupCount = steps.filter((s) => (s.goldDelta ?? 0) === 0).length;
    const embed = buildOptimizeEmbed(report);
    const components = optimizeComponents(userId, steps.length);
    const d = report.diagnostics;
    try {
      const bytes = await renderOptimizeCard(
        {
          username: report.username,
          companies: report.companies,
          activeCompanies: d.companies - d.pausedCompanies,
          employees: report.employees,
          activeEmployees: d.employees - d.pausedEmployees,
          baselineProfit: report.baselineProfit,
          finalProfit: report.finalProfit,
          gainPerDay: report.gainPerDay,
          immediateGainPerDay: report.immediateGainPerDay,
          baselinePP: report.baselinePP,
          finalPP: report.finalPP,
          stepCount: steps.length,
          setupCount,
          steps: steps.map(formatStepLine),
        },
        COMPANION_BASE,
      );
      await attachCard(
        appId,
        token,
        {
          content: "",
          embeds: [
            {
              color: embed.color,
              title: embed.title,
              url: embed.url,
              footer: embed.footer,
            },
          ],
          components,
        },
        bytes,
      );
    } catch (cardErr) {
      console.log(
        `[DISCORD] optimizeAll card error: ${(cardErr as any)?.message || cardErr}`,
      );
      await editFollowup(appId, token, {
        content: "",
        embeds: [embed],
        components,
      });
    }
    const header = `**Semua langkah optimizer · ${cleanName(report.username, 40)}** · ${steps.length} langkah (${setupCount} setup)`;
    for (const chunk of chunkMutationText(header, steps.map(formatStepLine))) {
      await createFollowup(appId, token, { content: chunk });
    }
  } catch (e: any) {
    console.log(`[DISCORD] handleOptimizeAll error: ${e?.message || e}`);
    await editFollowup(appId, token, {
      content: "Gagal menampilkan semua langkah.",
      components: optimizeComponents(userId, 9),
    });
  }
}

const COMBAT_RATE_SCALE = 1000;

function combatGold(n: number): string {
  return (Number(n) || 0).toLocaleString("id-ID", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function combatPct(n: number): string {
  return `${(Number(n) || 0).toFixed(0)}%`;
}

function combatRate(n: number): string {
  const v = Number(n) || 0;
  if (v === 0) return "0";
  if (v < 0.01) return v.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
  return String(parseFloat(v.toFixed(4)));
}

function combatDateLabel(iso: string | null): string {
  return iso
    ? `${new Date(iso).toLocaleString("id-ID", {
        timeZone: "UTC",
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })} UTC`
    : "—";
}

function combatSkillChangeLines(
  build: CombatBuildView,
  kind: "combat" | "economic",
): string[] {
  return build.skillChanges
    .filter((change) => change.kind === kind)
    .slice(0, 12)
    .map((change) => `• ${change.name} ${change.from} → ${change.to}`);
}

function combatPointLines(data: CombatPageData): string[] {
  return [
    `• SP ${data.budget.spent}/${data.budget.total}`,
    `• Sisa ${Math.max(0, data.budget.available)} SP`,
    `• PP ${data.budget.ppSpent}/${data.budget.ppTotal}`,
  ];
}

function combatBarValue(n: number): string {
  const v = Number(n) || 0;
  return Number.isInteger(v) ? String(v) : v.toFixed(1).replace(".", ",");
}

function combatDelta(value: number, base: number): string {
  const diff = value - base;
  if (!Number.isFinite(diff) || Math.abs(diff) < 0.5) return "";
  return ` (${diff >= 0 ? "+" : "−"}${compactId(Math.abs(diff))})`;
}

const COMBAT_PERCENT_STATS = new Set<GearStatKey>([
  "criticalChance",
  "criticalDamages",
  "precision",
  "dodge",
  "percentAttack",
  "healthRegenPercent",
]);

const COMBAT_SHORT_STAT: Record<GearStatKey, string> = {
  attack: "Atk",
  criticalChance: "Crit",
  criticalDamages: "CritDmg",
  armor: "Armor",
  dodge: "Dodge",
  precision: "Prec",
  percentAttack: "Atk",
  healthRegenPercent: "Heal",
};

const COMBAT_SHORT_SLOT: Record<GearSlot, string> = {
  weapon: "Senjata",
  helmet: "Helm",
  chest: "Rompi",
  pants: "Celana",
  boots: "Sepatu",
  gloves: "Gloves",
  ammo: "Ammo",
  food: "Food",
};

function combatGearStatText(piece: GearPiece): string {
  return Object.entries(piece.stats ?? {})
    .filter(([, value]) => Number(value) !== 0)
    .map(([key, value]) => {
      const stat = key as GearStatKey;
      const pct = COMBAT_PERCENT_STATS.has(stat);
      const label = COMBAT_SHORT_STAT[stat] ?? stat;
      const sign =
        pct && (stat === "percentAttack" || stat === "healthRegenPercent")
          ? "+"
          : "";
      return `${label} ${sign}${value}${pct ? "%" : ""}`;
    })
    .join(" · ");
}

const COMBAT_GEAR_ORDER: GearSlot[] = [
  "weapon",
  "helmet",
  "chest",
  "pants",
  "boots",
  "gloves",
  "ammo",
  "food",
];

function combatGearLines(
  data: CombatPageData,
  build: CombatBuildView,
): string[] {
  const lines: string[] = [];
  for (const slot of COMBAT_GEAR_ORDER) {
    const piece = build.gear[slot];
    const label = COMBAT_SHORT_SLOT[slot] ?? slot;
    if (!piece) {
      lines.push(`• ${label} · kosong`);
      continue;
    }
    const same = data.currentCodes[slot] === piece.code ? " · tetap" : "";
    const stats = combatGearStatText(piece);
    lines.push(`• ${label} · ${piece.name}${same}`);
    if (stats) lines.push(`  ↳ ${stats}`);
  }
  return lines;
}

function combatCostLines(build: CombatBuildView): string[] {
  return [
    `• Gear ${combatGold(build.buildCost)} G`,
    `• Cost/1k ${combatGold(build.money.costPer1k)} G`,
    `• Ammo ${combatGold(build.economy.breakdown.ammo)} G`,
    `• Food ${combatGold(build.economy.breakdown.food)} G`,
    `• Pill ${combatGold(build.economy.breakdown.pill)} G`,
    `• Wear ${combatGold(build.economy.breakdown.gear)} G`,
  ];
}

function combatDamageLines(
  data: CombatPageData,
  build: CombatBuildView,
): string[] {
  const current = data.currentDamage;
  return [
    `• burst ${compactId(build.burstDamage)}${combatDelta(build.burstDamage, current.burst)}`,
    `  ↳ ${combatGold(build.burstHits)} hit · ${compactId(build.perHit)}/hit`,
    `• session ${compactId(build.sessionDamage)}${combatDelta(build.sessionDamage, current.session)}`,
    `  ↳ ${combatGold(build.sessionHits)} hit · 8 jam`,
    `• live ${compactId(build.liveDamage)}${combatDelta(build.liveDamage, current.live)}`,
    `  ↳ HP ${combatBarValue(data.bars.hpNow)}/${combatBarValue(data.bars.hpMax)}` +
      ` · Hunger ${combatBarValue(data.bars.hungerNow)}/${combatBarValue(data.bars.hungerMax)}`,
  ];
}

function buildCombatPageEmbed(data: CombatPageData, index: number): any {
  const build = data.builds[index];
  const total = data.builds.length;
  const scope = data.scope ?? "both";
  const name = cleanName(data.username, 20);
  const page = data.selection.mode === "all" ? ` ${index + 1}/${total}` : "";
  const gold = build.gold ? " · GOLD" : "";
  const titleBase =
    scope === "gear"
      ? `GEAR · ${name}`
      : scope === "skills"
        ? `SKILLS · ${name}`
        : `COMBAT · ${name}`;
  const title = `${titleBase}${page}${gold}`;
  const variantLine =
    build.variant === "smallest"
      ? "Varian: DPD terkecil"
      : build.variant === "largest"
        ? "Varian: DPD terbesar"
        : build.variant === "transition"
          ? "Varian: transisi +/−"
          : "";
  const detail =
    scope === "skills"
      ? "Gear profil dipakai."
      : scope === "gear"
        ? `Gear optimizer${data.preset && data.preset !== "auto" ? ` · ${data.preset}` : ""}`
        : "Skill + gear optimizer";
  const selectionLine =
    data.selection.mode === "all"
      ? `${total}/${data.totalCandidates} kandidat`
      : `1/${data.totalCandidates} kandidat`;

  const fields: any[] = [];
  if (scope !== "gear") {
    fields.push({
      name: "Damage",
      value: clampField(combatDamageLines(data, build).join("\n")),
      inline: false,
    });
  }
  if (scope !== "skills") {
    fields.push({
      name: scope === "gear" ? "Gear rekomendasi" : "Gear",
      value: clampField(combatGearLines(data, build).join("\n")),
      inline: false,
    });
  }
  if (scope === "gear") {
    fields.push({
      name: "Damage",
      value: clampField(combatDamageLines(data, build).join("\n")),
      inline: false,
    });
  } else {
    const combatLines = combatSkillChangeLines(build, "combat");
    const economicLines = combatSkillChangeLines(build, "economic");
    fields.push({
      name: "Skill combat",
      value: clampField(
        combatLines.length ? combatLines.join("\n") : "Sudah optimal.",
      ),
      inline: false,
    });
    if (economicLines.length) {
      fields.push({
        name: "Skill ekonomi",
        value: clampField(economicLines.join("\n")),
        inline: false,
      });
    }
    fields.push({
      name: "Poin",
      value: clampField(combatPointLines(data).join("\n")),
      inline: false,
    });
  }
  if (scope === "gear") {
    fields.push({ name: "Skill", value: "Tidak diubah.", inline: false });
  }
  fields.push({
    name: "Cost",
    value: clampField(combatCostLines(build).join("\n")),
    inline: false,
  });

  return {
    color: 0xa78bfa,
    title,
    url: `${COMPANION_BASE}/tools/optimizer`,
    description: [
      `Lv ${data.level} · P${data.prestigeLevel} · Rank +${data.militaryRankPercent}%`,
      `battle +${combatRate(data.battleBonusPercent)}% · pill ON · 8h`,
      detail,
      ...(variantLine ? [variantLine] : []),
      selectionLine,
      ...(data.warnings.length
        ? [`Catatan: ${data.warnings.join(" · ")}`]
        : []),
    ].join("\n"),
    fields,
    footer: { text: "Soldier · harga live" },
  };
}

function combatPageComponents(
  userId: string,
  rateX1000: number,
  index: number,
  total: number,
  scope: string,
  preset: string,
  battleBonusPercent: number,
): any[] {
  const customId = (nextIndex: number) =>
    `cob_${userId}_${rateX1000}_${nextIndex}_${scope}_${preset}_${battleBonusPercent}`;
  return [
    {
      type: 1,
      components: [
        {
          type: 2,
          style: 2,
          label: "Prev",
          custom_id: customId(index - 1),
          disabled: index <= 0,
        },
        {
          type: 2,
          style: 2,
          label: "Next",
          custom_id: customId(index + 1),
          disabled: index >= total - 1,
        },
      ],
    },
  ];
}

async function editCombatPage(
  appId: string,
  token: string,
  data: CombatPageData,
  index: number,
  rateX1000: number,
): Promise<void> {
  const pageLine =
    data.selection.mode === "all"
      ? `Halaman ${index + 1}/${data.builds.length} · gunakan Prev/Next`
      : `Build terpilih · rate ${combatRate(data.rate)}/1k`;
  await editFollowup(appId, token, {
    content: pageLine,
    embeds: [buildCombatPageEmbed(data, index)],
    components:
      data.selection.mode === "all"
        ? combatPageComponents(
            data.userId,
            rateX1000,
            index,
            data.builds.length,
            data.scope ?? "both",
            data.preset ?? "auto",
            data.battleBonusPercent,
          )
        : [],
  });
}

async function handleCombatCommand(
  interaction: any,
  env: Env,
  scope: "both" | "skills" | "gear",
): Promise<void> {
  const appId = env.DISCORD_APPLICATION_ID;
  const token = interaction.token;

  try {
    const raw =
      getOption(interaction, "user") ?? getOption(interaction, "username");
    if (!raw || !raw.trim()) {
      await editFollowup(appId, token, {
        content: "Isi username, ID, atau link WarEra.",
      });
      return;
    }
    const rate = getNumberOption(interaction, "rate") ?? 0;
    if (!Number.isFinite(rate) || rate < 0 || rate > 2) {
      await editFollowup(appId, token, {
        content:
          "Rate harus angka 0–2 G per 1k damage. `0` = auto dari profil.",
      });
      return;
    }
    const rawPreset = String(
      getOption(interaction, "preset") || "auto",
    ).toLowerCase();
    const preset = (
      ["auto", "current", "rare", "epic", "legendary", "mythic"].includes(
        rawPreset,
      )
        ? rawPreset
        : "auto"
    ) as "auto" | "current" | "rare" | "epic" | "legendary" | "mythic";
    const bonusRaw = getNumberOption(interaction, "bonus");
    const bonus = bonusRaw === null ? 75 : bonusRaw;
    if (!Number.isFinite(bonus) || bonus < 0 || bonus > 95) {
      await editFollowup(appId, token, {
        content: "Battle bonus harus angka 0–95.",
      });
      return;
    }
    const userId = await resolveUserId(raw);
    if (!userId) {
      await editFollowup(appId, token, {
        content: `User \`${raw.trim()}\` tidak ditemukan.`,
      });
      return;
    }

    const scopeLabel =
      scope === "skills" ? "skill" : scope === "gear" ? "gear" : "skill + gear";
    const rateX1000 = Math.round(rate * COMBAT_RATE_SCALE);
    const rateAuto = rate <= 0;
    await editFollowup(appId, token, {
      content: `Menghitung build ${scopeLabel} **${raw.trim()}** (${rateAuto ? "rate auto" : `rate ${rate}`}, battle +${bonus}%)…`,
    });

    const data = await buildCombatCandidateList(
      COMPANION_BASE,
      userId,
      rate,
      rateAuto,
      scope,
      preset,
      bonus,
    );
    if (!data) {
      await editFollowup(appId, token, {
        content: "Profil combat tidak ditemukan.",
      });
      return;
    }
    if (data.builds.length === 0) {
      await editFollowup(appId, token, {
        content: "Tidak ada build combat yang bisa dihitung.",
      });
      return;
    }

    await editCombatPage(appId, token, data, 0, rateX1000);
  } catch (e: any) {
    if (e instanceof CombatBlockedError) {
      await editFollowup(appId, token, { content: e.message });
      return;
    }
    console.log(`[DISCORD] handleCombat error: ${e?.message || e}`);
    await editFollowup(appId, token, {
      content: "Gagal menghitung build combat.",
    });
  }
}

// ─── /run — ringkasan damage skill + gear ────────────────────────────────────

function runCompact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  const v = Math.max(0, n);
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 100_000) return `${Math.round(v / 1000)}K`;
  if (v >= 1_000) return `${(v / 1000).toFixed(1)}K`;
  return String(Math.round(v));
}

function runUnicodeBar(now: number, max: number, filled: string): string {
  const ratio = max > 0 ? Math.max(0, Math.min(1, now / max)) : 0;
  const segments = Math.round(ratio * 10);
  return filled.repeat(segments) + "⬛".repeat(10 - segments);
}

function buildRunEmbed(report: RunDamageReport) {
  const hpBar = runUnicodeBar(report.hpNow, report.hpMax, "🟩");
  const hungerBar = runUnicodeBar(report.hungerNow, report.hungerMax, "🟥");
  return {
    color: 0x20a15c,
    title: `Damage ${report.username}`,
    description: [
      `**live** ${runCompact(report.liveDamage)} · ${runCompact(report.liveHits)} hit`,
      `**8 jam** ${runCompact(report.eightHourDamage)} · ${runCompact(report.eightHourHits)} hit`,
      `**Per hit** ${runCompact(report.burst)}`,
      `Battle +${report.battleBonusPercent.toFixed(2)}% · pill ON`,
    ].join("\n"),
    fields: [
      {
        name: "Bar",
        value: [
          `HP     ${hpBar} ${Math.round(report.hpNow)}/${Math.round(report.hpMax)}`,
          `Hunger ${hungerBar} ${Math.round(report.hungerNow)}/${Math.round(report.hungerMax)}`,
        ].join("\n"),
        inline: false,
      },
      {
        name: "Gear",
        value: report.gearMobile.join("\n"),
        inline: false,
      },
    ],
  };
}

async function handleRun(interaction: any, env: Env): Promise<void> {
  const appId = env.DISCORD_APPLICATION_ID;
  const token = interaction.token;

  try {
    const raw =
      getOption(interaction, "username") ?? getOption(interaction, "user");
    if (!raw || !raw.trim()) {
      await editFollowup(appId, token, {
        content: "Isi username, ID, atau link WarEra.",
      });
      return;
    }
    const bonus = getNumberOption(interaction, "bonus");
    if (bonus === null || bonus < 0 || bonus > 95) {
      await editFollowup(appId, token, {
        content: "Battle bonus harus angka 0–95.",
      });
      return;
    }
    const food = getOption(interaction, "food");
    if (!food || !food.trim()) {
      await editFollowup(appId, token, {
        content: "Pilih food: bread, steak, atau cookedFish.",
      });
      return;
    }

    const userId = await resolveUserId(raw);
    if (!userId) {
      await editFollowup(appId, token, {
        content: `User \`${raw.trim()}\` tidak ditemukan.`,
      });
      return;
    }

    await editFollowup(appId, token, {
      content: `Menghitung damage **${raw.trim()}** (battle ${bonus}%, food ${food.trim()})…`,
    });

    const report = await buildRunDamageReport(
      COMPANION_BASE,
      userId,
      bonus,
      food,
    );
    if (!report) {
      await editFollowup(appId, token, {
        content: "Profil combat atau harga food tidak tersedia.",
      });
      return;
    }

    try {
      const bytes = await renderRunCard(
        {
          username: report.username,
          liveDamage: report.liveDamage,
          eightHourDamage: report.eightHourDamage,
          hpNow: report.hpNow,
          hpMax: report.hpMax,
          hungerNow: report.hungerNow,
          hungerMax: report.hungerMax,
          gearLines: report.gearLines,
          battleBonusPercent: report.battleBonusPercent,
          foodCode: food.trim(),
        },
        COMPANION_BASE,
      );
      await attachCard(
        appId,
        token,
        {
          content: "",
          embeds: [
            {
              color: 0x20a15c,
              title: `Damage ${report.username}`,
              footer: { text: "sumber : trustme bro :) · WarEra Companion" },
            },
          ],
        },
        bytes,
      );
    } catch (cardErr) {
      console.log(
        `[DISCORD] run card error: ${(cardErr as any)?.message || cardErr}`,
      );
      await editFollowup(appId, token, { embeds: [buildRunEmbed(report)] });
    }
  } catch (e: any) {
    console.log(`[DISCORD] handleRun error: ${e?.message || e}`);
    await editFollowup(appId, token, { content: "Gagal menghitung damage." });
  }
}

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
    const res = await fetchWithTimeout(
      `${COMPANION_BASE}/api/tracker/candles?${qs}`,
    );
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
      "https://quickchart.io/chart/create",
      10000,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          version: "4",
          backgroundColor: "#0C0D13",
          width: 900,
          height: 360,
          chart: config,
        }),
      },
    );
    if (res.ok) {
      const json: any = await res.json();
      if (typeof json?.url === "string" && json.url.length <= 2000)
        return json.url;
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
    type: "candlestick",
    data: {
      datasets: [
        {
          label: code,
          data,
          color: { up: "#22c55e", down: "#ef4444", unchanged: "#94a3b8" },
        },
      ],
    },
    options: {
      plugins: { legend: { display: false } },
      scales: {
        x: {
          type: "timeseries",
          time: { unit: "hour" },
          ticks: { color: "#94a3b8", maxTicksLimit: 7, font: { size: 9 } },
          grid: { color: "rgba(148,163,184,0.12)" },
        },
        y: {
          ticks: { color: "#94a3b8", font: { size: 9 } },
          grid: { color: "rgba(148,163,184,0.12)" },
        },
      },
    },
  });
}

async function depthChartUrl(
  code: string,
  bid: SideStats,
  ask: SideStats,
): Promise<string | null> {
  const bidLevels = bid.levels.slice(0, 20).reverse();
  const askLevels = ask.levels.slice(0, 20);
  if (bidLevels.length === 0 && askLevels.length === 0) return null;

  const prices = Array.from(
    new Set([
      ...bidLevels.map((l) => l.price),
      ...askLevels.map((l) => l.price),
    ]),
  ).sort((a, b) => a - b);
  const labels = prices.map((p) => fmtPrice(p));

  const bidQty = new Map(bidLevels.map((l) => [l.price, l.qty]));
  const askQty = new Map(askLevels.map((l) => [l.price, l.qty]));
  const bidCum = new Map(bidLevels.map((l) => [l.price, l.depth]));
  const askCum = new Map(askLevels.map((l) => [l.price, l.depth]));

  return quickChartUrl({
    type: "bar",
    data: {
      labels,
      datasets: [
        {
          label: "Bid size",
          data: prices.map((p) => bidQty.get(p) ?? null),
          backgroundColor: "rgba(34,197,94,0.85)",
          barPercentage: 1,
          categoryPercentage: 0.9,
          yAxisID: "y",
        },
        {
          label: "Ask size",
          data: prices.map((p) => askQty.get(p) ?? null),
          backgroundColor: "rgba(239,68,68,0.85)",
          barPercentage: 1,
          categoryPercentage: 0.9,
          yAxisID: "y",
        },
        {
          label: "Bid depth",
          data: prices.map((p) => bidCum.get(p) ?? null),
          type: "line",
          borderColor: "#22c55e",
          backgroundColor: "transparent",
          borderWidth: 2,
          pointRadius: 0,
          spanGaps: true,
          yAxisID: "y1",
        },
        {
          label: "Ask depth",
          data: prices.map((p) => askCum.get(p) ?? null),
          type: "line",
          borderColor: "#ef4444",
          backgroundColor: "transparent",
          borderWidth: 2,
          pointRadius: 0,
          spanGaps: true,
          yAxisID: "y1",
        },
      ],
    },
    options: {
      plugins: {
        title: {
          display: true,
          text: `${code} · depth (bar = size/level, garis = kumulatif)`,
          color: "#e2e8f0",
          font: { size: 11 },
        },
        legend: {
          labels: { color: "#e2e8f0", font: { size: 9 }, boxWidth: 10 },
        },
      },
      scales: {
        x: {
          ticks: { color: "#94a3b8", maxTicksLimit: 14, font: { size: 8 } },
          grid: { display: false },
        },
        y: {
          position: "left",
          title: {
            display: true,
            text: "size",
            color: "#64748b",
            font: { size: 9 },
          },
          ticks: { color: "#94a3b8", font: { size: 8 } },
          grid: { color: "rgba(148,163,184,0.10)" },
        },
        y1: {
          position: "right",
          title: {
            display: true,
            text: "depth",
            color: "#64748b",
            font: { size: 9 },
          },
          ticks: { color: "#94a3b8", font: { size: 8 } },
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
  itemCode?: string;
  type?: string;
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
    const qs = new URLSearchParams({
      itemCode,
      limit: String(limit),
    }).toString();
    const res = await fetchWithTimeout(
      `${COMPANION_BASE}/api/warera/orders?${qs}`,
    );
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

    const mu = String(o?.mu || "").trim();
    const country = String(o?.country || "").trim();
    if (mu) {
      mus.add(mu);
      muQty += qty;
    } else if (country) {
      countries.add(country);
      countryQty += qty;
    } else {
      personal.add(String(o?.user || o?._id || ""));
      personalQty += qty;
    }
  }

  const levels = [...byPrice.entries()]
    .map(([price, e]) => ({ price, qty: e.qty, orders: e.n, depth: 0 }))
    .sort((a, b) => (desc ? b.price - a.price : a.price - b.price));
  let cum = 0;
  for (const l of levels) l.depth = cum += l.qty;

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
  return fmtCompact(v);
}

function formatDepthTable(side: SideStats, isBid: boolean): string {
  const levels = side.levels.slice(0, 10);
  if (levels.length === 0) return "Tidak ada order.";

  return levels
    .map((l) => {
      const total = fmtQtyK(l.price * l.qty);
      const head = `• ${l.price.toFixed(3)} G · ${fmtQtyK(l.qty)} qty · ${l.orders} ord`;
      const tail = isBid
        ? `↳ depth ${fmtQtyK(l.depth)} · total ${total} G`
        : `↳ total ${total} G · depth ${fmtQtyK(l.depth)}`;
      return `${head}\n  ${tail}`;
    })
    .join("\n");
}

async function handleItem(interaction: any, env: Env): Promise<void> {
  const appId = env.DISCORD_APPLICATION_ID;
  const token = interaction.token;

  try {
    const raw = (getOption(interaction, "item") || "").trim();
    console.log(`[DISCORD] /item raw="${raw}"`);
    if (!raw) {
      await editFollowup(appId, token, { content: "Pilih item dulu." });
      return;
    }

    const q = raw.toLowerCase().replace(/\s+/g, "");
    const match = ITEM_CHOICES.find(
      (it) =>
        it.code.toLowerCase() === q ||
        it.name.toLowerCase().replace(/\s+/g, "") === q,
    );
    if (!match) {
      console.log(`[DISCORD] /item no match for "${raw}"`);
      await editFollowup(appId, token, {
        content: `Item \`${raw}\` tidak ada. Pilihan: ${ITEM_CHOICES.map((i) => i.code).join(", ")}`,
      });
      return;
    }

    const [items, candles, orders, flow] = await Promise.all([
      fetchMarketItems(),
      fetchCandles(match.code, "week"),
      fetchOrders(match.code, 100),
      fetchItemFlow(match.code),
    ]);
    const bidSide = buildSideStats(orders.buy, true);
    const askSide = buildSideStats(orders.sell, false);
    const hasDepth = bidSide.levels.length > 0 || askSide.levels.length > 0;
    console.log(
      `[DISCORD] /item ${match.code} items=${items.length} candles=${candles.length} bid=${orders.buy.length} ask=${orders.sell.length} flow=${flow ? 1 : 0}`,
    );
    const item = items.find((it) => String(it.itemCode) === match.code);
    const rows = buildMarketRows(item ? [item] : []);
    const row = rows[0] ?? null;

    const chartCandles = candles.slice(-48); // 48 candle 1H = 48 jam
    const priceUrl =
      chartCandles.length > 0
        ? await priceChartUrl(match.code, chartCandles)
        : null;
    const priceBytes = priceUrl ? await fetchImageBytes(priceUrl) : null;

    let depthBytes: Uint8Array | null = null;
    if (hasDepth) {
      try {
        const total = Math.max(1, bidSide.totalQty + askSide.totalQty);
        const mapLvl = (l: any) => ({
          depth: l.depth,
          size: l.qty,
          price: l.price,
          orders: l.orders,
          total: l.price * l.qty,
        });
        depthBytes = await renderMarketDepthCard(
          {
            itemName: match.name,
            itemCode: match.code,
            bid: {
              total: bidSide.totalQty,
              pct: Math.round((bidSide.totalQty / total) * 100),
              levels: bidSide.levels.slice(0, 20).map(mapLvl),
            },
            ask: {
              total: askSide.totalQty,
              pct: Math.round((askSide.totalQty / total) * 100),
              levels: askSide.levels.slice(0, 20).map(mapLvl),
            },
          },
          COMPANION_BASE,
        );
      } catch (e: any) {
        console.log(`[DISCORD] /item depth card error: ${e?.message || e}`);
      }
    }
    console.log(
      `[DISCORD] /item charts price=${priceBytes?.byteLength ?? 0} depth=${depthBytes?.byteLength ?? 0}`,
    );

    const embeds: any[] = [];
    const files: { bytes: Uint8Array; name: string }[] = [];

    if (priceUrl && (priceBytes || priceUrl.length <= 2000)) {
      embeds.push({
        color: 0x38bdf8,
        title: `${match.name} · Price Chart (48h)`,
        url: `${COMPANION_BASE}/bursa/item/${match.code}`,
        image: { url: priceBytes ? "attachment://price-chart.png" : priceUrl },
        footer: { text: `${chartCandles.length} candle · tf 1h` },
      });
      if (priceBytes)
        files.push({ bytes: priceBytes, name: "price-chart.png" });
    }

    if (row) {
      embeds.push({
        color: 0x0ea5e9,
        title: `${match.name} (${match.code})`,
        url: `${COMPANION_BASE}/bursa/item/${match.code}`,
        fields: [
          { name: "Price", value: `${fmtPrice(row.price)} G`, inline: true },
          { name: "Likuiditas", value: `${row.liquidity}%`, inline: true },
          {
            name: "Spread",
            value:
              row.spreadAbs === null ? "—" : `${fmtPrice(row.spreadAbs)} G`,
            inline: true,
          },
          { name: "24h", value: fmtPct(row.change24h), inline: true },
          { name: "7d", value: fmtPct(row.change7d), inline: true },
          { name: "Volume 24h", value: money(row.volume24h), inline: true },
          {
            name: "Top Bid",
            value: row.topBid ? `${fmtPrice(row.topBid)} G` : "—",
            inline: true,
          },
          {
            name: "Top Ask",
            value: row.topAsk ? `${fmtPrice(row.topAsk)} G` : "—",
            inline: true,
          },
          {
            name: "Kedalaman Book",
            value: `${fmtPrice(row.depthValue)} G`,
            inline: true,
          },
        ],
      });
    }

    if (hasDepth) {
      embeds.push({
        color: 0x0f3c91,
        title: `${match.name} · Market Depth`,
        url: `${COMPANION_BASE}/bursa/item/${match.code}`,
        description: depthBytes
          ? [
              `Bid: ${bidSide.best ? `${fmtPrice(bidSide.best)} G` : "—"} · ${fmtCompact(bidSide.totalQty)} unit`,
              `Ask: ${askSide.best ? `${fmtPrice(askSide.best)} G` : "—"} · ${fmtCompact(askSide.totalQty)} unit`,
            ].join("\n")
          : clip(
              `${formatDepthTable(bidSide, true)}\n${formatDepthTable(askSide, false)}`,
              4096,
            ),
        ...(depthBytes
          ? { image: { url: "attachment://depth-card.png" } }
          : {}),
        footer: { text: "sumber : trustme bro :) · WarEra Companion" },
      });
      if (depthBytes) files.push({ bytes: depthBytes, name: "depth-card.png" });
    }

    let flowContent = "";
    if (flow) {
      flowContent = clip(formatFlowBlock(flow, candles), 1990);
    }
    const payload = {
      ...(flowContent ? { content: flowContent } : {}),
      embeds,
    };

    if (embeds.length === 0 && !flowContent) {
      await editFollowup(appId, token, {
        content: "Data item tidak tersedia.",
      });
      return;
    }

    if (files.length > 0) {
      const result = await editFollowupWithAttachments(
        appId,
        token,
        payload,
        files,
      );
      if (result !== "OK") {
        const fallbackEmbeds = embeds.map((e: any) => {
          const copy = { ...e };
          if (String(copy.image?.url || "").startsWith("attachment://")) {
            if (
              String(copy.image.url).includes("price-chart") &&
              priceUrl &&
              priceUrl.length <= 2000
            ) {
              copy.image = { url: priceUrl };
            } else {
              delete copy.image;
            }
          }
          return copy;
        });
        await editFollowup(appId, token, {
          ...payload,
          embeds: fallbackEmbeds,
        });
      }
    } else {
      await editFollowup(appId, token, payload);
    }
  } catch (e: any) {
    console.log(`[DISCORD] handleItem error: ${e?.message || e}`);
    await editFollowup(appId, token, { content: "Gagal ambil detail item." });
  }
}

// ─── Turnover per item (sumber sama dengan tab Turnover /bursa/item/:code) ──

async function handleTurnover(interaction: any, env: Env): Promise<void> {
  const appId = env.DISCORD_APPLICATION_ID;
  const token = interaction.token;

  try {
    const raw = (getOption(interaction, "item") || "").trim();
    if (!raw) {
      await editFollowup(appId, token, { content: "Pilih item dulu." });
      return;
    }

    const q = raw.toLowerCase().replace(/\s+/g, "");
    const match = ITEM_CHOICES.find(
      (it) =>
        it.code.toLowerCase() === q ||
        it.name.toLowerCase().replace(/\s+/g, "") === q,
    );
    if (!match) {
      await editFollowup(appId, token, {
        content: `Item \`${raw}\` tidak ada. Pilihan: ${ITEM_CHOICES.map((i) => i.code).join(", ")}`,
      });
      return;
    }

    await editFollowup(appId, token, {
      content: `⏳ Sabar Ya Anak Baik **${match.name}** · 24h · otw`,
    });

    // Jalan tengah: coba DB-only dulu (cepat, tanpa egress api2). Pakai
    // hasilnya bila segar (bucket DB <=3 jam) dan ada top list; selain itu
    // fallback compute live dengan timeout panjang di fetchItemTurnover.
    const dbData = await fetchItemTurnover(match.code, "read");
    const dbAsOfMs = dbData?.asOf ? Date.parse(dbData.asOf) : NaN;
    const dbUsable =
      !!dbData &&
      (dbData.totals?.txCount ?? 0) > 0 &&
      (dbData.topBuyers?.length ?? 0) + (dbData.topSellers?.length ?? 0) > 0 &&
      Number.isFinite(dbAsOfMs) &&
      Date.now() - dbAsOfMs <= 3 * 3600 * 1000;
    const data = dbUsable
      ? dbData
      : await fetchItemTurnover(match.code, "compute");
    if (!data) {
      await editFollowup(appId, token, {
        content: `Data turnover **${match.name}** timeout/kosong. Coba lagi sebentar.`,
      });
      return;
    }

    const totals = data.totals ?? ({} as TurnoverData["totals"]);
    const isDbSource = data.source === "db";
    const asOfMs = data.asOf ? Date.parse(data.asOf) : NaN;
    const asOfLabel = Number.isFinite(asOfMs)
      ? new Date(asOfMs).toLocaleString("id-ID", {
          timeZone: "Asia/Jakarta",
          day: "2-digit",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
        })
      : null;
    const sourceLabel = isDbSource
      ? `DB per ${asOfLabel ?? "—"}${data.partial ? "" : " (jam berjalan belum masuk)"}`
      : "live";
    const fullEmbed = {
      color: 0x22c55e,
      title: `${match.name} · Turnover 24 jam`,
      url: `${COMPANION_BASE}/bursa/item/${match.code}`,
      fields: [
        { name: "Volume", value: money(totals.money), inline: true },
        { name: "Quantity", value: compactId(totals.quantity), inline: true },
        { name: "Transaksi", value: nl(totals.txCount), inline: true },
        { name: "Avg Price", value: money(totals.avgPrice), inline: true },
        {
          name: "Buyer / Seller",
          value: `${compactId(totals.uniqueBuyers)} / ${compactId(totals.uniqueSellers)}`,
          inline: true,
        },
        {
          name: "Milik",
          value: data.partial
            ? `Parsial (${data.partialReason ?? "page-cap"})`
            : "Lengkap",
          inline: true,
        },
        {
          name: "Top Buyer",
          value: activityLines(data.topBuyers),
          inline: false,
        },
        {
          name: "Top Seller",
          value: activityLines(data.topSellers),
          inline: false,
        },
      ],
      footer: {
        text: `item=${match.code} · window=${data.windowHours ?? 24}h · scan=${nl(data.scanned ?? 0)} tx · pages=${data.pages ?? 0} · sumber=${sourceLabel}`,
      },
    };

    try {
      const turnoverBytes = await renderTurnoverCard(
        {
          itemName: match.name,
          itemCode: match.code,
          windowHours: data.windowHours ?? 24,
          totals: {
            money: totals.money || 0,
            quantity: totals.quantity || 0,
            txCount: totals.txCount || 0,
            avgPrice: totals.avgPrice || 0,
            uniqueBuyers: totals.uniqueBuyers || 0,
            uniqueSellers: totals.uniqueSellers || 0,
          },
          topBuyers: (data.topBuyers || []).slice(0, 10),
          topSellers: (data.topSellers || []).slice(0, 10),
          partial: !!data.partial,
        },
        COMPANION_BASE,
      );
      const minimalEmbed = {
        color: 0x22c55e,
        title: `${match.name} · Turnover ${data.windowHours ?? 24} jam`,
        url: `${COMPANION_BASE}/bursa/item/${match.code}`,
        footer: {
          text: `${match.code} · ${data.partial ? "parsial" : "lengkap"} · ${sourceLabel} · trustme bro :)`,
        },
      };
      await attachCard(
        appId,
        token,
        { embeds: [minimalEmbed], content: "" },
        turnoverBytes,
      );
    } catch (cardErr) {
      console.log(
        `[DISCORD] turnover card error: ${(cardErr as any)?.message || cardErr}`,
      );
      await editFollowup(appId, token, { embeds: [fullEmbed], content: "" });
    }
  } catch (e: any) {
    console.log(`[DISCORD] handleTurnover error: ${e?.message || e}`);
    await editFollowup(appId, token, { content: "Gagal ambil turnover item." });
  }
}

// ─── Help ─────────────────────────────────────────────────────────────────────

async function handleUsage(interaction: any, env: Env): Promise<void> {
  const appId = env.DISCORD_APPLICATION_ID;
  const token = interaction.token;
  try {
    const item = (getOption(interaction, "item") || "").trim();
    await editFollowup(appId, token, {
      content: `⏳ Mengambil usage ${item ? `**${item}**` : "semua"}...`,
    });

    const qs = new URLSearchParams({
      ...(item ? { item } : {}),
      limit: item ? "7" : "20",
    }).toString();
    const res = await fetchWithTimeout(
      `${COMPANION_BASE}/api/tracker/usage?${qs}`,
      8000,
    );
    if (!res.ok) {
      await editFollowup(appId, token, { content: "Gagal ambil data." });
      return;
    }
    const json: any = await res.json();
    const rows: any[] = Array.isArray(json?.data) ? json.data : [];
    if (rows.length === 0) {
      await editFollowup(appId, token, { content: "Data kosong." });
      return;
    }

    let lines: string[] = [];
    if (item) {
      lines = rows.map(
        (r) => `• ${String(r.date_utc).slice(5)}: ${nl(Number(r.hits))} unit`,
      );
    } else {
      const latest = rows.filter((r) => r.date_utc === rows[0].date_utc);
      lines = latest.map((r) => `• ${r.ammo}: ${nl(Number(r.hits))} unit`);
    }

    await editFollowup(appId, token, {
      embeds: [
        {
          color: 0xf59e0b,
          title: `Pemakaian ${item ? `· ${item}` : "· Hari Ini"}`,
          description: clip(lines.join("\n"), 4096),
          footer: {
            text: item
              ? "7 hari terakhir"
              : `${String(rows[0].date_utc).slice(0, 10)} UTC`,
          },
        },
      ],
      content: "",
    });
  } catch (e: any) {
    console.log(`[DISCORD] handleUsage error: ${e?.message || e}`);
    await editFollowup(appId, token, { content: "Gagal ambil statistik." });
  }
}
function compactNumbers(text: string): string {
  return text.replace(/\d+(\.\d+)?/g, (m) => {
    const n = Number(m);
    return n >= 1_000 ? fmtCompact(n) : m;
  });
}
async function handleSignal(interaction: any, env: Env): Promise<void> {
  const appId = env.DISCORD_APPLICATION_ID;
  const token = interaction.token;
  try {
    const item = (getOption(interaction, "item") || "").trim();
    await editFollowup(appId, token, {
      content: `📊 Mengambil signal ${item ? `**${item}**` : "food+ammo"}...`,
    });

    const qs = new URLSearchParams({
      ...(item ? { item } : {}),
      limit: item ? "1" : "20",
    }).toString();
    const res = await fetchWithTimeout(
      `${COMPANION_BASE}/api/tracker/market-signal?${qs}`,
      8000,
    );
    if (!res.ok) {
      await editFollowup(appId, token, { content: "Gagal ambil data signal." });
      return;
    }
    const json: any = await res.json();
    const rows: any[] = Array.isArray(json?.data) ? json.data : [];
    if (rows.length === 0) {
      await editFollowup(appId, token, { content: "Data signal kosong." });
      return;
    }

    const labels: [RegExp, string][] = [
      [/^vol24h\s+/i, "VOL 24H"],
      [/^war hits\s+/i, "WAR HITS"],
      [/^spread\s+/i, "SPREAD"],
      [/^avg\s+/i, "AVG"],
    ];

    const lines = rows.map((r) => {
      const sig = String(r.signal || "BALANCED");
      const icon = sig.includes("STRONG_BUY")
        ? "🟢🟢"
        : sig.includes("BUY")
          ? "🟢"
          : sig.includes("STRONG_SELL")
            ? "🔴🔴"
            : sig.includes("SELL")
              ? "🔴"
              : "⚪";

      const detail = String(r.reason || "-")
        .split(";")
        .map((part) => {
          const text = part.trim();
          const found = labels.find(([re]) => re.test(text));
          const label = found ? found[1] : "ALASAN";
          const value = found ? text.replace(found[0], "") : text;
          const shown =
            label === "VOL 24H" || label === "WAR HITS"
              ? compactNumbers(value)
              : value;
          return `${label.padEnd(9)}: ${shown}`;
        })
        .join("\n");

      return `${icon} **${r.item_code} · ${sig.replace("_", " ")} (${Number(r.score || 0).toFixed(1)})**\n\`\`\`\n${detail}\n\`\`\``;
    });

    await editFollowup(appId, token, {
      embeds: [
        {
          color: 0x22c55e,
          title: item ? `Market Signal • ${item}` : "Market Signal • Food+Ammo",
          description: clip(lines.join("\n\n"), 4096),
          footer: {
            text: `${String(rows[0].date_utc || "").slice(0, 10)} UTC • updated ${String(rows[0].updated_at || "").slice(11, 19)}Z`,
          },
        },
      ],
      content: "",
    });
  } catch (e: any) {
    console.log(`[DISCORD] handleSignal error: ${e?.message || e}`);
    await editFollowup(appId, token, { content: "Gagal ambil market signal." });
  }
}

function formatBattleLine(r: any, index: number, startAt = 0): string {
  const a = r?.attacker || {};
  const d = r?.defender || {};
  const aFlag = flagEmoji(String(a.code || "").toUpperCase());
  const dFlag = flagEmoji(String(d.code || "").toUpperCase());
  const aWon = Number(a.won) || 0;
  const dWon = Number(d.won) || 0;
  const k = (v: unknown) => fmtCompact(Number(v) || 0);
  const roundDamage: any[] = Array.isArray(r?.roundDamage) ? r.roundDamage : [];
  const aHits = Number(a.hits) || 0;
  const dHits = Number(d.hits) || 0;
  const totalDamage = Number(r?.totalDamage) || 0;
  const region = String(r?.region || "").trim();

  // Judul satu baris, tanpa newline.
  const header = `**${startAt + index + 1}. ${dFlag} ${String(d.name || "-")} vs ${aFlag} ${String(a.name || "-")}** \`${dWon}-${aWon}\``;

  const rows: string[] = [];
  if (region) rows.push(`Region : ${region}`);
  if (totalDamage > 0) rows.push(`Damage : ${k(totalDamage)}`);
  for (const rd of roundDamage) {
    const roundNo = Number(rd?.number) || 0;
    const ra = Number(rd?.attackerDamage) || 0;
    const rdmg = Number(rd?.defenderDamage) || 0;
    if (!roundNo || (ra <= 0 && rdmg <= 0)) continue;
    rows.push(`Ronde ${roundNo}: ${k(rdmg)} / ${k(ra)}`);
  }
  if (aHits > 0 || dHits > 0) rows.push(`Hit    : ${k(dHits)} / ${k(aHits)}`);
  if (rows.length === 0) return header;

  return `${header}\n\`\`\`\n${rows.join("\n")}\n\`\`\``;
}

function battleComponents(offset: number, limit: number, total: number): any[] {
  const buttons: any[] = [];
  if (offset > 0) {
    buttons.push({
      type: 2,
      style: 2,
      label: "◀ Prev",
      custom_id: `btl_${Math.max(0, offset - limit)}_${limit}`,
    });
  }
  if (offset + limit < total) {
    buttons.push({
      type: 2,
      style: 2,
      label: "Next ▶",
      custom_id: `btl_${offset + limit}_${limit}`,
    });
  }
  return buttons.length ? [{ type: 1, components: buttons }] : [];
}

async function sendBattlePage(
  appId: string,
  token: string,
  limit: number,
  offset: number,
): Promise<void> {
  const qs = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  }).toString();
  const res = await fetchWithTimeout(
    `${COMPANION_BASE}/api/tracker/active-battles?${qs}`,
    8000,
  );
  if (!res.ok) {
    await editFollowup(appId, token, { content: "Gagal ambil data battle aktif." });
    return;
  }

  const json: any = await res.json();
  const rows: any[] = Array.isArray(json?.data) ? json.data : [];
  if (rows.length === 0) {
    await editFollowup(appId, token, {
      content: "Tidak ada battle aktif. Cek `era-battle-sync` / cache battle.",
    });
    return;
  }

  const lines = rows.map((r, i) => formatBattleLine(r, i, offset));
  // Potong hanya di batas battle, jangan di tengah code block.
  const shown: string[] = [];
  for (const line of lines) {
    const next = shown.length ? `${shown.join("\n\n")}\n\n${line}` : line;
    if (next.length > 4000) break;
    shown.push(line);
  }
  const total = Number(json?.total) || rows.length;
  const page = Math.floor(offset / limit) + 1;
  const pages = Math.max(1, Math.ceil(total / limit));
  const updated = String(json?.updatedAt || "").slice(11, 16);

  await editFollowup(appId, token, {
    embeds: [{
      color: 0xf59e0b,
      title: "⚔️ War Aktif",
      description: shown.join("\n\n"),
      footer: { text: `Halaman ${page}/${pages} · ${total} battle · diperbarui ${updated} UTC` },
    }],
    components: battleComponents(offset, limit, total),
    content: "",
  });
}

async function handleBattle(interaction: any, env: Env): Promise<void> {
  const appId = env.DISCORD_APPLICATION_ID;
  const token = interaction.token;
  try {
    const requested = getNumberOption(interaction, "limit") ?? 10;
    const limit = Math.min(Math.max(requested, 5), 20);
    await editFollowup(appId, token, { content: `⚔️ Mengambil ${limit} battle aktif...` });
    await sendBattlePage(appId, token, limit, 0);
  } catch (e: any) {
    console.log(`[DISCORD] handleBattle error: ${e?.message || e}`);
    await editFollowup(appId, token, { content: "Gagal ambil data battle aktif." });
  }
}

async function handleHelp(interaction: any, env: Env): Promise<void> {
  const appId = env.DISCORD_APPLICATION_ID;
  const token = interaction.token;

  try {
    const embed = {
      color: 0x8b5cf6,
      title: "Panduan Bot WarEra Companion",
      url: COMPANION_BASE,
      description: "Semua command tersedia lewat slash command di server ini.",
      fields: [
        {
          name: "Umum",
          value:
            "`/profil <user>` — profil dari username, ID, atau link WarEra.\n`/help` — tampilkan panduan ini.",
          inline: false,
        },
        {
          name: "Market",
          value: [
            "`/market +optional[item]` — harga, likuiditas, tren 24h/7d, spread. Kosong = semua item.",
            "`/turnover <item>` — volume 24 jam + top buyer/seller per item.",
            "`/activity [24h|7d]` — top buyer/seller global.",
            "`/top [user|mu|country]` — top damage hari ini (default user).",
            "`/usage [item]` — pemakaian ammo harian (default heavyAmmo).",
            "`/signal [item]` — sinyal market food/ammo terbaru (BUY/SELL/BALANCED).",
            "`/battle [limit]` — battle aktif + damage ronde ini, ada tombol Next/Prev (limit 5-20).",
            "`/item <item>` — grafik candle 48 jam + breakdown transaksi 6 jam + kedalaman market.",
            "`/search <nama> <item>` — pembelian item 30 hari (default personal). Pakai `mu:`, `country:`, `party:` untuk target lain. Contoh: `/search zxz steel`, `/search country:Indonesia steel`.",
            "`/order <user> [item]` — order terbuka + posisi antrian.",
          ].join("\n"),
          inline: false,
        },
        {
          name: "Akun",
          value: [
            "`/tx <user> [durasi]` — FIFO 1–30 hari (default 1, `max` = 30), mulai Personal; tombol untuk MU/negara/partai.",
            "`/profit <user> [mode]` — top profit semua item, sadar limit company skill. mode: auto/buy/internal.",
          ].join("\n"),
          inline: false,
        },
        {
          name: "Strategi",
          value: [
            "`/optimize <user>` — optimasi pabrik & rencana mutasi karyawan.",
            "`/ae level:6` — ranking 20 item dari engine AE level 1–7.",
            "`/combat user…` — optimasi skill + gear.",
            "`/skills user…` — optimasi skill saja, gear tetap.",
            "`/gear user…` — rekomendasi gear saja, skill tetap.",
            "`/run user bonus food` — damage live + total 8 jam.",
          ].join("\n"),
          inline: false,
        },
        {
          name: "Tips",
          value: [
            "Item bisa ditulis pakai kode atau nama. Autocomplete tersedia.",
            "Contoh: `/turnover ammo`, `/market steel`, `/activity 7d`.",
          ].join("\n"),
          inline: false,
        },
      ],
      footer: { text: "Sumber data: Trusme Bruh 😊" },
    };

    await editFollowup(appId, token, { embeds: [embed] });
  } catch (e: any) {
    console.log(`[DISCORD] handleHelp error: ${e?.message || e}`);
    await editFollowup(appId, token, { content: "Gagal menampilkan panduan." });
  }
}

// ─── Admin monitoring (/log, /error, /status) ───────────────────────────────

async function handleAdminCommand(interaction: any, env: Env): Promise<void> {
  const appId = env.DISCORD_APPLICATION_ID;
  const token = interaction.token;

  try {
    const name = String(interaction.data?.name || "");
    const options: any[] = interaction.data?.options ?? [];
    const get = (key: string) => options.find((o) => o.name === key)?.value;

    let content: string;
    if (name === "log") {
      content = await buildLogReport(
        String(get("unit") || "era-web"),
        Number(get("lines") || 20),
      );
    } else if (name === "error") {
      content = await buildErrorReport();
    } else if (name === "progress") {
      content = await buildProgressReport(env as Record<string, any>, String(get("section") || "all"));
    } else {
      content = await buildStatusReport(env as Record<string, any>);
    }

    await editFollowup(appId, token, { content });
  } catch (e: any) {
    console.log(`[DISCORD] handleAdminCommand error: ${e?.message || e}`);
    await editFollowup(appId, token, {
      content: `Gagal mengambil data: ${String(e?.message || e).slice(0, 200)}`,
    });
  }
}

// ─── Order (posisi antrian user) ─────────────────────────────────────────────

function rankSide(
  orders: MarketOrder[],
  desc: boolean,
): Map<string, { pos: number; order: MarketOrder }> {
  const ranked = [...orders].sort(
    (a, b) =>
      (desc
        ? Number(b?.price) - Number(a?.price)
        : Number(a?.price) - Number(b?.price)) ||
      new Date(a?.offerAt || 0).getTime() - new Date(b?.offerAt || 0).getTime(),
  );
  const out = new Map<string, { pos: number; order: MarketOrder }>();
  ranked.forEach((o, i) => {
    const id = String(o?._id || "");
    if (id) out.set(id, { pos: i + 1, order: o });
  });
  return out;
}

function formatOrderLine(posLabel: string, o: MarketOrder): string {
  const qty = fmtQtyK(Number(o?.quantity) || 0);
  const price = fmtPrice(Number(o?.price) || 0);
  const mu = String(o?.mu || "").trim();
  const country = String(o?.country || "").trim();
  const tag = mu ? "🛡 MU" : country ? "🏳 Country" : "";
  return `${posLabel} @${price} · ${qty}${tag ? ` · ${tag}` : ""}`;
}

const TX_MODES: { key: LedgerEntityMode; label: string }[] = [
  { key: "personal", label: "Personal" },
  { key: "mu", label: "MU" },
  { key: "country", label: "Country" },
  { key: "party", label: "Party" },
];

function parseTxDuration(raw: unknown): number | null {
  const value = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (!value) return 1;
  if (value === "max") return 30;
  if (!/^\d+$/.test(value)) return null;
  const days = Number(value);
  return Number.isInteger(days) && days >= 1 && days <= 30 ? days : null;
}

function txComponents(
  userId: string,
  active: LedgerEntityMode | null,
  days: number,
) {
  return [
    {
      type: 1,
      components: TX_MODES.map((m) => ({
        type: 2,
        style: active === m.key ? 3 : 2,
        label: m.label,
        custom_id: `tx_${m.key}_${userId}_${days}`,
      })),
    },
  ];
}

const fmtGold = (n: number): string => {
  const v = fmtCompact(n);
  return v === "—" ? "0" : v;
};

// Histori lebih panjang dari window tampilan: dipakai untuk cost basis FIFO.
const TX_LOOKBACK_DAYS = 60;

async function fetchWareraTxs(userId: string): Promise<any[]> {
  const all: any[] = [];
  let cursor: string | null = null;
  const seen = new Set<string>();
  for (let page = 0; page < 12; page++) {
    const params: Record<string, string> = { userId, limit: "100" };
    if (cursor) params.cursor = cursor;
    const qs = new URLSearchParams(params).toString();
    const res = await fetchWithTimeout(
      `${COMPANION_BASE}/api/players/transaction.getPaginatedTransactions?${qs}`,
      15000,
    );
    if (!res.ok) break;
    const json: any = await res.json();
    const d = json?.result?.data;
    const items: any[] = Array.isArray(d)
      ? d
      : Array.isArray(d?.items)
        ? d.items
        : [];
    if (items.length === 0) break;

    let added = 0;
    for (const it of items) {
      const id = String(it?._id || it?.id || "");
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      all.push(it);
      added++;
    }

    const next = d?.nextCursor || d?.cursor || null;
    if (!next || added === 0) break;
    cursor = String(next);

    // Cukup histori untuk cost basis FIFO — hentikan bila sudah > lookback.
    const oldest = items[items.length - 1]?.createdAt;
    if (
      oldest &&
      Date.now() - new Date(oldest).getTime() > TX_LOOKBACK_DAYS * 86400000
    )
      break;
  }
  return all;
}

async function fetchAccountTxs(userId: string): Promise<any[]> {
  try {
    const from = new Date(Date.now() - TX_LOOKBACK_DAYS * 86400000)
      .toISOString()
      .slice(0, 10);
    const qs = new URLSearchParams({ userId, from, limit: "20000" }).toString();
    const res = await fetchWithTimeout(
      `${COMPANION_BASE}/api/tracker/account-txs?${qs}`,
      15000,
    );
    if (res.ok) {
      const json: any = await res.json();
      const txs = Array.isArray(json?.data?.txs) ? json.data.txs : [];
      if (txs.length > 0) return txs;
    }
  } catch (e) {
    console.log(
      `[DISCORD] fetchAccountTxs (db) error: ${(e as any)?.message || e}`,
    );
  }
  // Fallback: Database kosong → ambil langsung dari WarEra (paginated).
  try {
    const txs = await fetchWareraTxs(userId);
    console.log(`[DISCORD] fetchAccountTxs fallback warera=${txs.length}`);
    return txs;
  } catch (e) {
    console.log(
      `[DISCORD] fetchAccountTxs (warera) error: ${(e as any)?.message || e}`,
    );
    return [];
  }
}

async function sendTxResult(
  appId: string,
  token: string,
  userId: string,
  mode: LedgerEntityMode,
  days: number,
): Promise<void> {
  await editFollowup(appId, token, {
    content: `⏳ Sabar ya anak Baik **${mode}** · ${days} hari...`,
  });
  const txs = await fetchAccountTxs(userId);
  const cutoff = Date.now() - days * 86400000;
  const ledger = calculateLedger(txs, userId, mode, cutoff, ["trading"]);

  const topProfit =
    ledger.items
      .filter((i) => i.profit > 0)
      .sort((a, b) => b.profit - a.profit)[0] || null;
  const topLosing =
    ledger.items
      .filter((i) => i.profit < 0)
      .sort((a, b) => a.profit - b.profit)[0] || null;

  const inventoryLine = (i: InventoryItem): string =>
    `• ${itemName(i.itemCode)} — ${fmtGold(i.totalCost)} G\n` +
    `  ↳ ${fmtGold(i.qty)} qty × ${fmtGold(i.avgCost)} G`;

  const inventoryValue =
    ledger.inventoryItems.length === 0
      ? "Tidak ada sisa stok\nTotal: 0 G"
      : [
          ...ledger.inventoryItems.slice(0, 8).map(inventoryLine),
          ledger.inventoryItems.length > 8
            ? `+${ledger.inventoryItems.length - 8} item lain`
            : "",
          `Total: ${fmtGold(ledger.totalInvested)} G`,
        ]
          .filter(Boolean)
          .join("\n");

  const dateRange =
    ledger.firstAt && ledger.lastAt
      ? `${new Date(ledger.firstAt).toLocaleDateString("id-ID", { day: "2-digit", month: "short" })} → ${new Date(ledger.lastAt).toLocaleDateString("id-ID", { day: "2-digit", month: "short" })}`
      : "—";
  const modeLabel = TX_MODES.find((m) => m.key === mode)?.label || mode;
  const inPeriodRows = ledger.rows.filter((r: any) => r.inPeriod);
  const durationLabel = days === 1 ? "1 hari" : `${days} hari`;
  const winRate =
    ledger.closedTrades > 0
      ? (ledger.winTrades / ledger.closedTrades) * 100
      : 0;
  const netProfit = ledger.totalRealizedProfit;
  const netProfitText = `${netProfit >= 0 ? "+" : "−"}${fmtGold(Math.abs(netProfit))} G`;

  const topProfitText = topProfit
    ? `${itemName(topProfit.itemCode)} · +${fmtGold(topProfit.profit)} G`
    : "—";
  const topLosingText = topLosing
    ? `${itemName(topLosing.itemCode)} · ${topLosing.profit >= 0 ? "+" : "−"}${fmtGold(Math.abs(topLosing.profit))} G`
    : "—";

  const description = [
    `Periode: ${durationLabel}`,
    `transaksi pertama ${dateRange}`,
    "",
    `Win rate: ${winRate.toFixed(0)}% (${ledger.winTrades}/${ledger.closedTrades})`,
    `Net profit: ${netProfitText}`,
    `Closed trade: ${ledger.closedTrades}`,
    "",
    `Top profit: ${topProfitText}`,
    `Top losing: ${topLosingText}`,
    "",
    "Sisa inventaris",
    inventoryValue,
  ].join("\n");

  const embed = {
    color:
      mode === "country"
        ? 0x38bdf8
        : mode === "mu"
          ? 0xa78bfa
          : mode === "party"
            ? 0xf59e0b
            : 0x22c55e,
    title: `Transaksi ${modeLabel}`,
    url: `${COMPANION_BASE}/saya/transaksi`,
    description:
      inPeriodRows.length === 0 &&
      ledger.closedTrades === 0 &&
      ledger.inventoryItems.length === 0
        ? `Periode: ${durationLabel}\ntransaksi pertama ${dateRange}\n\nTidak ada transaksi trading dalam periode ini.`
        : description,
    footer: { text: `User ${userId} · FIFO lot · trading saja` },
  };

  const components = txComponents(userId, mode, days);
  try {
    const bytes = await renderTxCard(
      {
        modeLabel,
        durationLabel,
        dateRange,
        closedTrades: ledger.closedTrades,
        winTrades: ledger.winTrades,
        lossTrades: ledger.lossTrades,
        breakevenTrades: ledger.breakevenTrades,
        winRate,
        totalRealizedProfit: ledger.totalRealizedProfit,
        totalInvested: ledger.totalInvested,
        topProfit: topProfit
          ? { name: itemName(topProfit.itemCode), profit: topProfit.profit }
          : null,
        topLosing: topLosing
          ? { name: itemName(topLosing.itemCode), profit: topLosing.profit }
          : null,
        inventory: ledger.inventoryItems.map((i) => ({
          name: itemName(i.itemCode),
          qty: i.qty,
          avgCost: i.avgCost,
          totalCost: i.totalCost,
        })),
      },
      COMPANION_BASE,
    );
    const minimalEmbed = {
      color: embed.color,
      title: embed.title,
      url: embed.url,
      footer: embed.footer,
    };
    await attachCard(
      appId,
      token,
      { content: "", embeds: [minimalEmbed], components },
      bytes,
    );
  } catch (cardErr) {
    console.log(
      `[DISCORD] tx card error: ${(cardErr as any)?.message || cardErr}`,
    );
    await editFollowup(appId, token, {
      content: "",
      embeds: [embed],
      components,
    });
  }
}

async function handleTx(interaction: any, env: Env): Promise<void> {
  const appId = env.DISCORD_APPLICATION_ID;
  const token = interaction.token;

  try {
    const rawUser = (getOption(interaction, "user") || "").trim();
    if (!rawUser) {
      await editFollowup(appId, token, {
        content: "Isi username, ID, atau link WarEra.",
      });
      return;
    }
    // Discord kadang mengirim value opsi sebagai number walaupun tipenya STRING.
    const rawDuration = (interaction?.data?.options ?? []).find(
      (o: any) => o?.name === "durasi",
    )?.value;
    const days = parseTxDuration(rawDuration);
    console.log(
      `[DISCORD] tx duration raw=${JSON.stringify(rawDuration)} parsed=${days}`,
    );
    if (days === null) {
      await editFollowup(appId, token, {
        content: "Durasi harus 1–30 hari atau 'max'.",
      });
      return;
    }
    const userId = await resolveUserId(rawUser);
    if (!userId) {
      await editFollowup(appId, token, {
        content: `User \`${rawUser}\` tidak ditemukan.`,
      });
      return;
    }

    await sendTxResult(appId, token, userId, "personal", days);
  } catch (e: any) {
    console.log(`[DISCORD] handleTx error: ${e?.message || e}`);
    await editFollowup(appId, token, {
      content: "Gagal hitung FIFO transaksi.",
    });
  }
}

// Handler component click (button entity)
async function handleComponent(interaction: any, env: Env): Promise<void> {
  const appId = env.DISCORD_APPLICATION_ID;
  const token = interaction.token;
  const customId = String(interaction.data?.custom_id || "");
  const parts = customId.split("_");
  if (
    parts[0] === "opt" &&
    parts[1] === "all" &&
    parts.length === 3 &&
    /^[a-f0-9]{24}$/i.test(parts[2])
  ) {
    await handleOptimizeAll(appId, token, parts[2]);
    return;
  }
  if (
    parts[0] === "cob" &&
    parts.length >= 4 &&
    /^[a-f0-9]{24}$/i.test(parts[1])
  ) {
    const rateX1000 = Number(parts[2]);
    const requestedIndex = Number(parts[3]);
    if (!Number.isFinite(rateX1000) || !Number.isFinite(requestedIndex)) return;
    const scope = (
      ["both", "skills", "gear"].includes(parts[4]) ? parts[4] : "both"
    ) as "both" | "skills" | "gear";
    const rawPreset = parts[5] || "auto";
    const preset = (
      ["auto", "current", "rare", "epic", "legendary", "mythic"].includes(
        rawPreset,
      )
        ? rawPreset
        : "auto"
    ) as "auto" | "current" | "rare" | "epic" | "legendary" | "mythic";
    const parsedBonus = Number(parts[6]);
    const bonus = Number.isFinite(parsedBonus)
      ? Math.min(95, Math.max(0, parsedBonus))
      : 75;
    try {
      const userId = parts[1].toLowerCase();
      const rate = rateX1000 / COMBAT_RATE_SCALE;
      const data = await buildCombatCandidateList(
        COMPANION_BASE,
        userId,
        rate,
        rateX1000 === 0,
        scope,
        preset,
        bonus,
      );
      if (!data || data.builds.length === 0 || data.selection.mode !== "all") {
        await editFollowup(appId, token, {
          content: "Data build combat sudah tidak tersedia.",
        });
        return;
      }
      const index = Math.max(
        0,
        Math.min(data.builds.length - 1, Math.round(requestedIndex)),
      );
      await editCombatPage(appId, token, data, index, rateX1000);
    } catch (e: any) {
      if (e instanceof CombatBlockedError) {
        await editFollowup(appId, token, { content: e.message });
        return;
      }
      console.log(`[DISCORD] handleComponent combat error: ${e?.message || e}`);
      await editFollowup(appId, token, {
        content: "Gagal memuat halaman build combat.",
      });
    }
    return;
  }
  if (
    parts[0] === "search" &&
    parts.length === 5 &&
    /^[a-f0-9]{24}$/i.test(parts[2])
  ) {
    const type = parts[1] as PurchaseEntityType;
    if (!["user", "mu", "country", "party"].includes(type)) return;
    const id = parts[2].toLowerCase();
    try {
      const resolved = await resolveSearchTargets(id).catch(() => []);
      const label =
        resolved.find((t) => t.type === type && t.id === id)?.label ??
        `\`${id.slice(0, 8)}…\``;
      await sendSearchResult(
        appId,
        token,
        { type, id, label },
        parts[3],
        Math.max(0, Number(parts[4]) || 0),
        env,
        true,
      );
    } catch (e: any) {
      console.log(`[DISCORD] handleComponent search error: ${e?.message || e}`);
      await editFollowup(appId, token, {
        content: "Gagal lanjut halaman transaksi.",
      });
    }
    return;
  }
  if (parts[0] === "btl" && parts.length === 3) {
    const offset = Math.max(0, Number(parts[1]) || 0);
    const limit = Math.min(Math.max(Number(parts[2]) || 10, 5), 20);
    try {
      await sendBattlePage(appId, token, limit, offset);
    } catch (e: any) {
      console.log(`[DISCORD] handleComponent battle error: ${e?.message || e}`);
      await editFollowup(appId, token, {
        content: "Gagal memuat halaman battle aktif.",
      });
    }
    return;
  }
  if (parts[0] !== "tx" || parts.length < 3) return;

  const mode = parts[1] as LedgerEntityMode;
  const userId = parts[2];
  const days = parseTxDuration(parts[3]) ?? 1;

  try {
    await sendTxResult(appId, token, userId, mode, days);
  } catch (e: any) {
    console.log(`[DISCORD] handleComponent error: ${e?.message || e}`);
    await editFollowup(appId, token, {
      content: "Gagal hitung FIFO transaksi.",
      components: txComponents(userId, mode, days),
    });
  }
}

const ORDER_BOOK_DEPTH = 100;
const MAX_ORDER_ITEMS = 8;
const MAX_ORDER_LINES_PER_SIDE = 10;

interface OwnerOrderGroup {
  buys: MarketOrder[];
  sells: MarketOrder[];
}

interface BookRanks {
  buy: Map<string, { pos: number; order: MarketOrder }>;
  sell: Map<string, { pos: number; order: MarketOrder }>;
  buyCount: number;
  sellCount: number;
  available: boolean;
}

async function fetchBookRanks(itemCode: string): Promise<BookRanks> {
  const data = await callProcedure<any>("tradingOrder.getTopOrders", {
    itemCode,
    limit: String(ORDER_BOOK_DEPTH),
  });
  const buy = Array.isArray(data?.buyOrders)
    ? (data.buyOrders as MarketOrder[])
    : [];
  const sell = Array.isArray(data?.sellOrders)
    ? (data.sellOrders as MarketOrder[])
    : [];
  return {
    buy: rankSide(buy, true),
    sell: rankSide(sell, false),
    buyCount: buy.length,
    sellCount: sell.length,
    available: !!data,
  };
}

function sumOrderQty(orders: MarketOrder[]): number {
  return orders.reduce((s, o) => s + (Number(o?.quantity) || 0), 0);
}

function clipField(value: string, max = 950): string {
  return value.length > max ? `${value.slice(0, max - 12)}\n…` : value;
}

function ownerOrderLines(
  orders: MarketOrder[],
  book: BookRanks | undefined,
  side: "buy" | "sell",
): string[] {
  const ranks = side === "buy" ? book?.buy : book?.sell;
  const depth = side === "buy" ? (book?.buyCount ?? 0) : (book?.sellCount ?? 0);
  return orders.map((o) => {
    const hit = ranks?.get(String(o?._id || ""));
    if (hit) return formatOrderLine(`#${hit.pos}/${ORDER_BOOK_DEPTH}`, o);
    const label =
      !book || !book.available || depth < ORDER_BOOK_DEPTH ? "#?" : "#>100";
    return formatOrderLine(label, o);
  });
}

function buildOwnerOrderField(
  group: OwnerOrderGroup,
  book: BookRanks | undefined,
): string {
  const parts: string[] = [];
  const buys = ownerOrderLines(group.buys, book, "buy");
  const sells = ownerOrderLines(group.sells, book, "sell");

  if (buys.length > 0) {
    const extra = buys.length - MAX_ORDER_LINES_PER_SIDE;
    parts.push(
      `**Beli** · ${buys.length} order · ${fmtQtyK(sumOrderQty(group.buys))}\n` +
        buys.slice(0, MAX_ORDER_LINES_PER_SIDE).join("\n") +
        (extra > 0 ? `\n_…${extra} bid lagi_` : ""),
    );
  }
  if (sells.length > 0) {
    const extra = sells.length - MAX_ORDER_LINES_PER_SIDE;
    parts.push(
      `**Jual** · ${sells.length} order · ${fmtQtyK(sumOrderQty(group.sells))}\n` +
        sells.slice(0, MAX_ORDER_LINES_PER_SIDE).join("\n") +
        (extra > 0 ? `\n_…${extra} ask lagi_` : ""),
    );
  }

  return clipField(parts.join("\n\n") || "—");
}

async function handleOrder(interaction: any, env: Env): Promise<void> {
  const appId = env.DISCORD_APPLICATION_ID;
  const token = interaction.token;

  try {
    const rawItem = (getOption(interaction, "item") || "").trim();
    const rawUser = (getOption(interaction, "user") || "").trim();
    if (!rawUser) {
      await editFollowup(appId, token, {
        content: "Isi username/ID yang ordermu mau dicari.",
      });
      return;
    }

    const q = rawItem.toLowerCase().replace(/\s+/g, "");
    const match = rawItem
      ? ITEM_CHOICES.find(
          (it) =>
            it.code.toLowerCase() === q ||
            it.name.toLowerCase().replace(/\s+/g, "") === q,
        )
      : null;
    if (rawItem && !match) {
      await editFollowup(appId, token, {
        content: `Item \`${rawItem}\` tidak ada.`,
      });
      return;
    }

    const userId = await resolveUserId(rawUser);
    if (!userId) {
      await editFollowup(appId, token, {
        content: `User \`${rawUser}\` tidak ditemukan.`,
      });
      return;
    }

    await editFollowup(appId, token, {
      content: `⏳ Sabar Ya anak Baik **${rawUser}**sedang disiapkan...`,
    });
    const [owner, profile] = await Promise.all([
      callProcedure<any>("tradingOrder.getPublicOrdersByOwner", { userId }),
      callProcedure<WareraProfile>("user.getUserById", { userId }),
    ]);
    if (!owner) {
      await editFollowup(appId, token, { content: "Gagal ambil data order." });
      return;
    }

    const rawBuys = Array.isArray(owner.buyOrders)
      ? (owner.buyOrders as MarketOrder[])
      : [];
    const rawSells = Array.isArray(owner.sellOrders)
      ? (owner.sellOrders as MarketOrder[])
      : [];

    const byItem = new Map<string, OwnerOrderGroup>();
    const addOrder = (o: MarketOrder, side: "buys" | "sells") => {
      const code = String(o?.itemCode || "").trim();
      if (!code || (match && code !== match.code)) return;
      let group = byItem.get(code);
      if (!group) {
        group = { buys: [], sells: [] };
        byItem.set(code, group);
      }
      group[side].push(o);
    };
    rawBuys.forEach((o) => addOrder(o, "buys"));
    rawSells.forEach((o) => addOrder(o, "sells"));

    const allItems = [...byItem.entries()]
      .map(([code, group]) => ({
        code,
        ...group,
        count: group.buys.length + group.sells.length,
      }))
      .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
    const items = allItems.slice(0, MAX_ORDER_ITEMS);
    const hiddenItems = allItems.length - items.length;

    const books = new Map<string, BookRanks>();
    await Promise.all(
      items.map(async (it) => {
        books.set(it.code, await fetchBookRanks(it.code));
      }),
    );

    const totalBuys = allItems.reduce((s, it) => s + it.buys.length, 0);
    const totalSells = allItems.reduce((s, it) => s + it.sells.length, 0);

    const affiliation: string[] = [];
    if (profile?.mu) affiliation.push("⚔ MU");
    if (profile?.party) affiliation.push("🏛 Partai");
    if (profile?.country)
      affiliation.push(`🏳 ${profile.country.slice(0, 6)}…`);

    const fields: { name: string; value: string; inline: boolean }[] =
      items.map((it) => ({
        name: `${itemName(it.code)} · ${it.code}`,
        value: buildOwnerOrderField(it, books.get(it.code)),
        inline: false,
      }));
    if (hiddenItems > 0) {
      fields.push({
        name: "Lainnya",
        value: `_${hiddenItems} item tidak ditampilkan (maks ${MAX_ORDER_ITEMS})._`,
        inline: false,
      });
    }
    if (affiliation.length > 0) {
      fields.push({
        name: "Afiliasi",
        value: affiliation.join(" · "),
        inline: false,
      });
    }

    const oneBook = match ? books.get(match.code) : undefined;
    const footer = match
      ? `Format #urutan/${ORDER_BOOK_DEPTH} · ${oneBook?.buyCount ?? 0} bid / ${oneBook?.sellCount ?? 0} ask di book`
      : `Format #urutan/${ORDER_BOOK_DEPTH} per item · tak ketemu = #>100`;

    const embed = {
      color: 0x38bdf8,
      title: `${match ? `${match.name} · ` : ""}Order ${profile?.username || rawUser}`,
      url: `${COMPANION_BASE}/bursa/item${match ? `/${match.code}` : ""}`,
      description:
        totalBuys + totalSells === 0
          ? match
            ? `Tidak ada order ${match.name}.`
            : "Tidak ada order terbuka."
          : `${totalBuys + totalSells} order aktif · ${totalBuys} bid / ${totalSells} ask · ${allItems.length} item`,
      fields,
      footer: { text: footer },
    };

    try {
      const orderItems = items.map((it) => {
        const book = books.get(it.code);
        return {
          code: it.code,
          name: itemName(it.code),
          buys: ownerOrderLines(it.buys, book, "buy"),
          sells: ownerOrderLines(it.sells, book, "sell"),
          buyCount: it.buys.length,
          sellCount: it.sells.length,
        };
      });
      const bytes = await renderOrderCard(
        {
          username: String(profile?.username || rawUser),
          subtitle: match
            ? `${match.code} · ${match.name} · ${totalBuys + totalSells} order aktif`
            : `${allItems.length} item · ${totalBuys} bid / ${totalSells} ask`,
          totalBuys,
          totalSells,
          itemCount: allItems.length,
          items: orderItems,
        },
        COMPANION_BASE,
      );
      await attachCard(
        appId,
        token,
        {
          content: "",
          embeds: [
            {
              color: embed.color,
              title: embed.title,
              url: embed.url,
              footer: embed.footer,
            },
          ],
        },
        bytes,
      );
    } catch (cardErr) {
      console.log(
        `[DISCORD] order card error: ${(cardErr as any)?.message || cardErr}`,
      );
      await editFollowup(appId, token, { content: "", embeds: [embed] });
    }
  } catch (e: any) {
    console.log(`[DISCORD] handleOrder error: ${e?.message || e}`);
    await editFollowup(appId, token, { content: "Gagal ambil data order." });
  }
}

async function handleProfil(interaction: any, env: Env): Promise<void> {
  const appId = env.DISCORD_APPLICATION_ID;
  const token = interaction.token;

  try {
    const raw =
      getOption(interaction, "username") ?? getOption(interaction, "user");
    if (!raw || !raw.trim()) {
      await editFollowup(appId, token, {
        content: "Isi username, ID, atau link WarEra.",
      });
      return;
    }

    const userId = await resolveUserId(raw);
    if (!userId) {
      await editFollowup(appId, token, {
        content: `User \`${raw.trim()}\` tidak ditemukan.`,
      });
      return;
    }

    await editFollowup(appId, token, {
      content: `⏳ Sabar Ya Anak Baik **${raw.trim()}**sedang disiapkan...`,
    });

    const profile = await callProcedure<WareraProfile>("user.getUserById", {
      userId,
    });
    if (!profile || !profile._id) {
      await editFollowup(appId, token, { content: "Profil tidak ditemukan." });
      return;
    }

    const [country, mu, party, damageToday] = await Promise.all([
      profile.country
        ? callProcedure<CountryInfo>("country.getCountryById", {
            countryId: profile.country,
          })
        : Promise.resolve(null),
      profile.mu
        ? callProcedure<MuInfo>("mu.getById", { muId: profile.mu })
        : Promise.resolve(null),
      profile.party
        ? callProcedure<PartyInfo>("party.getById", { partyId: profile.party })
        : Promise.resolve(null),
      fetchDamageToday(profile._id),
    ]);

    // Delta pakai angka "hidup": stats.damagesCount & stats.wealth.total.
    // Ranking tetap dipakai untuk posisi global (update-nya harian).
    const current = {
      damages: Number(
        profile.stats?.damagesCount ??
          profile.rankings?.userDamages?.value ??
          0,
      ),
      wealth: Number(
        profile.stats?.wealth?.total ??
          profile.rankings?.userWealth?.value ??
          0,
      ),
      weeklyDamages: Number(profile.rankings?.weeklyUserDamages?.value ?? 0),
      rankDamages: Number(profile.rankings?.userDamages?.rank ?? 0),
      rankWealth: Number(profile.rankings?.userWealth?.rank ?? 0),
      rankWeeklyDamages: Number(profile.rankings?.weeklyUserDamages?.rank ?? 0),
    };

    const today = utcToday();
    const baseline = await getLatestBaseline(env, profile._id, today);
    const delta = computeDelta(current, baseline, today);
    await upsertToday(env, profile._id, today, current);

    const rankInfo = getMilitaryRankByLevel(Number(profile.militaryRank) || 0);
    const [rankDamageTrend, rankWealthTrend, rankWeeklyTrend] =
      await Promise.all([
        rankTrend(profile._id, "userDamages", Number(current.rankDamages) || 0),
        rankTrend(profile._id, "userWealth", Number(current.rankWealth) || 0),
        rankTrend(
          profile._id,
          "weeklyUserDamages",
          Number(current.rankWeeklyDamages) || 0,
        ),
      ]);
    const rankArrows = {
      damages: rankDamageTrend,
      wealth: rankWealthTrend,
      weeklyDamages: rankWeeklyTrend,
    };
    const fullEmbed = buildEmbed(
      profile,
      country,
      mu,
      party,
      delta,
      baseline?.snapshot_date ?? null,
      damageToday,
    );

    try {
      const result = await profileCardBytes(
        profile,
        rankInfo,
        country,
        mu,
        party,
        current,
        delta,
        baseline?.snapshot_date ?? null,
        damageToday,
        rankArrows,
      );
      if (result.bytes && result.bytes.length) {
        const minimalEmbed = {
          color: fullEmbed.color,
          title: fullEmbed.title,
          url: fullEmbed.url,
          footer: fullEmbed.footer,
          image: { url: "attachment://profile-card.png" },
        };
        await editFollowupWithAttachment(
          appId,
          token,
          { content: "", embeds: [minimalEmbed] },
          result.bytes,
        );
      } else {
        console.log(`[DISCORD] card skip: ${result.error || "gambar kosong"}`);
        await editFollowup(appId, token, { content: "", embeds: [fullEmbed] });
      }
    } catch (cardErr) {
      console.log(`[DISCORD] background card gen error: ${cardErr}`);
      await editFollowup(appId, token, { content: "", embeds: [fullEmbed] });
    }
  } catch (e: any) {
    console.log(`[DISCORD] handleProfil error: ${e?.message || e}`);
    await editFollowup(appId, token, { content: "Gagal ambil data profil." });
  }
}

// ─── Search pembelian 30 hari ────────────────────────────────────────────────

const MONTH_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "Mei",
  "Jun",
  "Jul",
  "Agu",
  "Sep",
  "Okt",
  "Nov",
  "Des",
];
const MAX_SEARCH_TARGETS = 5;
const MAX_SEARCH_ROWS = 5;

interface PurchasePriceGroup {
  price: number;
  qty: number;
  money: number;
  firstAt: number;
  lastAt: number;
  count: number;
}

// Gabungkan pembelian yang harganya sama. Key memakai format tampilan 3 desimal
// supaya dua harga yang terlihat sama tidak muncul sebagai baris terpisah.
function groupPurchasesByPrice(txs: Purchase[]): PurchasePriceGroup[] {
  const groups = new Map<string, PurchasePriceGroup>();
  for (const tx of txs) {
    const qty = Number(tx.quantity) || 0;
    const money = Number(tx.money) || 0;
    const unitPrice = Number(tx.unitPrice) || (qty > 0 ? money / qty : 0);
    const key = Number.isFinite(unitPrice) ? fmtPriceUnit(unitPrice) : "0.000";
    const at = Number(tx.at) || 0;

    let group = groups.get(key);
    if (!group) {
      group = {
        price: Number(key),
        qty: 0,
        money: 0,
        firstAt: at,
        lastAt: at,
        count: 0,
      };
      groups.set(key, group);
    }
    group.qty += qty;
    group.money += money;
    group.count += 1;
    if (at && (!group.firstAt || at < group.firstAt)) group.firstAt = at;
    if (at > group.lastAt) group.lastAt = at;
  }

  return [...groups.values()].sort(
    (a, b) => b.lastAt - a.lastAt || b.price - a.price,
  );
}

function normalizeSearchText(value: string): string {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function resolveItemCode(raw: string): string | null {
  const needle = normalizeSearchText(raw);
  if (!needle) return null;
  const exact = ITEM_CHOICES.find(
    (it) =>
      normalizeSearchText(it.code) === needle ||
      normalizeSearchText(it.name) === needle,
  );
  if (exact) return exact.code;
  // "case" → "case1": ambil kandidat pertama sesuai urutan ITEM_CHOICES.
  const prefix = ITEM_CHOICES.find(
    (it) =>
      normalizeSearchText(it.code).startsWith(needle) ||
      normalizeSearchText(it.name).startsWith(needle),
  );
  return prefix?.code ?? null;
}

type SearchTargetType = "user" | "mu" | "country" | "party";

function parseSearchQuery(raw: string): {
  name: string;
  itemCode: string;
  itemLabel: string;
  targetType: SearchTargetType;
} | null {
  const parts = raw.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return null;
  // Coba suffix terpanjang dulu supaya "cooked fish" tidak kebaca "fish".
  for (let take = Math.min(2, parts.length - 1); take >= 1; take--) {
    const itemRaw = parts.slice(parts.length - take).join(" ");
    const itemCode = resolveItemCode(itemRaw);
    if (!itemCode) continue;
    let name = parts
      .slice(0, parts.length - take)
      .join(" ")
      .trim();
    let targetType: SearchTargetType = "user";
    const m = name.match(/^(mu|country|negara|party|partai)\s*:\s*(.+)$/i);
    if (m) {
      const prefix = m[1].toLowerCase();
      targetType =
        prefix === "mu"
          ? "mu"
          : prefix === "country" || prefix === "negara"
            ? "country"
            : "party";
      name = m[2].trim();
    }
    if (!name) return null;
    return {
      name,
      itemCode,
      itemLabel: `${itemName(itemCode)} (${itemCode})`,
      targetType,
    };
  }
  return null;
}

async function resolveSearchTargets(
  rawName: string,
  targetType: SearchTargetType = "user",
): Promise<PurchaseSearchTarget[]> {
  const name = rawName.trim();
  const isId = /^[a-f0-9]{24}$/i.test(name);
  const needle = normalizeSearchText(name);

  const wantUser = targetType === "user";
  const wantMu = targetType === "mu";
  const wantCountry = targetType === "country";
  const wantParty = targetType === "party";

  const [search, countries] = await Promise.all([
    wantUser || wantMu
      ? callProcedure<{ userIds?: string[]; muIds?: string[] }>(
          "search.searchAnything",
          {
            searchText: name,
          },
        ).catch(() => null)
      : Promise.resolve(null),
    wantCountry
      ? callProcedure<CountryInfo[]>("country.getAllCountries", {}).catch(
          () => null,
        )
      : Promise.resolve(null),
  ]);

  const userIds = wantUser
    ? isId
      ? [name]
      : (search?.userIds ?? []).map(String)
    : [];
  const muIds = wantMu
    ? isId
      ? [name]
      : (search?.muIds ?? []).map(String)
    : [];

  const [userInfos, muInfos, partyInfo] = await Promise.all([
    wantUser
      ? Promise.all(
          userIds.slice(0, 5).map((id) =>
            callProcedure<WareraProfile>("user.getUserLite", {
              userId: id,
            }).catch(() => null),
          ),
        )
      : Promise.resolve([]),
    wantMu
      ? Promise.all(
          muIds
            .slice(0, 3)
            .map((id) =>
              callProcedure<MuInfo>("mu.getById", { muId: id }).catch(
                () => null,
              ),
            ),
        )
      : Promise.resolve([]),
    wantParty && isId
      ? callProcedure<PartyInfo>("party.getById", { partyId: name }).catch(
          () => null,
        )
      : Promise.resolve(null),
  ]);

  const targets: PurchaseSearchTarget[] = [];

  for (let i = 0; i < userIds.length && i < userInfos.length; i++) {
    const id = userIds[i].toLowerCase();
    const info = userInfos[i];
    if (!id || !info?._id) continue;
    targets.push({
      type: "user",
      id,
      label: info.username ? info.username : `\`${id.slice(0, 8)}…\``,
    });
  }

  for (let i = 0; i < muIds.length && i < muInfos.length; i++) {
    const id = muIds[i].toLowerCase();
    const info = muInfos[i];
    if (!id || !info?._id) continue;
    if (!isId && !normalizeSearchText(info.name || "").includes(needle))
      continue;
    targets.push({
      type: "mu",
      id,
      label: info.name || `\`${id.slice(0, 8)}…\``,
    });
  }

  for (const c of Array.isArray(countries) ? countries : []) {
    const id = String(c?._id || "").toLowerCase();
    if (!id) continue;
    const code = String(c?.code || "");
    const countryName = String(c?.name || "");
    const hit = isId
      ? id === name.toLowerCase()
      : normalizeSearchText(countryName).includes(needle) ||
        normalizeSearchText(code).includes(needle);
    if (!hit) continue;
    targets.push({
      type: "country",
      id,
      label: code
        ? `${flagEmoji(code)} ${countryName || code}`.trim()
        : countryName || `\`${id.slice(0, 8)}…\``,
    });
  }

  if (partyInfo?._id) {
    targets.push({
      type: "party",
      id: String(partyInfo._id).toLowerCase(),
      label: partyInfo.name || `\`${String(partyInfo._id).slice(0, 8)}…\``,
    });
  }

  return targets.slice(0, MAX_SEARCH_TARGETS);
}

function fmtShortWIB(ms: number): string {
  const d = new Date(ms + 7 * 3600000);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${String(d.getUTCDate()).padStart(2, "0")} ${MONTH_SHORT[d.getUTCMonth()]} ${hh}:${mm}`;
}

function buildPurchaseEmbed(
  target: PurchaseSearchTarget,
  itemLabel: string,
  groups: PurchasePriceGroup[],
  truncated: boolean,
  offset: number,
) {
  const totalQty = groups.reduce((sum, group) => sum + group.qty, 0);
  const totalMoney = groups.reduce((sum, group) => sum + group.money, 0);
  const txCount = groups.reduce((sum, group) => sum + group.count, 0);
  const avgPrice = totalQty > 0 ? totalMoney / totalQty : 0;
  const minAt = groups.reduce((min, group) => {
    if (!group.firstAt) return min;
    return !min || group.firstAt < min ? group.firstAt : min;
  }, 0);
  const maxAt = groups.reduce((max, group) => Math.max(max, group.lastAt), 0);
  const range =
    groups.length > 0 && minAt > 0
      ? `${fmtShortWIB(minAt)} → ${fmtShortWIB(maxAt)} WIB`
      : "30 hari terakhir";

  const rows = groups.slice(offset, offset + MAX_SEARCH_ROWS);
  const lines = rows.flatMap((group) => {
    const count = group.count > 1 ? ` · ${group.count}x` : "";
    return [
      `• ${fmtPriceUnit(group.price)} G · ${fmtShortWIB(group.lastAt)}${count}`,
      `  ↳ ${nl(group.qty)} qty · ${money(group.money)}`,
    ];
  });
  const remaining = groups.length - offset - rows.length;
  if (remaining > 0) lines.push(`_…${remaining} grup harga lain_`);

  const color =
    target.type === "user"
      ? 0x22c55e
      : target.type === "mu"
        ? 0xa78bfa
        : target.type === "country"
          ? 0x38bdf8
          : 0xf59e0b;

  return {
    color,
    title: `Pembelian ${itemLabel.replace(/\s*\([^)]*\)$/, "")} · 30 hari`,
    description: [
      `Target: **${target.label}**`,
      `Periode: ${range}`,
      truncated ? "_Hasil mungkin terpotong (batas halaman)._ " : "",
    ]
      .filter(Boolean)
      .join("\n"),
    fields: [
      {
        name: "Ringkasan",
        value: [
          `Transaksi: ${txCount}`,
          `Grup harga: ${groups.length}`,
          `Total qty: ${nl(totalQty)}`,
          `Total beli: ${money(totalMoney)}`,
          `Harga rata-rata: ${money(avgPrice)}/qty`,
        ].join("\n"),
        inline: false,
      },
      {
        name:
          offset > 0
            ? `Harga (${offset + 1}–${offset + rows.length})`
            : "Harga terakhir",
        value: lines.length
          ? lines.join("\n")
          : "_Tidak ada transaksi pembelian dalam 30 hari._",
        inline: false,
      },
    ],
    footer: { text: "sumber : trustme bro :)" },
  };
}

function searchComponents(
  target: PurchaseSearchTarget,
  itemCode: string,
  nextOffset: number,
): any[] {
  return [
    {
      type: 1,
      components: [
        {
          type: 2,
          style: 2,
          label: "Next",
          custom_id: `search_${target.type}_${target.id}_${itemCode}_${nextOffset}`,
        },
      ],
    },
  ];
}

async function sendSearchResult(
  appId: string,
  token: string,
  target: PurchaseSearchTarget,
  itemCode: string,
  offset: number,
  env: Env,
  withButton: boolean,
  prefetched?: PurchaseSearchResult,
): Promise<void> {
  const purchases =
    prefetched ??
    (await fetchPurchases({
      target,
      itemCode,
      days: 30,
      ownerToken: getOwnerToken(env),
    }));
  const { txs, truncated } = purchases;
  const groups = groupPurchasesByPrice(txs);
  const hasMore = offset + MAX_SEARCH_ROWS < groups.length;
  const embed = buildPurchaseEmbed(
    target,
    `${itemName(itemCode)} (${itemCode})`,
    groups,
    truncated,
    offset,
  );

  const components =
    withButton && hasMore
      ? searchComponents(target, itemCode, offset + MAX_SEARCH_ROWS)
      : [];
  const totalQty = groups.reduce((sum, group) => sum + group.qty, 0);
  const totalMoney = groups.reduce((sum, group) => sum + group.money, 0);
  const avgPrice = totalQty > 0 ? totalMoney / totalQty : 0;
  const pageRows = groups.slice(offset, offset + MAX_SEARCH_ROWS);
  try {
    const bytes = await renderSearchCard(
      {
        targetLabel: target.label,
        targetType: target.type,
        itemLabel: itemName(itemCode),
        totalQty,
        totalMoney,
        avgPrice,
        txCount: txs.length,
        offset,
        hasMore,
        rows: pageRows.map((group) => ({
          when: fmtShortWIB(group.lastAt),
          qty: group.qty,
          price: group.price,
          total: group.money,
          count: group.count,
        })),
      },
      COMPANION_BASE,
    );
    await attachCard(
      appId,
      token,
      {
        content: "",
        embeds: [
          {
            color: 0x38bdf8,
            title: (embed as any).title,
            url: (embed as any).url,
            footer: (embed as any).footer,
          },
        ],
        components,
      },
      bytes,
    );
  } catch (cardErr) {
    console.log(
      `[DISCORD] search card error: ${(cardErr as any)?.message || cardErr}`,
    );
    await editFollowup(appId, token, {
      content: "",
      embeds: [embed],
      components,
    });
  }
}

async function handleSearch(interaction: any, env: Env): Promise<void> {
  const appId = env.DISCORD_APPLICATION_ID;
  const token = interaction.token;

  try {
    const raw = (getOption(interaction, "query") || "").trim();
    const parsed = raw ? parseSearchQuery(raw) : null;
    if (!parsed) {
      await editFollowup(appId, token, {
        content:
          "Format: `/search <nama> <item>`. Contoh: `/search zxz steel`, `/search country:Indonesia steel`.",
      });
      return;
    }

    await editFollowup(appId, token, {
      content: `⏳ Sabar Ya Anak Baik **${parsed.name}** · ${parsed.itemLabel}...`,
    });
    const targets = await resolveSearchTargets(parsed.name, parsed.targetType);
    if (targets.length === 0) {
      const typeLabel =
        parsed.targetType === "mu"
          ? "MU"
          : parsed.targetType === "country"
            ? "country"
            : parsed.targetType === "party"
              ? "party"
              : "user";
      await editFollowup(appId, token, {
        content: `${typeLabel} \`${parsed.name}\` tidak ditemukan.`,
      });
      return;
    }

    const ownerToken = getOwnerToken(env);
    const results = await Promise.all(
      targets.map(async (target) => {
        const purchases = await fetchPurchases({
          target,
          itemCode: parsed.itemCode,
          days: 30,
          ownerToken,
        });
        return {
          target,
          ...purchases,
          groups: groupPurchasesByPrice(purchases.txs),
        };
      }),
    );
    const withTx = results.filter((r) => r.groups.length > 0);
    const shown = withTx.length > 0 ? withTx : results.slice(0, 1);

    // Satu target → bisa pasang tombol Next. Beberapa target → tanpa tombol
    // karena komponen Discord melekat di pesan, bukan per-embed.
    if (shown.length === 1) {
      await sendSearchResult(
        appId,
        token,
        shown[0].target,
        parsed.itemCode,
        0,
        env,
        true,
        shown[0],
      );
      return;
    }

    const embeds = shown.map((r) =>
      buildPurchaseEmbed(r.target, parsed.itemLabel, r.groups, r.truncated, 0),
    );
    const first = shown[0];
    const firstGroups = first.groups;
    const firstQty = firstGroups.reduce((sum, group) => sum + group.qty, 0);
    const firstMoney = firstGroups.reduce((sum, group) => sum + group.money, 0);
    try {
      const bytes = await renderSearchCard(
        {
          targetLabel: first.target.label,
          targetType: `${first.target.type} · +${Math.max(0, shown.length - 1)} target`,
          itemLabel: itemName(parsed.itemCode),
          totalQty: firstQty,
          totalMoney: firstMoney,
          avgPrice: firstQty > 0 ? firstMoney / firstQty : 0,
          txCount: first.txs.length,
          offset: 0,
          hasMore: false,
          rows: firstGroups.slice(0, MAX_SEARCH_ROWS).map((group) => ({
            when: fmtShortWIB(group.lastAt),
            qty: group.qty,
            price: group.price,
            total: group.money,
            count: group.count,
          })),
        },
        COMPANION_BASE,
      );
      await attachCard(
        appId,
        token,
        {
          content: "",
          embeds: [
            {
              color: 0x38bdf8,
              title: (embeds[0] as any)?.title || "Search",
              url: (embeds[0] as any)?.url,
              footer: { text: "sumber : trustme bro :)" },
            },
          ],
        },
        bytes,
      );
    } catch (cardErr) {
      console.log(
        `[DISCORD] search multi card error: ${(cardErr as any)?.message || cardErr}`,
      );
      await editFollowup(appId, token, { content: "", embeds });
    }
  } catch (e: any) {
    console.log(`[DISCORD] handleSearch error: ${e?.message || e}`);
    await editFollowup(appId, token, {
      content: "Gagal cari transaksi pembelian.",
    });
  }
}

export const onRequest: PagesFunction<Env> = async (context) => {
  const { request, env } = context;
  if (request.method !== "POST")
    return new Response("Method Not Allowed", { status: 405 });

  COMPANION_BASE = (env.COMPANION_BASE || DEFAULT_COMPANION_BASE).replace(
    /\/$/,
    "",
  );

  const signature = request.headers.get("x-signature-ed25519") || "";
  const timestamp = request.headers.get("x-signature-timestamp") || "";
  const rawBody = await request.text();

  if (!env.DISCORD_PUBLIC_KEY)
    return new Response("Server Config Error", { status: 500 });

  const isValid = await verifyKey(
    rawBody,
    signature,
    timestamp,
    env.DISCORD_PUBLIC_KEY,
  );
  if (!isValid)
    return new Response("Invalid request signature", { status: 401 });

  const interaction = JSON.parse(rawBody);

  if (interaction.type === InteractionType.PING) {
    return Response.json({ type: InteractionResponseType.PONG });
  }

  if (interaction.type === InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE) {
    const focused = (interaction.data?.options ?? []).find(
      (o: any) => o.focused,
    );
    if (focused?.name && focused.name !== "item") {
      return Response.json({
        type: InteractionResponseType.APPLICATION_COMMAND_AUTOCOMPLETE_RESULT,
        data: { choices: [] },
      });
    }
    const text = String(focused?.value ?? "")
      .toLowerCase()
      .replace(/\s+/g, "");
    const choices = ITEM_CHOICES.filter(
      (it) =>
        !text ||
        it.code.toLowerCase().includes(text) ||
        it.name.toLowerCase().replace(/\s+/g, "").includes(text),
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
    return Response.json({
      type: InteractionResponseType.DEFERRED_UPDATE_MESSAGE,
    });
  }

  if (interaction.type === InteractionType.APPLICATION_COMMAND) {
    if (ADMIN_COMMANDS.has(String(interaction.data?.name || ""))) {
      if (!isAdminInteraction(interaction, env)) {
        return Response.json({
          type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
          data: { content: "Command ini khusus admin.", flags: 64 },
        });
      }
      context.waitUntil(handleAdminCommand(interaction, env));
      const isPublic = interaction.data?.name === "status" || interaction.data?.name === "progress";
      return Response.json({
        type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
        // /status & /progress publik; /log & /error tetap ephemeral.
        data: isPublic ? {} : { flags: 64 },
      });
    }
    if (interaction.data?.name === "help") {
      context.waitUntil(handleHelp(interaction, env));
      return Response.json({
        type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
      });
    }
    if (interaction.data?.name === "profil") {
      context.waitUntil(handleProfil(interaction, env));
      return Response.json({
        type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
      });
    }
    if (interaction.data?.name === "tx") {
      context.waitUntil(handleTx(interaction, env));
      return Response.json({
        type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
      });
    }
    if (interaction.data?.name === "search") {
      context.waitUntil(handleSearch(interaction, env));
      return Response.json({
        type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
      });
    }
    if (interaction.data?.name === "market") {
      context.waitUntil(handleMarket(interaction, env));
      return Response.json({
        type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
      });
    }
    if (interaction.data?.name === "activity") {
      context.waitUntil(handleActivity(interaction, env));
      return Response.json({
        type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
      });
    }
    if (interaction.data?.name === "top") {
      context.waitUntil(handleTop(interaction, env));
      return Response.json({
        type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
      });
    }
    if (interaction.data?.name === "turnover") {
      context.waitUntil(handleTurnover(interaction, env));
      return Response.json({
        type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
      });
    }
    if (interaction.data?.name === "optimize") {
      context.waitUntil(handleOptimize(interaction, env));
      return Response.json({
        type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
      });
    }
    if (interaction.data?.name === "profit") {
      context.waitUntil(handleProfit(interaction, env));
      return Response.json({
        type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
      });
    }
    if (interaction.data?.name === "ae") {
      context.waitUntil(handleAe(interaction, env));
      return Response.json({
        type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
      });
    }
    if (interaction.data?.name === "combat") {
      context.waitUntil(handleCombatCommand(interaction, env, "both"));
      return Response.json({
        type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
      });
    }
    if (interaction.data?.name === "skills") {
      context.waitUntil(handleCombatCommand(interaction, env, "skills"));
      return Response.json({
        type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
      });
    }
    if (interaction.data?.name === "gear") {
      context.waitUntil(handleCombatCommand(interaction, env, "gear"));
      return Response.json({
        type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
      });
    }
    if (interaction.data?.name === "run") {
      context.waitUntil(handleRun(interaction, env));
      return Response.json({
        type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
      });
    }
    if (interaction.data?.name === "item") {
      context.waitUntil(handleItem(interaction, env));
      return Response.json({
        type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
      });
    }
    if (interaction.data?.name === "usage") {
      context.waitUntil(handleUsage(interaction, env));
      return Response.json({
        type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
      });
    }

    if (interaction.data?.name === "signal") {
      context.waitUntil(handleSignal(interaction, env));
      return Response.json({
        type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
      });
    }
    if (interaction.data?.name === "battle") {
      context.waitUntil(handleBattle(interaction, env));
      return Response.json({
        type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
      });
    }
    if (interaction.data?.name === "order") {
      context.waitUntil(handleOrder(interaction, env));
      return Response.json({
        type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
      });
    }
  }

  return new Response("Not implemented", { status: 501 });
};
