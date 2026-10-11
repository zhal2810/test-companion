// supabase/functions/ingest/index.ts
// Edge Function: ingest terjadwal (cron) — bursa candles + market tax + citizens.
// Dipanggil pg_cron tiap beberapa menit dengan body {"entity": ...}.
// - bursa   : round-robin 4 item Bursa per jalan (atau 1 item via {itemCode})
// - tax     : 1 chunk itemMarket global (25 halaman) + filter citizen
// - citizens: refresh daftar citizen dari spywarera (dipanggil juga dari tax bila basi)
// Donasi TIDAK di-cron (endpoint on-demand + cache 5 mnt sudah cukup cepat).
//
// Pacer: ~350ms antar request community API (≈170/mnt, di bawah limit 200/mnt).

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';

const COMMUNITY = 'https://warera.realmarijn.nl';
const SPYWARERA_VERSION = 'ee14c2f9da9bbf9e74e553c15c93e0cf';
const DEFAULT_COUNTRY_ID = '6813b6d546e731854c7ac829'; // Indonesia
const CITIZEN_TTL_MS = 24 * 60 * 60 * 1000;
const BURSA_BATCH_ITEMS = 4;
const BURSA_BATCH_PAGES = 8;
const TAX_BATCH_PAGES = 25;

const BURSA_ITEMS = [
  'ammo', 'bread', 'case1', 'case2', 'coca', 'cocain', 'concrete', 'cookedFish',
  'fish', 'grain', 'heavyAmmo', 'iron', 'lead', 'lightAmmo', 'limestone', 'livestock',
  'oil', 'paper', 'petroleum', 'scraps', 'steel', 'steak', 'wood', 'woodenCase',
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function community(procedure: string, input: unknown, timeoutMs = 8000): Promise<any | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${COMMUNITY}/api/proxy/${procedure}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(input ?? {}),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const json: any = await res.json();
    if (json?.ok && json?.data) return json.data;
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function mondayOf(input: string | Date): string {
  const d = new Date(input);
  const diff = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diff))
    .toISOString()
    .slice(0, 10);
}

function bucketStartMs(t: number, tf: '1h' | '12h'): number {
  const d = new Date(t);
  if (tf === '12h') {
    const half = d.getUTCHours() < 12 ? 0 : 12;
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), half);
  }
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours());
}

