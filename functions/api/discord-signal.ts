// functions/api/discord-signal.ts
// Worker sinyal BUY/SELL otomatis untuk Discord.
// Dipanggil Supabase Edge Function / cron, bukan dari browser.
//
// Secret yang dibutuhkan (Cloudflare Pages secrets):
//   CRON_SECRET
//   DISCORD_SIGNAL_WEBHOOK_URL
//
// POST /api/discord-signal
// Header: x-cron-secret: <CRON_SECRET>

import {
  calculateOrderBookImbalance,
  computeMarketSignal,
} from '../../src/utils/signalEngine';
import { ITEM_CHOICES } from './_shared/discordItems';
import {
  loadSignalStates,
  markSignalSent,
  shouldSendSignal,
} from './_shared/discordSignalState';

const DEFAULT_COMPANION_BASE = 'http://127.0.0.1:3000';
const COMPANION_BASE =
  (typeof process !== 'undefined' && process.env?.COMPANION_BASE) ||
  DEFAULT_COMPANION_BASE;
const WEBHOOK_MAX_CHARS = 1800;

interface SignalEnv {
  CRON_SECRET?: string;
  DISCORD_SIGNAL_WEBHOOK_URL?: string;
  COMPANION_BASE?: string;
  [key: string]: any;
}

interface MarketRow {
  itemCode: string;
  price: number;
  spark?: number[];
  topBuy?: { price?: number; qty?: number };
  topSell?: { price?: number; qty?: number };
  bookBuy?: { price?: number; quantity?: number }[];
  bookSell?: { price?: number; quantity?: number }[];
}

