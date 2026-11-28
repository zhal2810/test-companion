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

import type { Candle } from '../../src/api/apiClient';
import {
  calculateOrderBookImbalance,
  computeMarketSignal,
  computeTechnicalSignal,
} from '../../src/utils/signalEngine';
import { ITEM_CHOICES } from './_shared/discordItems';

const COMPANION_BASE = 'https://test-companion.pages.dev';
const WEBHOOK_MAX_CHARS = 1800;

interface SignalEnv {
  CRON_SECRET?: string;
  DISCORD_SIGNAL_WEBHOOK_URL?: string;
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

  try {
    const payload: any = await context.request.json().catch(() => ({}));
    const testMode =
      new URL(context.request.url).searchParams.get('test') === '1' ||
      payload?.test === true ||
      payload?.force === true;

    if (testMode) {
      await postWebhook(webhook, [
        '🔔 TEST · DISCORD SIGNAL',
        'Webhook terhubung. Rantai cron → Edge Function → Cloudflare → Discord OK.',
        `Waktu: ${new Date().toISOString()}`,
      ].join('\n'));
      return json({ success: true, test: true, sent: 1 });
    }

    const overview = await fetchJson(`${COMPANION_BASE}/api/tracker/market-overview`);
    const rows: MarketRow[] = overview?.data?.items ?? [];
    if (!Array.isArray(rows) || rows.length === 0) {
      return json({ success: false, error: 'market-overview kosong' }, 502);
    }

    const allowed = new Set(ITEM_CHOICES.map((it) => it.code.toLowerCase()));
    const blocks: string[] = [];
    const signals: string[] = [];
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
      const candles: Candle[] = prices.map((close, i) => ({
        time: i,
        open: close,
        high: close,
        low: close,
        close,
      }));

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

      const technical = computeTechnicalSignal(candles);
      const isBuy = result.signal === 'buy';
      const dev = result.fairValue?.deviationPercent ?? 0;
      const ratio = orderBook && Number.isFinite(orderBook.imbalanceRatio)
        ? orderBook.imbalanceRatio.toFixed(2)
        : '—';
      const rsi = technical.hasSufficientData ? technical.rsi.toFixed(1) : '—';
      const label = isBuy ? 'BUY' : 'JUAL';
      const emoji = isBuy ? '🟢' : '🔴';

      signals.push(code);
      blocks.push([
        `${emoji} ${label} · ${result.confidence.toUpperCase()} · ${code.toUpperCase()}`,
        `Fair Value ${fmtPrice(result.fairValue?.fairValue ?? price)} G · pasar ${fmtPrice(price)} G (${dev >= 0 ? '+' : ''}${dev.toFixed(2)}%)`,
        `Book bid/ask ${ratio} · RSI ${rsi}`,
      ].join('\n'));
    }

    if (blocks.length === 0) {
      return json({ success: true, checked, signals: 0, sent: 0 });
    }

    let sent = 0;
    try {
      for (const content of chunkContent(blocks)) {
        await postWebhook(webhook, content);
        sent += 1;
      }
    } catch (e: any) {
      return json(
        { success: false, checked, signals: signals.length, sent, error: e?.message || 'Gagal kirim webhook' },
        502,
      );
    }

    console.log(`[DISCORD-SIGNAL] checked=${checked} signals=${signals.join(',')} sent=${sent}`);
    return json({ success: true, checked, signals: signals.length, items: signals, sent });
  } catch (e: any) {
    console.error(`[DISCORD-SIGNAL] error: ${e?.message || e}`);
    return json({ success: false, error: e?.message || 'Gagal hitung sinyal' }, 500);
  }
};