// ─── BURSA ───
async function ingestBursaItem(sb: any, itemCode: string, maxPages: number) {
  const nowIso = new Date().toISOString();
  const { data: frows } = await sb
    .from('bursa_frontier')
    .select('newest_seen_at')
    .eq('item_code', itemCode)
    .limit(1);
  const frontier = frows?.[0] || null;
  const stopAt = frontier?.newest_seen_at ? new Date(frontier.newest_seen_at).getTime() : 0;

  const txs: { t: number; price: number; money: number }[] = [];
  let cursor: string | null = null;
  let done = false;
  let scanned = 0;
  for (let page = 0; page < maxPages; page++) {
    const input: Record<string, any> = { itemCode, transactionType: 'trading', limit: 100 };
    if (cursor) input.cursor = cursor;
    const json = await community('transaction.getPaginatedTransactions', input);
    await sleep(350);
    const items = Array.isArray(json?.result?.data?.items) ? json.result.data.items : [];
    if (items.length === 0) {
      if (!json?.result?.data?.nextCursor) done = true;
      else cursor = json.result.data.nextCursor;
      if (done) break;
      continue;
    }
    let stopChunk = false;
    for (const tx of items) {
      const t = new Date(tx?.createdAt || 0).getTime();
      if (!Number.isFinite(t)) continue;
      if (stopAt && t <= stopAt) {
        stopChunk = true;
        break;
      }
      scanned++;
      const money = Number(tx?.money) || 0;
      const qty = Number(tx?.quantity) || 0;
      if (!(money > 0) || !(qty > 0)) continue;
      txs.push({ t, price: money / qty, money });
    }
    if (stopChunk) break;
    cursor = json?.result?.data?.nextCursor || null;
    if (!cursor) {
      done = true;
      break;
    }
  }

  let bucketsTouched = 0;
  if (txs.length > 0) {
    const minT = Math.min(...txs.map((x) => x.t));
    const rangeStart = new Date(Math.min(minT, Date.now() - 32 * 86400000)).toISOString();
    const byKey = new Map<string, any>();
    for (const tf of ['1h', '12h'] as const) {
      const { data: rows } = await sb
        .from('bursa_candles')
        .select('item_code,tf,bucket_start,open,high,low,close,volume,tx_count,open_time,close_time')
        .eq('item_code', itemCode)
        .eq('tf', tf)
        .gte('bucket_start', rangeStart)
        .order('bucket_start', { ascending: true })
        .limit(2000);
      for (const r of rows || []) byKey.set(`${r.tf}|${r.bucket_start}`, r);
    }
    for (const tx of txs) {
      for (const tf of ['1h', '12h'] as const) {
        const bStart = new Date(bucketStartMs(tx.t, tf)).toISOString();
        const key = `${tf}|${bStart}`;
        const prev = byKey.get(key);
        const row: any = prev
          ? { ...prev }
          : {
              item_code: itemCode,
              tf,
              bucket_start: bStart,
              open: tx.price,
              high: tx.price,
              low: tx.price,
              close: tx.price,
              volume: 0,
              tx_count: 0,
              open_time: null,
              close_time: null,
            };
        const txIso = new Date(tx.t).toISOString();
        if (!row.open_time || tx.t < new Date(row.open_time).getTime()) {
          row.open = tx.price;
          row.open_time = txIso;
        }
        if (!row.close_time || tx.t > new Date(row.close_time).getTime()) {
          row.close = tx.price;
          row.close_time = txIso;
        }
        if (tx.price > row.high) row.high = tx.price;
        if (!(row.low > 0) || tx.price < row.low) row.low = tx.price;
        row.volume += tx.money;
        row.tx_count += 1;
        row.updated_at = nowIso;
        byKey.set(key, row);
      }
    }
    const touched = [...byKey.values()].filter(
      (r) => new Date(r.bucket_start).getTime() >= bucketStartMs(minT, r.tf as '1h' | '12h'),
    );
    if (touched.length > 0) {
      await sb.from('bursa_candles').upsert(touched, { onConflict: 'item_code,tf,bucket_start' });
      bucketsTouched = touched.length;
    }
    const newest = Math.max(...txs.map((x) => x.t));
    await sb.from('bursa_frontier').upsert(
      { item_code: itemCode, newest_seen_at: new Date(newest).toISOString(), updated_at: nowIso },
      { onConflict: 'item_code' },
    );
  } else if (done) {
    await sb.from('bursa_frontier').upsert(
      { item_code: itemCode, newest_seen_at: nowIso, updated_at: nowIso },
      { onConflict: 'item_code' },
    );
  }
  return { itemCode, done, scanned, newTx: txs.length, bucketsTouched };
}

// ─── CITIZENS ───
async function refreshCitizens(sb: any, countryId: string, slug = 'indonesia') {
  const nowIso = new Date().toISOString();
  const res = await fetch(`https://spywarera.com/countries/${slug}`, {
    headers: {
      'X-Inertia': 'true',
      'X-Inertia-Version': SPYWARERA_VERSION,
      'X-Inertia-Partial-Data': 'citizens',
      'X-Inertia-Partial-Component': 'Countries/Show',
      Accept: 'application/json',
    },
  });
  if (!res.ok) return { ok: false, status: res.status, count: 0 };
  const sj: any = await res.json();
  const list = Array.isArray(sj?.props?.citizens) ? sj.props.citizens : [];
  if (list.length === 0) return { ok: false, status: 200, count: 0 };
  const rows = list
    .filter((c: any) => c?.player_warera_id)
    .map((c: any) => ({
      country_id: countryId,
      user_id: String(c.player_warera_id),
      username: c.username || c.display_name || '',
      fetched_at: nowIso,
    }));
  await sb.from('country_citizens').upsert(rows, { onConflict: 'country_id,user_id' });
  return { ok: true, status: 200, count: rows.length };
}

