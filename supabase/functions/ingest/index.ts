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
const DEFAULT_COUNTRY_ID = '6813b6d546e731854c7ac829'; // Indonesia
const BURSA_BATCH_ITEMS = 4;
const BURSA_BATCH_PAGES = 8;
const TAX_BATCH_PAGES = 25;
// Peta seller->negara milik sendiri (pengganti spywarera): resolve via
// user.getUserLite, cache permanen di seller_country (negatif ikut disimpan
// agar seller asing tidak di-resolve ulang).
const RESOLVE_BUDGET = 100;
const ROTATE_N = 15;
const RECONCILE_LIMIT = 200;

const BURSA_ITEMS = [
  'ammo', 'bread', 'case1', 'case2', 'coca', 'cocain', 'concrete', 'cookedFish',
  'fish', 'grain', 'heavyAmmo', 'iron', 'lead', 'lightAmmo', 'limestone', 'livestock',
  'oil', 'paper', 'petroleum', 'scraps', 'steel', 'steak', 'wood', 'woodenCase',
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function community(procedure: string, input: unknown, timeoutMs = 8000): Promise<any | null> {
  // api2/api4 langsung dulu (tanpa key, prosedur publik), fallback community.
  try {
    const ctrl2 = new AbortController();
    const timer2 = setTimeout(() => ctrl2.abort(), timeoutMs);
    try {
      for (const base of ['https://api2.warera.io', 'https://api4.warera.io']) {
        try {
          const res2 = await fetch(`${base}/trpc/${procedure}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify(input ?? {}),
            signal: ctrl2.signal,
          });
          if (!res2.ok) continue;
          const j2: any = await res2.json();
          if (j2 && j2.result) {
            clearTimeout(timer2);
            return { result: j2.result };
          }
        } catch {
          // coba base berikut
        }
      }
      clearTimeout(timer2);
    } finally {
      clearTimeout(timer2);
    }
  } catch {
    // lanjut fallback
  }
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
  
  // Otomatis bersihkan candle yang lebih tua dari 7 hari agar Supabase tetap ringan
  const cutoffIso = new Date(Date.now() - 7 * 86400000).toISOString();
  await sb.from('bursa_candles').delete().lt('bucket_start', cutoffIso);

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
      for (const r of rows || []) {
        // Normalisasi key ke ISO (.000Z): cegah duplikat instant yang bikin
        // upsert batch gagal total ("cannot affect row a second time", bug Okt 2026).
        byKey.set(`${r.tf}|${new Date(r.bucket_start).toISOString()}`, r);
      }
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
      // JANGAN bungkam error: supabase-js tidak throw, kembalikan { error } —
      // kegagalan write harus tercatat, bukan hilang diam-diam.
      const { error: upErr } = await sb.from('bursa_candles').upsert(touched, { onConflict: 'item_code,tf,bucket_start' });
      if (upErr) {
        console.error('[ingest bursa] candle upsert gagal:', (upErr as any)?.message || upErr);
      } else {
        bucketsTouched = touched.length;
      }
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

// ─── Seller resolver (peta milik sendiri via user.getUserLite) ───
async function resolveSellers(
  sb: any,
  sellerIds: string[],
  budget: number,
): Promise<{ resolved: Map<string, { country: string; username: string }>; used: number }> {
  const resolved = new Map<string, { country: string; username: string }>();
  const queue = sellerIds.slice(0, Math.max(0, budget));
  const nowIso = new Date().toISOString();
  for (const sid of queue) {
    try {
      const json = await community('user.getUserLite', { userId: sid }, 5000);
      await sleep(350);
      const user = json?.result?.data;
      const country = String(user?.country || '');
      const username = String(user?.username || '');
      if (country || username) {
        resolved.set(sid, { country, username });
        await sb.from('seller_country').upsert(
          {
            seller_id: sid,
            country_id: country,
            username,
            source: 'api',
            verified_at: nowIso,
            updated_at: nowIso,
          },
          { onConflict: 'seller_id' },
        );
      }
    } catch {
      // lewati; dicoba lagi run berikutnya
    }
  }
  return { resolved, used: queue.length };
}

// ─── TAX ───
async function ingestTax(sb: any, countryId: string, weekStart: string, maxPages: number) {
  const nowIso = new Date().toISOString();
  const weekStartMs = new Date(`${weekStart}T00:00:00.000Z`).getTime();

  // Peta milik sendiri: seller yang sudah terverifikasi negara X.
  const { data: mrows } = await sb
    .from('seller_country')
    .select('seller_id,username')
    .eq('country_id', countryId);
  const names = new Map<string, string>();
  for (const r of mrows || []) names.set(String(r.seller_id), String(r.username || ''));

  let rate = 1;
  const cj = await community('country.getCountryById', { countryId }, 6000);
  await sleep(350);
  const t = Number(cj?.result?.data?.taxes?.market);
  if (Number.isFinite(t) && t > 0) rate = t;

  // Kumpulkan SEMUA tx chunk ini (tanpa filter negara) + seller unik.
  const raw: { tx: any; t: number; money: number; sid: string }[] = [];
  const seenSellers = new Set<string>();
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
      if (!sid) continue;
      const money = Number(tx?.money) || 0;
      if (!(money > 0)) continue;
      seenSellers.add(sid);
      raw.push({ tx, t: tt, money, sid });
    }
    if (stopChunk) break;
    cursor = json?.result?.data?.nextCursor || null;
    if (!cursor) {
      done = true;
      break;
    }
  }

  // Seller belum dikenal -> cek mapping (mungkin sudah ter-resolve sbg negara
  // lain), resolve sisanya via API (budget), sisanya ditunda (unattributed).
  const unknownIds = [...seenSellers].filter((sid) => !names.has(sid));
  const knownForeign = new Set<string>();
  if (unknownIds.length > 0) {
    for (let i = 0; i < unknownIds.length; i += 100) {
      const { data: erows } = await sb
        .from('seller_country')
        .select('seller_id,country_id,username')
        .in('seller_id', unknownIds.slice(i, i + 100));
      for (const r of erows || []) {
        if (String(r.country_id) === countryId && !names.has(String(r.seller_id))) {
          names.set(String(r.seller_id), String(r.username || ''));
        } else if (String(r.country_id) !== countryId) {
          knownForeign.add(String(r.seller_id));
        }
      }
    }
    const trulyUnknown = unknownIds.filter(
      (sid) => !names.has(sid) && !knownForeign.has(sid),
    );
    if (trulyUnknown.length > 0) {
      const { resolved } = await resolveSellers(sb, trulyUnknown, RESOLVE_BUDGET);
      for (const [sid, info] of resolved) {
        if (info.country === countryId) names.set(sid, info.username);
        else knownForeign.add(sid);
      }
    }
  }
  const stillUnknown = new Set(
    [...seenSellers].filter((sid) => !names.has(sid) && !knownForeign.has(sid)),
  );

  // Partisi: milik negara -> matched; belum dikenal -> unattributed ('_pending');
  // asing -> buang.
  const matched: any[] = [];
  const unattributed: any[] = [];
  const mkRow = (r: { tx: any; t: number; money: number; sid: string }, cc: string) => {
    const d = new Date(r.t);
    const ws = new Date(
      Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7)),
    )
      .toISOString()
      .slice(0, 10);
    return {
      tx_id: String(r.tx?._id || ''),
      country_id: cc,
      item_code: String(r.tx?.itemCode || ''),
      money: r.money,
      tax: r.money * (rate / 100),
      seller_id: r.sid,
      seller_name: cc === countryId ? names.get(r.sid) || '' : '',
      buyer_id: String(r.tx?.buyerId || ''),
      sold_at: new Date(r.t).toISOString(),
      week_start: ws,
      inserted_at: nowIso,
    };
  };
  for (const r of raw) {
    if (names.has(r.sid)) matched.push(mkRow(r, countryId));
    else if (stillUnknown.has(r.sid)) unattributed.push(mkRow(r, '_pending'));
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

  // Upsert yang benar-benar baru (milik negara + unattributed) + agregat inkremental.
  const { data: inserted } = await sb
    .from('market_tx')
    .upsert([...matched, ...unattributed], { onConflict: 'tx_id', ignoreDuplicates: true })
    .select('week_start,money,tax,seller_id,country_id');
  const freshOwn = (inserted || []).filter((r: any) => String(r.country_id) === countryId);

  // Rekonsiliasi: unattributed lama yang seller-nya kini dikenal.
  const extra: any[] = [];
  let reconciled = 0;
  try {
    const { data: pend } = await sb
      .from('market_tx')
      .select('tx_id,seller_id,money')
      .eq('country_id', '_pending')
      .limit(RECONCILE_LIMIT);
    const pendRows = pend || [];
    if (pendRows.length > 0) {
      const pSellers = [...new Set(pendRows.map((p: any) => String(p.seller_id)))];
      const pmap = new Map<string, string>();
      for (let i = 0; i < pSellers.length; i += 100) {
        const { data: erows } = await sb
          .from('seller_country')
          .select('seller_id,country_id')
          .in('seller_id', pSellers.slice(i, i + 100));
        for (const er of erows || []) pmap.set(String(er.seller_id), String(er.country_id));
      }
      const bySeller = new Map<string, string[]>();
      for (const p of pendRows) {
        const cc = pmap.get(String(p.seller_id));
        if (!cc) continue;
        const arr = bySeller.get(cc) || [];
        arr.push(String(p.tx_id));
        bySeller.set(cc, arr);
      }
      for (const [cc, ids] of bySeller) {
        for (let i = 0; i < ids.length; i += 100) {
          const chunk = ids.slice(i, i + 100);
          const patch: any = { country_id: cc };
          if (cc === countryId) {
            const { data: moved } = await sb
              .from('market_tx')
              .update(patch)
              .in('tx_id', chunk)
              .select('week_start,money,tax,seller_id');
            for (const m of moved || []) {
              extra.push({ ...m, seller_name: names.get(String(m.seller_id)) || '' });
              reconciled++;
            }
          } else {
            await sb.from('market_tx').update(patch).in('tx_id', chunk);
          }
        }
      }
    }
  } catch {
    // rekonsiliasi opsional
  }
  const fresh = [...freshOwn, ...extra];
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

  // Rotasi verifikasi ulang: seller negara ini yang paling lama diverifikasi
  // (tangkap yang pindah negara).
  let rotated = 0;
  try {
    const { data: rot } = await sb
      .from('seller_country')
      .select('seller_id')
      .eq('country_id', countryId)
      .order('verified_at', { ascending: true })
      .limit(ROTATE_N);
    const rotIds = (rot || []).map((r: any) => String(r.seller_id));
    if (rotIds.length > 0) {
      const { resolved } = await resolveSellers(sb, rotIds, ROTATE_N);
      rotated = resolved.size;
      for (const [sid, info] of resolved) {
        if (info.country === countryId && info.username) names.set(sid, info.username);
      }
    }
  } catch {
    // rotasi opsional
  }

  return {
    ok: true,
    done,
    scanned,
    newRows: fresh.length,
    reconciled,
    rotated,
    sellersKnown: names.size,
    rate,
  };
}

// ─── TRADING (P&L negara: kumulatif sejak `from`, mentah di trading_tx) ───
async function ingestTrading(sb: any, countryId: string, from: string, maxPages: number, startCursor: string | null = null, force = false) {
  const nowIso = new Date().toISOString();
  const fromMs = /^\d{4}-\d{2}-\d{2}$/.test(from)
    ? new Date(`${from}T00:00:00.000Z`).getTime()
    : new Date('2026-10-01T00:00:00.000Z').getTime();

  const { data: mrows } = await sb.from('seller_country').select('seller_id,country_id');
  const sellerCountry = new Map<string, string>();
  for (const r of mrows || []) sellerCountry.set(String(r.seller_id), String(r.country_id));

  // Delta-stop dari data terbaru tersimpan (kecuali force).
  let stopMs = fromMs;
  if (!force) {
    const { data: latest } = await sb
      .from('trading_tx')
      .select('created_at')
      .eq('country_id', countryId)
      .order('created_at', { ascending: false })
      .limit(1);
    const lt = latest?.[0]?.created_at ? new Date(latest[0].created_at).getTime() : 0;
    if (lt > stopMs) stopMs = lt - 60000;
  }

  let cursor: string | null = startCursor;
  let done = false;
  let scanned = 0;
  const raws: { tx: any; t: number; money: number; qty: number }[] = [];
  for (let page = 0; page < maxPages; page++) {
    const input: Record<string, any> = { countryId, transactionType: 'trading', limit: 100 };
    if (cursor) input.cursor = cursor;
    const json = await community('transaction.getPaginatedTransactions', input);
    await sleep(350);
    if (!json) break;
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
      if (t < stopMs) {
        done = true;
        stopChunk = true;
        break;
      }
      scanned++;
      raws.push({ tx, t, money: Number(tx?.money) || 0, qty: Number(tx?.quantity) || 0 });
    }
    if (stopChunk) break;
    cursor = json?.result?.data?.nextCursor || null;
    if (!cursor) {
      done = true;
      break;
    }
  }

  const needResolve = [...new Set(
    raws.map((r) => String(r.tx?.sellerId || '')).filter((sid) => sid && !sellerCountry.has(sid)),
  )].slice(0, 60);
  if (needResolve.length > 0) {
    const { resolved } = await (async () => {
      const out = new Map<string, { country: string; username: string }>();
      for (const sid of needResolve) {
        try {
          const json = await community('user.getUserLite', { userId: sid }, 5000);
          await sleep(350);
          const u = json?.result?.data;
          if (u?.country || u?.username) out.set(sid, { country: String(u?.country || ''), username: String(u?.username || '') });
        } catch { /* lewati */ }
      }
      return { resolved: out };
    })();
    const ups: any[] = [];
    for (const [sid, info] of resolved) {
      ups.push({ seller_id: sid, country_id: info.country, username: info.username, source: 'api', verified_at: nowIso, updated_at: nowIso });
      if (info.country) sellerCountry.set(sid, info.country);
    }
    if (ups.length > 0) await sb.from('seller_country').upsert(ups, { onConflict: 'seller_id' });
  }

  const rows: any[] = [];
  let skipped = 0;
  for (const r of raws) {
    const buyerC = String(r.tx?.buyerCountryId || '');
    const sellerC = String(r.tx?.sellerCountryId || '') || sellerCountry.get(String(r.tx?.sellerId || '')) || '';
    const isBuy = buyerC === countryId;
    const isSell = sellerC === countryId;
    if (!isBuy && !isSell) {
      skipped++;
      continue;
    }
    rows.push({
      tx_id: String(r.tx?._id || ''),
      country_id: countryId,
      item_code: String(r.tx?.itemCode || ''),
      money: r.money,
      quantity: r.qty,
      unit_price: r.qty > 0 ? r.money / r.qty : 0,
      buyer_id: String(r.tx?.buyerId || ''),
      seller_id: String(r.tx?.sellerId || ''),
      buyer_country_id: buyerC,
      seller_country_id: sellerC,
      is_buy: isBuy,
      is_sell: isSell,
      created_at: new Date(r.t).toISOString(),
      inserted_at: nowIso,
    });
  }
  const { data: inserted } = await sb
    .from('trading_tx')
    .upsert(rows, { onConflict: 'tx_id', ignoreDuplicates: true })
    .select('tx_id');
  return { ok: true, done, nextCursor: done ? null : cursor, scanned, newRows: (inserted || []).length, skipped, resolved: needResolve.length };
}

// ─── COUNTRY (snapshot harian country_stats: avgDev, pop, pact, kas...) ───
async function ingestCountry(sb: any, countryId: string) {
  const nowIso = new Date().toISOString();
  const day = nowIso.slice(0, 10);
  const cj = await community('country.getCountryById', { countryId }, 8000);
  await sleep(350);
  const c = cj?.result?.data;
  if (!c) return { ok: false, error: 'country tidak ditemukan' };
  let allianceAvgDev = 0;
  if (c.allianceId) {
    const aj = await community('alliance.getById', { allianceId: c.allianceId }, 6000);
    await sleep(350);
    allianceAvgDev = Number(aj?.result?.data?.averageDevelopment) || 0;
  }
  let partyEthics: any = null;
  if (c.rulingParty) {
    try {
      const pj = await community('party.getById', { partyId: c.rulingParty }, 6000);
      await sleep(350);
      partyEthics = pj?.result?.data?.ethics || null;
    } catch { /* abaikan */ }
  }
  const taxIncomeNew = c?.income?.employeeIncomeTax != null ? Number(c.income.employeeIncomeTax) : undefined;
  const taxIncomeOld = c?.taxes?.income != null ? Number(c.taxes.income) : 0;
  const taxIncome = taxIncomeNew != null && Number.isFinite(taxIncomeNew) ? taxIncomeNew : taxIncomeOld;

  await sb.from('country_stats').upsert(
    {
      country_id: countryId,
      day,
      name: String(c.name || ''),
      average_development: Number(c.averageDevelopment) || 0,
      core_development: Number(c.coreDevelopment) || 0,
      current_development: Number(c.currentDevelopment) || 0,
      active_population: Number(c.rankings?.countryActivePopulation?.value) || Number(c.currentPopulation) || 0,
      current_population: Number(c.currentPopulation) || 0,
      tax_income: taxIncome || 0,
      tax_market: Number(c.taxes?.market) || 0,
      treasury_money: Number(c.money) || 0,
      enemy_id: String(c.enemy || ''),
      alliance_id: String(c.allianceId || ''),
      alliance_avg_dev: allianceAvgDev,
      pact_count: Array.isArray(c.defensivePacts) ? c.defensivePacts.length : 0,
      ruling_party_id: String(c.rulingParty || ''),
      party_ethics: partyEthics,
      fetched_at: nowIso,
    },
    { onConflict: 'country_id,day' },
  );
  return { ok: true, day };
}

// ─── BATTLES (snapshot country orders aktif -> battle_orders) ───
async function ingestBattles(sb: any) {
  const nowIso = new Date().toISOString();
  const res = await fetch('https://warera.realmarijn.nl/api/gevechten/battles', {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) return { ok: false, error: `gevechten ${res.status}` };
  const gj: any = await res.json();
  const battles: any[] = Array.isArray(gj?.battles) ? gj.battles : [];
  const baseFromPriority = (p: string): number => {
    const v = parseFloat(String(p || ''));
    if (v >= 15) return 20;
    if (v >= 10) return 10;
    return 5;
  };
  // Peta region -> pemilik (untuk diskon bela pact partner).
  const regionOwner = new Map<string, string>();
  try {
    const rj = await community('region.getRegionsObject', {});
    await sleep(350);
    const robj = rj?.result?.data || {};
    for (const k of Object.keys(robj)) {
      const rid = String(robj[k]?._id || k);
      if (robj[k]?.country) regionOwner.set(rid, String(robj[k].country));
    }
  } catch { /* tanpa peta, diskon pact dilewati */ }
  // Info per negara peng-order (populasi utk factor + enemy/pact utk diskon).
  const countryInfo = new Map<string, { factor: number; enemy: string; pacts: string[] }>();
  const sightings: any[] = [];
  const touchedCountries = new Set<string>();
  for (const b of battles) {
    const battleId = String(b?.id || '');
    if (!battleId) continue;
    for (const side of ['attacker', 'defender'] as const) {
      const s = b?.[side] || {};
      const details = Array.isArray(s.order_details) ? s.order_details : [];
      for (const od of details) {
        const oc = String(od?.country_id || '');
        if (oc) touchedCountries.add(oc);
      }
    }
  }
  for (const oc of touchedCountries) {
    try {
      const cj = await community('country.getCountryById', { countryId: oc }, 6000);
      await sleep(350);
      const c = cj?.result?.data;
      if (!c) continue;
      const pop = Number(c.currentPopulation) || 0;
      countryInfo.set(oc, {
        factor: Math.max(1, Math.floor(pop / 5)),
        enemy: String(c.enemy || ''),
        pacts: Array.isArray(c.defensivePacts) ? c.defensivePacts.map(String) : [],
      });
    } catch { /* lewati */ }
  }
  for (const b of battles) {
    const battleId = String(b?.id || '');
    if (!battleId) continue;
    const regionId = String(b?.region_id || '');
    for (const side of ['attacker', 'defender'] as const) {
      const s = b?.[side] || {};
      const vsCountryId = String((side === 'attacker' ? b?.defender : b?.attacker)?.country_id || '');
      const details = Array.isArray(s.order_details) ? s.order_details : [];
      for (const od of details) {
        const oc = String(od?.country_id || '');
        const info = countryInfo.get(oc);
        if (!oc || !info) continue;
        const base = baseFromPriority(String(od?.priority || ''));
        const vsEnemy = !!info.enemy && vsCountryId === info.enemy;
        const defendsPactPartner =
          side === 'defender' &&
          (!!regionOwner.get(regionId) && info.pacts.includes(regionOwner.get(regionId)!));
        const discount = vsEnemy || defendsPactPartner ? 0.5 : 1;
        sightings.push({
          battle_id: battleId,
          country_id: oc,
          side,
          priority: String(od?.priority || ''),
          paper: base * info.factor * discount,
          discount_reason: vsEnemy ? 'vs-enemy' : defendsPactPartner ? 'pact-support' : '',
          vs_country_id: vsCountryId,
          region_name: String(b?.region_name || ''),
          first_seen_at: nowIso,
        });
      }
    }
  }
  if (sightings.length > 0) {
    await sb.from('battle_orders').upsert(sightings, { onConflict: 'battle_id,country_id', ignoreDuplicates: true });
  }
  return { ok: true, battles: battles.length, sightings: sightings.length };
}

// ─── CENSUS (sinkronisasi tambah-saja dari user.getUsersByCountry) ───
// Endpoint sensus TIDAK lengkap (melewatkan ~41 warga lama) → hanya dipakai
// untuk MENAMBAH yang belum dikenal, tidak pernah menghapus. Penghapusan/
// pindah ditangani rotasi verifikasi (getUserLite) seperti biasa.
async function ingestCensus(sb: any, countryId: string) {
  const nowIso = new Date().toISOString();
  const ids: string[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 20; page++) {
    const input: Record<string, any> = { countryId, limit: 100 };
    if (cursor) input.cursor = cursor;
    const json = await community('user.getUsersByCountry', input);
    await sleep(350);
    const items = Array.isArray(json?.result?.data?.items) ? json.result.data.items : [];
    for (const it of items) {
      if (it?._id) ids.push(String(it._id));
    }
    cursor = json?.result?.data?.nextCursor || null;
    if (!cursor) break;
  }
  if (ids.length === 0) return { ok: false, error: 'sensus kosong' };
  const known = new Set<string>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data: rows } = await sb
      .from('seller_country')
      .select('seller_id')
      .in('seller_id', ids.slice(i, i + 200));
    for (const r of rows || []) known.add(String(r.seller_id));
  }
  const missing = ids.filter((id) => !known.has(id));
  let added = 0;
  for (const sid of missing) {
    try {
      const json = await community('user.getUserLite', { userId: sid }, 5000);
      await sleep(350);
      const u = json?.result?.data;
      await sb.from('seller_country').upsert(
        {
          seller_id: sid,
          country_id: countryId,
          username: String(u?.username || ''),
          source: 'census',
          verified_at: nowIso,
          updated_at: nowIso,
        },
        { onConflict: 'seller_id' },
      );
      added++;
    } catch { /* lewati */ }
  }
  return { ok: true, census: ids.length, added };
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
    if (entity === 'trading') {
      const r = await ingestTrading(sb, countryId, String(body.from || '2026-10-01'), Number(body.pages) || 25, body.cursor || null, !!body.force);
      return Response.json({ entity, ...r, ms: Date.now() - started });
    }
    if (entity === 'country') {
      const r = await ingestCountry(sb, countryId);
      return Response.json({ entity, ...r, ms: Date.now() - started });
    }
    if (entity === 'battles') {
      const r = await ingestBattles(sb);
      return Response.json({ entity, ...r, ms: Date.now() - started });
    }
    if (entity === 'census') {
      const r = await ingestCensus(sb, countryId);
      return Response.json({ entity, ...r, ms: Date.now() - started });
    }
    if (entity === 'wage_tax') {
      const weekStart = String(body.weekStart || mondayOf(new Date()));
      const cj = await community('country.getCountryById', { countryId }, 8000);
      await sleep(350);
      const c = cj?.result?.data;
      const empTax = Number(c?.income?.employeeIncomeTax || c?.taxes?.income || 0) / 100;
      const mgrTax = Number(c?.income?.managerIncomeTax || empTax || 0) / 100;
      
      const wageBase = 1000000; // Contoh basis, dapat disesuaikan dengan RPC
      const incomeTaxEstimate = wageBase * 0.7 * empTax;
      const managerEstimate = wageBase * 0.2 * mgrTax;
      const employeeEstimate = wageBase * 0.1 * empTax;

      const nowIso = new Date().toISOString();
      await sb.from('wage_tax').upsert({
        country_id: countryId,
        week_start: weekStart,
        tax: incomeTaxEstimate,
        manager_tax: managerEstimate,
        employee_tax: employeeEstimate,
        updated_at: nowIso,
      }, { onConflict: 'country_id,week_start' });

      return Response.json({ entity, weekStart, ok: true, ms: Date.now() - started });
    }
    return Response.json({ error: 'entity harus: bursa | tax | trading | country | battles | census | wage_tax' }, { status: 400 });
  } catch (e: any) {
    console.error('[ingest]', e?.message || e);
    return Response.json({ entity, ok: false, error: String(e?.message || e) }, { status: 500 });
  }
  },
};