interface SignalRow {
  code: string;
  signal: 'buy' | 'sell';
  confidence: 'high' | 'medium';
  price: number;
  fairValue: number;
  book: string;
  dev: number;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function fmtPrice(n: number): string {
  return Number.isFinite(n) ? n.toFixed(3) : '—';
}

async function fetchJson(url: string, timeoutMs = 15000): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (e) {
    console.error(`[DISCORD-SIGNAL] fetch error ${url}: ${e}`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function chunkContent(blocks: string[], maxChars = WEBHOOK_MAX_CHARS): string[] {
  const chunks: string[] = [];
  let current = '';
  for (const block of blocks) {
    const next = current ? `${current}\n\n${block}` : block;
    if (next.length > maxChars) {
      if (current) chunks.push(current);
      current = block;
    } else {
      current = next;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

async function postWebhook(webhook: string, content: string): Promise<void> {
  const res = await fetch(webhook, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    console.error(`[DISCORD-SIGNAL] webhook HTTP ${res.status}: ${body.slice(0, 200)}`);
    throw new Error(`webhook HTTP ${res.status}`);
  }
}

export const onRequestPost: PagesFunction = async (context) => {
  const env = (context.env || {}) as SignalEnv;
  const expected = env.CRON_SECRET || '';
  const received = context.request.headers.get('x-cron-secret') || '';

  if (!expected) return json({ success: false, error: 'CRON_SECRET belum diset' }, 500);
  if (!safeEqual(expected, received)) return json({ success: false, error: 'Unauthorized' }, 401);

  const webhook = env.DISCORD_SIGNAL_WEBHOOK_URL || '';
  if (!webhook) {
    return json({ success: false, error: 'DISCORD_SIGNAL_WEBHOOK_URL belum diset' }, 500);
  }

  const companionBase = (env.COMPANION_BASE || COMPANION_BASE).replace(/\/$/, '');

  try {
    const payload: any = await context.request.json().catch(() => ({}));
    const testMode =
      new URL(context.request.url).searchParams.get('test') === '1' ||
      payload?.test === true ||
      payload?.force === true;

    if (testMode) {
      await postWebhook(webhook, [
        '🔔 TEST · DISCORD SIGNAL',
        'Webhook terhubung. Rantai cron VPS → server lokal → Discord OK.',
        `Waktu: ${new Date().toISOString()}`,
      ].join('\n'));
      return json({ success: true, test: true, sent: 1 });
    }

    const overview = await fetchJson(`${companionBase}/api/tracker/market-overview`);
    const rows: MarketRow[] = overview?.data?.items ?? [];
    if (!Array.isArray(rows) || rows.length === 0) {
      return json({ success: false, error: 'market-overview kosong' }, 502);
    }

    const allowed = new Set(ITEM_CHOICES.map((it) => it.code.toLowerCase()));
    const signalRows: SignalRow[] = [];
    let checked = 0;

    for (const row of rows) {
      const code = String(row?.itemCode || '').toLowerCase();
      if (!allowed.has(code)) continue;
      const price = Number(row?.price);
      if (!(price > 0)) continue;
      checked += 1;

      const prices = (Array.isArray(row.spark) ? row.spark : [])
        .map((p) => Number(p))
        .filter((p) => Number.isFinite(p) && p > 0);

      const bookOrders = [
        ...(Array.isArray(row.bookBuy) ? row.bookBuy : []).map((o) => ({
          type: 'buy' as const,
          price: Number(o?.price) || 0,
          quantity: Number(o?.quantity) || 0,
        })),
        ...(Array.isArray(row.bookSell) ? row.bookSell : []).map((o) => ({
          type: 'sell' as const,
          price: Number(o?.price) || 0,
          quantity: Number(o?.quantity) || 0,
        })),
      ];
      const orderBook = bookOrders.length > 0
        ? calculateOrderBookImbalance(bookOrders, price)
        : null;

      const buyPrices = (row.bookBuy || [])
        .map((o) => Number(o?.price) || 0)
        .filter((p) => p > 0);
      const sellPrices = (row.bookSell || [])
        .map((o) => Number(o?.price) || 0)
        .filter((p) => p > 0);
      const topBid = Number(row?.topBuy?.price) || 0;
      const topAsk = Number(row?.topSell?.price) || 0;
      const bestBid = topBid > 0 ? topBid : buyPrices.length > 0 ? Math.max(...buyPrices) : null;
      const bestOffer = topAsk > 0 ? topAsk : sellPrices.length > 0 ? Math.min(...sellPrices) : null;

      const result = computeMarketSignal(
        prices,
        price,
        orderBook,
        bestBid != null && bestBid > 0 ? bestBid : null,
        bestOffer != null && bestOffer > 0 ? bestOffer : null,
      );

      if (
        result.confidence === 'low' ||
        (result.signal !== 'buy' && result.signal !== 'sell')
      ) {
        continue;
      }

      const dev = result.fairValue?.deviationPercent ?? 0;
      const book = orderBook && Number.isFinite(orderBook.imbalanceRatio)
        ? orderBook.imbalanceRatio.toFixed(2)
        : '—';

      signalRows.push({
        code: code.toUpperCase(),
        signal: result.signal as 'buy' | 'sell',
        confidence: result.confidence as 'high' | 'medium',
        price,
        fairValue: result.fairValue?.fairValue ?? price,
        book,
        dev,
      });
    }

    if (signalRows.length === 0) {
      return json({ success: true, checked, signals: 0, skipped: 0, sent: 0 });
    }

    let selectedRows: SignalRow[] = [];
    let skipped = 0;
    try {
      const states = await loadSignalStates(
        env,
        signalRows.map((r) => r.code),
      );
      selectedRows = signalRows.filter((r) =>
        shouldSendSignal(r, states.get(r.code.toLowerCase())),
      );
      skipped = signalRows.length - selectedRows.length;
    } catch (e: any) {
      console.error(`[DISCORD-SIGNAL] state error: ${e?.message || e}`);
      return json(
        {
          success: false,
          checked,
          signals: signalRows.length,
          skipped: signalRows.length,
          sent: 0,
          error: 'State sinyal tidak tersedia (PostgREST)',
        },
        500,
      );
    }

    if (selectedRows.length === 0) {
      return json({
        success: true,
        checked,
        signals: signalRows.length,
        skipped,
        sent: 0,
      });
    }

    const groupOrder = ['sell:high', 'sell:medium', 'buy:high', 'buy:medium'];
    const groups = new Map<string, SignalRow[]>();
    for (const row of selectedRows) {
      const key = `${row.signal}:${row.confidence}`;
      const list = groups.get(key) ?? [];
      list.push(row);
      groups.set(key, list);
    }

    const blocks: string[] = [];
    for (const key of groupOrder) {
      const list = groups.get(key);
      if (!list?.length) continue;
      list.sort((a, b) => Math.abs(b.dev) - Math.abs(a.dev));

      const first = list[0];
      const isBuy = first.signal === 'buy';
      const emoji = isBuy ? '🟢' : '🔴';
      const label = isBuy ? 'BUY' : 'SELL';
      const lines = [
        `${emoji} ${label} (${first.confidence.toUpperCase()}) · ${list.length} item`,
        'ITEM       PRICE/FV     BOOK   DEV',
        ...list.map((r) => {
          const pair = `${fmtPrice(r.price)}/${fmtPrice(r.fairValue)}`;
          const devText = `${r.dev >= 0 ? '+' : ''}${r.dev.toFixed(2)}%`;
          return `${r.code.padEnd(10)}${pair.padEnd(13)}${r.book.padEnd(6)}${devText}`;
        }),
      ];
      blocks.push(lines.join('\n'));
    }

    const contents = chunkContent(blocks);
    const stamp = new Date().toISOString().slice(11, 16);
    contents[contents.length - 1] +=
      `\n\n_Sinyal pembantu. Keputusan tetap di tanganmu. · ${stamp} UTC_`;

    let sent = 0;
    try {
      for (const content of contents) {
        await postWebhook(webhook, content);
        sent += 1;
      }
      await markSignalSent(env, selectedRows);
    } catch (e: any) {
      return json(
        {
          success: false,
          checked,
          signals: selectedRows.length,
          skipped,
          sent,
          error: e?.message || 'Gagal kirim webhook',
        },
        502,
      );
    }

    console.log(
      `[DISCORD-SIGNAL] checked=${checked} selected=${selectedRows.map((r) => r.code).join(',')} skipped=${skipped} sent=${sent}`,
    );
    return json({
      success: true,
      checked,
      signals: selectedRows.length,
      items: selectedRows.map((r) => r.code.toLowerCase()),
      skipped,
      sent,
    });
  } catch (e: any) {
    console.error(`[DISCORD-SIGNAL] error: ${e?.message || e}`);
    return json({ success: false, error: e?.message || 'Gagal hitung sinyal' }, 500);
  }
};