// ─── TAX ───
async function ingestTax(sb: any, countryId: string, weekStart: string, maxPages: number) {
  const nowIso = new Date().toISOString();
  const weekStartMs = new Date(`${weekStart}T00:00:00.000Z`).getTime();

  const { data: crows } = await sb
    .from('country_citizens')
    .select('user_id,username,fetched_at')
    .eq('country_id', countryId);
  let citizens: any[] = crows || [];
  const newestFetch = citizens.reduce(
    (m: number, r: any) => Math.max(m, new Date(r.fetched_at || 0).getTime()),
    0,
  );
  let citizenStale = false;
  if (citizens.length === 0 || Date.now() - newestFetch > CITIZEN_TTL_MS) {
    const ref = await refreshCitizens(sb, countryId);
    if (ref.ok) {
      const { data: fresh } = await sb
        .from('country_citizens')
        .select('user_id,username,fetched_at')
        .eq('country_id', countryId);
      citizens = fresh || citizens;
    } else {
      if (citizens.length === 0) return { ok: false, error: 'citizen set kosong & spywarera gagal' };
      citizenStale = true;
    }
  }
  const names = new Map<string, string>();
  for (const r of citizens) names.set(String(r.user_id), String(r.username || ''));

  let rate = 1;
  const cj = await community('country.getCountryById', { countryId }, 6000);
  await sleep(350);
  const t = Number(cj?.result?.data?.taxes?.market);
  if (Number.isFinite(t) && t > 0) rate = t;

  const matched: any[] = [];
  let cursor: string | null = null;
  let done = false;
  let scanned = 0;
  for (let page = 0; page < maxPages; page++) {
    const input: Record<string, any> = { transactionType: 'itemMarket', limit: 100 };
    if (cursor) input.cursor = cursor;
    const json = await community('transaction.getPaginatedTransactions', input);
    await sleep(350);
    const items = Array.isArray(json?.result?.data?.items) ? json.result.data.items : [];
    if (items.length === 0) {
      if (!json?.result?.data?.nextCursor) done = true;
      if (done) break;
      cursor = json?.result?.data?.nextCursor || null;
      continue;
    }
    let stopChunk = false;
    for (const tx of items) {
      const created = String(tx?.createdAt || '');
      const tt = new Date(created).getTime();
      if (!Number.isFinite(tt)) continue;
      if (tt < weekStartMs) {
        done = true;
        stopChunk = true;
        break;
      }
      scanned++;
      const sid = String(tx?.sellerId || '');
      if (!sid || !names.has(sid)) continue;
      const money = Number(tx?.money) || 0;
      if (!(money > 0)) continue;
      const d = new Date(tt);
      const ws = new Date(
        Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7)),
      )
        .toISOString()
        .slice(0, 10);
      matched.push({
        tx_id: String(tx?._id || ''),
        country_id: countryId,
        item_code: String(tx?.itemCode || ''),
        money,
        tax: money * (rate / 100),
        seller_id: sid,
        seller_name: names.get(sid) || '',
        buyer_id: String(tx?.buyerId || ''),
        sold_at: new Date(tt).toISOString(),
        week_start: ws,
        inserted_at: nowIso,
      });
    }
    if (stopChunk) break;
    cursor = json?.result?.data?.nextCursor || null;
    if (!cursor) {
      done = true;
      break;
    }
  }

  // Catat state cakupan (delta cron: newest_seen; backfill: oldest+done).
  const { data: srows } = await sb
    .from('ingest_state')
    .select('newest_seen_at,oldest_covered_at,done')
    .eq('country_id', countryId)
    .eq('week_start', weekStart)
    .limit(1);
  const istate = srows?.[0] || null;
  const times = matched.map((m) => new Date(m.sold_at).getTime()).filter((x) => x > 0);
  const runMax = times.length ? Math.max(...times) : 0;
  const runMin = times.length ? Math.min(...times) : 0;
  const prevNewest = istate?.newest_seen_at ? new Date(istate.newest_seen_at).getTime() : 0;
  if (!istate || !istate.done) {
    const prevOldest = istate?.oldest_covered_at ? new Date(istate.oldest_covered_at).getTime() : 0;
    await sb.from('ingest_state').upsert(
      {
        country_id: countryId,
        week_start: weekStart,
        newest_seen_at: Math.max(prevNewest, runMax) ? new Date(Math.max(prevNewest, runMax)).toISOString() : nowIso,
        oldest_covered_at:
          runMin && (!prevOldest || runMin < prevOldest)
            ? new Date(runMin).toISOString()
            : istate?.oldest_covered_at || null,
        done,
        updated_at: nowIso,
      },
      { onConflict: 'country_id,week_start' },
    );
  } else if (runMax > 0) {
    await sb.from('ingest_state').upsert(
      {
        country_id: countryId,
        week_start: weekStart,
        newest_seen_at: new Date(Math.max(prevNewest, runMax)).toISOString(),
        updated_at: nowIso,
      },
      { onConflict: 'country_id,week_start' },
    );
  }

  // Upsert yang benar-benar baru + agregat inkremental.
  const { data: inserted } = await sb
    .from('market_tx')
    .upsert(matched, { onConflict: 'tx_id', ignoreDuplicates: true })
    .select('week_start,money,tax,seller_id');
  const fresh = inserted || [];
  const byWeek = new Map<string, { volume: number; tax: number; sellers: Set<string>; count: number }>();
  for (const row of fresh) {
    const w = String((row as any).week_start);
    let b = byWeek.get(w);
    if (!b) {
      b = { volume: 0, tax: 0, sellers: new Set(), count: 0 };
      byWeek.set(w, b);
    }
    b.volume += Number((row as any).money) || 0;
    b.tax += Number((row as any).tax) || 0;
    b.sellers.add(String((row as any).seller_id));
    b.count++;
  }
  for (const [w, b] of byWeek) {
    const { data: existing } = await sb
      .from('weekly_tax')
      .select('total_tax,total_volume,tx_count')
      .eq('country_id', countryId)
      .eq('week_start', w)
      .limit(1);
    const cur = existing?.[0] || { total_tax: 0, total_volume: 0, tx_count: 0 };
    const { data: sellerRows } = await sb
      .from('market_tx')
      .select('seller_id')
      .eq('country_id', countryId)
      .eq('week_start', w)
      .limit(5000);
    await sb.from('weekly_tax').upsert(
      {
        country_id: countryId,
        week_start: w,
        total_tax: Number(cur.total_tax || 0) + b.tax,
        total_volume: Number(cur.total_volume || 0) + b.volume,
        tx_count: Number(cur.tx_count || 0) + b.count,
        seller_count: new Set((sellerRows || []).map((r: any) => String(r.seller_id))).size,
        rate,
        updated_at: nowIso,
      },
      { onConflict: 'country_id,week_start' },
    );
  }

  return { ok: true, done, scanned, newRows: fresh.length, citizenCount: names.size, citizenStale, rate };
}

function getServiceClient() {
  const url = Deno.env.get('SUPABASE_URL')!;
  // Runtime baru: sb_secret_* (SUPABASE_SECRET_KEY); lama: service_role.
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || Deno.env.get('SUPABASE_SECRET_KEY')!;
  return createClient(url, key);
}

export default {
  async fetch(req: Request): Promise<Response> {
    if (req.method !== 'POST') {
      return new Response(JSON.stringify({ error: 'POST only' }), {
        status: 405,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const sb = getServiceClient();
  let body: any = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const entity = String(body.entity || '');
  const countryId = String(body.countryId || DEFAULT_COUNTRY_ID);
  const started = Date.now();
  try {
    if (entity === 'citizens') {
      const r = await refreshCitizens(sb, countryId, String(body.slug || 'indonesia'));
      return Response.json({ entity, ...r, ms: Date.now() - started });
    }
    if (entity === 'tax') {
      const weekStart = String(body.weekStart || mondayOf(new Date()));
      const r = await ingestTax(sb, countryId, weekStart, Number(body.pages) || TAX_BATCH_PAGES);
      return Response.json({ entity, weekStart, ...r, ms: Date.now() - started });
    }
    if (entity === 'bursa') {
      if (body.itemCode) {
        const r = await ingestBursaItem(sb, String(body.itemCode), Number(body.pages) || BURSA_BATCH_PAGES);
        return Response.json({ entity, ...r, ms: Date.now() - started });
      }
      // Round-robin: 4 item yang paling lama tidak di-update (termasuk yang belum pernah).
      const { data: frontiers } = await sb.from('bursa_frontier').select('item_code,updated_at');
      const seen = new Map<string, string>();
      for (const f of frontiers || []) seen.set(String(f.item_code), String(f.updated_at || ''));
      const queue = [
        ...BURSA_ITEMS.filter((c) => !seen.has(c)).map((c) => ({ code: c, age: Infinity })),
        ...BURSA_ITEMS.filter((c) => seen.has(c)).map((c) => ({
          code: c,
          age: Date.now() - new Date(seen.get(c)!).getTime(),
        })),
      ]
        .sort((a, b) => b.age - a.age)
        .slice(0, BURSA_BATCH_ITEMS);
      const results = [];
      for (const q of queue) {
        results.push(await ingestBursaItem(sb, q.code, BURSA_BATCH_PAGES));
      }
      return Response.json({ entity, mode: 'round-robin', results, ms: Date.now() - started });
    }
    return Response.json({ error: 'entity harus: bursa | tax | citizens' }, { status: 400 });
  } catch (e: any) {
    console.error('[ingest]', e?.message || e);
    return Response.json({ entity, ok: false, error: String(e?.message || e) }, { status: 500 });
  }
  },
};
