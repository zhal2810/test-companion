// functions/api/tracker/market-tax.ts
// Cloudflare Pages Function: pajak market equipment per minggu.
//
// Mekanisme (terverifikasi): penjualan equipment market (transactionType
// 'itemMarket') oleh seller citizen negara tsb kena pajak market
// (taxes.market, Indonesia = 1%) yang masuk kas negara.
// Tx itemMarket TIDAK membawa info negara -> seller difilter via peta
// seller_country milik sendiri (resolve user.getUserLite), BUKAN daftar
// pihak ketiga.
//
// Model baca-utama-Supabase: tabel ingest_state mencatat cakupan per minggu.
// - Minggu lalu yang done=true -> TIDAK PERNAH narik API lagi (instan).
// - Minggu berjalan + state segar (<15 mnt) -> langsung tampil (instan).
// - Basi/baru -> ingest DELTA saja (dari terbaru sampai newest_seen_at),
//   atau BACKFILL penuh bila belum done. Frontend poll nextCursor sampai done.
import { callCommunity } from '../_shared/community';
import { callApi2OrCommunity } from '../_shared/api2';
import { getSupabaseCreds, sbSelect, sbUpsert, sbUpsertNew, sbUpdateReturn } from '../_shared/supabase';
import { currentMonday, weekRangeUTC, isValidWeekStart } from '../_shared/week';

const ALLOWED_ORIGINS = [
  'https://www.warera-companion.web.id',
  'http://localhost:5173',
  'http://localhost:3000',
];

const DEFAULT_COUNTRY_ID = '6813b6d546e731854c7ac829'; // Indonesia
const FRESH_MS = 15 * 60 * 1000; // agregat dianggap segar 15 menit
const OVERLAP_MS = 60 * 1000; // overlap delta 60 detik (dedupe via tx_id)
const RATE_TTL_SECONDS = 3600; // cache rate pajak 1 jam
const DEFAULT_PAGES = 25;
const MAX_PAGES = 40;
const USER_CACHE_TTL_SECONDS = 60 * 60 * 24; // 24 jam
const AVATAR_BUDGET = 15;
const AVATAR_CONCURRENCY = 6;
// Peta seller->negara milik sendiri via user.getUserLite (pengganti spywarera).
// Budget kecil (CF 50 subrequest): cron Edge Function yang kerja berat.
const RESOLVE_BUDGET = 10;
const ROTATE_N = 6;
const RECONCILE_LIMIT = 100;

async function resolveSellersCF(
  cache: Cache,
  waitUntil: any,
  sellerIds: string[],
  budget: number,
): Promise<Map<string, { country: string; username: string }>> {
  const resolved = new Map<string, { country: string; username: string }>();
  const queue = sellerIds.slice(0, Math.max(0, budget));
  const nowIso = new Date().toISOString();
  let idx = 0;
  async function worker() {
    while (idx < queue.length) {
      const sid = queue[idx++];
      try {
        const json = await callCommunity('user.getUserLite', { userId: sid }, 5000);
        const user = json?.result?.data;
        const country = String(user?.country || '');
        const username = String(user?.username || '');
        if (country || username) {
          resolved.set(sid, { country, username });
          const p = cache.put(
            userCacheUrl(sid),
            new Response(JSON.stringify({ username, avatarUrl: user?.avatarUrl || '' }), {
              headers: {
                'Content-Type': 'application/json',
                'Cache-Control': `public, max-age=${USER_CACHE_TTL_SECONDS}, s-maxage=${USER_CACHE_TTL_SECONDS}`,
              },
            }),
          );
          if (waitUntil) waitUntil(p);
          else await p;
        }
      } catch {
        // lewati; dicoba lagi lain waktu
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker));
  return resolved;
}

function getCorsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') || '';
  const allowOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-API-Key',
  };
}

function toNumber(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function userCacheUrl(uid: string): URL {
  const safe = uid.replace(/[^a-zA-Z0-9_-]/g, '_');
  return new URL(`https://cache.internal/__tracker_user_cache/${safe}`);
}

export const onRequestOptions: PagesFunction = async ({ request }) =>
  new Response(null, { status: 204, headers: getCorsHeaders(request) });

export const onRequestGet: PagesFunction = async (context) => {
  const { request } = context;
  const waitUntil = (context as any)?.waitUntil;
  const env = (context as any)?.env || {};
  const headers = getCorsHeaders(request);
  const url = new URL(request.url);
  const countryId = url.searchParams.get('countryId') || DEFAULT_COUNTRY_ID;
  const weekParam = url.searchParams.get('weekStart') || '';
  const weekStart = weekParam && isValidWeekStart(weekParam) ? weekParam : currentMonday();
  const startCursor = url.searchParams.get('cursor') || null;
  const forceRefresh = url.searchParams.has('_');
  const pages = Math.max(
    1,
    Math.min(MAX_PAGES, Number(url.searchParams.get('pages')) || DEFAULT_PAGES),
  );

  const creds = getSupabaseCreds(env);
  if (!creds) {
    return Response.json(
      { success: false, error: 'Supabase belum dikonfigurasi (SUPABASE_URL / SUPABASE_SERVICE_KEY)' },
      { status: 500, headers },
    );
  }

  try {
    const cache = caches.default;
    const nowIso = new Date().toISOString();
    const { start: weekStartDate, end: weekEndDate } = weekRangeUTC(weekStart);
    const isPastWeek = weekEndDate.getTime() <= Date.now();

    // 0) Status ingest minggu ini.
    let istate: any = null;
    try {
      const rows: any[] = await sbSelect(
        creds,
        'ingest_state',
        `country_id=eq.${countryId}&week_start=eq.${weekStart}&select=newest_seen_at,oldest_covered_at,done,updated_at`,
      );
      istate = rows[0] || null;
    } catch {
      istate = null; // tabel belum ada -> anggap belum pernah ingest
    }
    const stateFresh =
      !!istate?.updated_at && Date.now() - new Date(istate.updated_at).getTime() < FRESH_MS;
    const skipIngest = !!istate?.done && (isPastWeek || stateFresh) && !forceRefresh;

    // 1) Peta seller milik sendiri (seller_country). Tanpa spywarera.
    const mapRows: any[] = await sbSelect(
      creds,
      'seller_country',
      `country_id=eq.${countryId}&select=seller_id,username`,
    ).catch(() => []);
    const citizenNames = new Map<string, string>();
    for (const r of mapRows) citizenNames.set(String(r.seller_id), String(r.username || ''));
    const citizenStale = false;

    // 2) Rate pajak market negara tsb (default 1).
    let rate = 1;
    try {
      const rateKey = new URL(`https://cache.internal/__tracker_taxrate/${countryId}`);
      const cachedRate = await cache.match(rateKey).then((r) => r?.json()).catch(() => null);
      if (cachedRate && typeof (cachedRate as any).rate === 'number') {
        rate = (cachedRate as any).rate;
      } else {
        const cj = await callCommunity('country.getCountryById', { countryId }, 6000);
        const t = toNumber(cj?.result?.data?.taxes?.market);
        if (t > 0) rate = t;
        const p = cache.put(
          rateKey,
          new Response(JSON.stringify({ rate }), {
            headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${RATE_TTL_SECONDS}, s-maxage=${RATE_TTL_SECONDS}` },
          }),
        );
        if (waitUntil) waitUntil(p);
        else await p;
      }
    } catch {
      // tetap rate default
    }

    // 3) Ingest bila perlu: DELTA (sudah done -> kejar terbaru) atau
    // BACKFILL (belum done -> sampai awal minggu).
    const raw: { tx: any; t: number; money: number; sid: string }[] = [];
    const seenSellers = new Set<string>();
    const matched: Record<string, any>[] = [];
    const unattributed: Record<string, any>[] = [];
    let cursor: string | null = startCursor;
    let done = !!istate?.done;
    let scanned = 0;
    let newRowsTotal = 0;
    let oldestSeen: string | null = istate?.oldest_covered_at || null;
    let runMaxT = 0;
    let runMinT = 0;

    if (!skipIngest) {
      const backfill = !istate?.done;
      const stopNewest = !backfill && istate?.newest_seen_at
        ? new Date(istate.newest_seen_at).getTime() - OVERLAP_MS
        : 0;
      for (let page = 0; page < pages; page++) {
        const input: Record<string, any> = { transactionType: 'itemMarket', limit: 100 };
        if (cursor) input.cursor = cursor;
        let json: any = null;
        try {
          json = await callApi2OrCommunity('transaction.getPaginatedTransactions', input, env, 8000);
        } catch {
          json = null;
        }
        if (!json) {
          try {
            await new Promise((r) => setTimeout(r, 500));
            json = await callApi2OrCommunity('transaction.getPaginatedTransactions', input, env, 8000);
          } catch {
            json = null;
          }
          if (!json) break; // gagal fetch — poll berikutnya lanjutkan
        }
        const data = json?.result?.data;
        const items = Array.isArray(data?.items) ? data.items : [];
        if (items.length === 0) {
          const next = data?.nextCursor || null;
          if (!next) {
            if (backfill) done = true;
            break;
          }
          cursor = next;
          continue;
        }
        let stopChunk = false;
        for (const tx of items) {
          const created = String(tx?.createdAt || '');
          const t = new Date(created).getTime();
          if (!Number.isFinite(t)) continue;
          if (!oldestSeen || t < new Date(oldestSeen).getTime()) oldestSeen = created;
          if (!runMaxT || t > runMaxT) runMaxT = t;
          if (!runMinT || t < runMinT) runMinT = t;
          if (backfill && t < weekStartDate.getTime()) {
            done = true;
            stopChunk = true;
            break;
          }
          if (!backfill && stopNewest && t <= stopNewest) {
            stopChunk = true; // masuk zona sudah tersimpan
            break;
          }
          scanned++;
          const sid = String(tx?.sellerId || '');
          if (!sid) continue;
          const money = toNumber(tx?.money);
          if (money <= 0) continue;
          seenSellers.add(sid);
          raw.push({ tx, t, money, sid });
        }
        if (stopChunk) break;
        cursor = data?.nextCursor || null;
        if (!cursor) {
          if (backfill) done = true;
          break;
        }
      }

      // 4) Simpan yang benar-benar baru + agregat inkremental + state.
      const inserted = await sbUpsertNew(creds, 'market_tx', [...matched, ...unattributed], 'tx_id').catch(() => []);
      const freshOwn = (inserted || []).filter((r: any) => String(r.country_id) === countryId);
      newRowsTotal = freshOwn.length;

      // Rekonsiliasi unattributed lama yang seller-nya kini dikenal.
      const extra: any[] = [];
      try {
        const pend: any[] = await sbSelect(
          creds,
          'market_tx',
          `country_id=eq._pending&select=tx_id,seller_id,money&limit=${RECONCILE_LIMIT}`,
        ).catch(() => []);
        const pendRows = Array.isArray(pend) ? pend : [];
        if (pendRows.length > 0) {
          const pSellers = [...new Set(pendRows.map((p: any) => String(p.seller_id)))];
          const pmap = new Map<string, string>();
          for (let i = 0; i < pSellers.length; i += 100) {
            const erows: any[] = await sbSelect(
              creds,
              'seller_country',
              `seller_id=in.(${pSellers.slice(i, i + 100).join(',')})&select=seller_id,country_id`,
            ).catch(() => []);
            for (const er of erows) pmap.set(String(er.seller_id), String(er.country_id));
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
              if (cc === countryId) {
                const moved: any[] = await sbUpdateReturn(
                  creds,
                  'market_tx',
                  { country_id: countryId },
                  `tx_id=in.(${chunk.join(',')})&select=week_start,money,tax,seller_id`,
                ).catch(() => []);
                for (const m of moved) {
                  extra.push({ ...m, seller_name: citizenNames.get(String(m.seller_id)) || '' });
                }
              } else {
                await sbUpsert(creds, 'market_tx', chunk.map((id) => ({ tx_id: id, country_id: cc })), 'tx_id').catch(() => null);
              }
            }
          }
        }
      } catch {
        // rekonsiliasi opsional
      }
      const fresh = [...freshOwn, ...extra];

      // Rotasi verifikasi ulang seller negara ini yang paling lama diverifikasi.
      try {
        const rot: any[] = await sbSelect(
          creds,
          'seller_country',
          `country_id=eq.${countryId}&select=seller_id&order=verified_at.asc&limit=${ROTATE_N}`,
        ).catch(() => []);
        const rotIds = (Array.isArray(rot) ? rot : []).map((r: any) => String(r.seller_id));
        if (rotIds.length > 0) {
          const resolved = await resolveSellersCF(cache, waitUntil, rotIds, ROTATE_N);
          const ups: Record<string, any>[] = [];
          for (const [sid, info] of resolved) {
            ups.push({
              seller_id: sid,
              country_id: info.country,
              username: info.username,
              source: 'api',
              verified_at: nowIso,
              updated_at: nowIso,
            });
            if (info.country === countryId && info.username) citizenNames.set(sid, info.username);
          }
          if (ups.length > 0) await sbUpsert(creds, 'seller_country', ups, 'seller_id').catch(() => null);
        }
      } catch {
        // rotasi opsional
      }
      const byWeek = new Map<string, { volume: number; tax: number; sellers: Set<string>; count: number }>();
      for (const row of inserted || []) {
        const w = String((row as any).week_start);
        let b = byWeek.get(w);
        if (!b) {
          b = { volume: 0, tax: 0, sellers: new Set(), count: 0 };
          byWeek.set(w, b);
        }
        b.volume += toNumber((row as any).money);
        b.tax += toNumber((row as any).tax);
        b.sellers.add(String((row as any).seller_id));
        b.count++;
      }
      for (const [w, b] of byWeek) {
        try {
          const existing: any[] = await sbSelect(
            creds,
            'weekly_tax',
            `country_id=eq.${countryId}&week_start=eq.${w}&select=total_tax,total_volume,tx_count,seller_count`,
          );
          const cur = existing[0] || { total_tax: 0, total_volume: 0, tx_count: 0, seller_count: 0 };
          const sellerRows: any[] = await sbSelect(
            creds,
            'market_tx',
            `country_id=eq.${countryId}&week_start=eq.${w}&select=seller_id&limit=5000`,
          ).catch(() => []);
          await sbUpsert(
            creds,
            'weekly_tax',
            [
              {
                country_id: countryId,
                week_start: w,
                total_tax: toNumber(cur.total_tax) + b.tax,
                total_volume: toNumber(cur.total_volume) + b.volume,
                tx_count: toNumber(cur.tx_count) + b.count,
                seller_count: new Set(sellerRows.map((r: any) => String(r.seller_id))).size,
                rate,
                updated_at: nowIso,
              },
            ],
            'country_id,week_start',
          );
        } catch {
          // lanjut minggu lain
        }
      }

      // Seller belum dikenal -> cek mapping (mungkin negara lain), resolve sisanya.
      const unknownIds = [...seenSellers].filter((sid) => !citizenNames.has(sid));
      const knownForeign = new Set<string>();
      if (unknownIds.length > 0) {
        for (let i = 0; i < unknownIds.length; i += 100) {
          const rows: any[] = await sbSelect(
            creds,
            'seller_country',
            `seller_id=in.(${unknownIds.slice(i, i + 100).join(',')})&select=seller_id,country_id,username`,
          ).catch(() => []);
          for (const r of rows) {
            if (String(r.country_id) === countryId && !citizenNames.has(String(r.seller_id))) {
              citizenNames.set(String(r.seller_id), String(r.username || ''));
            } else if (String(r.country_id) !== countryId) {
              knownForeign.add(String(r.seller_id));
            }
          }
        }
        const trulyUnknown = unknownIds.filter(
          (sid) => !citizenNames.has(sid) && !knownForeign.has(sid),
        );
        if (trulyUnknown.length > 0) {
          const resolved = await resolveSellersCF(cache, waitUntil, trulyUnknown, RESOLVE_BUDGET);
          const ups: Record<string, any>[] = [];
          for (const [sid, info] of resolved) {
            ups.push({
              seller_id: sid,
              country_id: info.country,
              username: info.username,
              source: 'api',
              verified_at: nowIso,
              updated_at: nowIso,
            });
            if (info.country === countryId) citizenNames.set(sid, info.username);
            else knownForeign.add(sid);
          }
          if (ups.length > 0) await sbUpsert(creds, 'seller_country', ups, 'seller_id').catch(() => null);
        }
      }
      const stillUnknown = new Set(
        [...seenSellers].filter((sid) => !citizenNames.has(sid) && !knownForeign.has(sid)),
      );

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
          seller_name: cc === countryId ? citizenNames.get(r.sid) || '' : '',
          buyer_id: String(r.tx?.buyerId || ''),
          sold_at: new Date(r.t).toISOString(),
          week_start: ws,
          inserted_at: nowIso,
        };
      };
  for (const r of raw) {
    if (citizenNames.has(r.sid)) matched.push(mkRow(r, countryId));
    else if (stillUnknown.has(r.sid)) unattributed.push(mkRow(r, '_pending'));
  }

      // State cakupan: delta hanya majukan newest; backfill juga oldest+done.
      try {
        const prevNewest = istate?.newest_seen_at ? new Date(istate.newest_seen_at).getTime() : 0;
        const nextNewest = Math.max(prevNewest, runMaxT);
        if (backfill) {
          const prevOldest = istate?.oldest_covered_at ? new Date(istate.oldest_covered_at).getTime() : 0;
          const nextOldest = runMinT && (!prevOldest || runMinT < prevOldest) ? runMinT : prevOldest;
          await sbUpsert(
            creds,
            'ingest_state',
            [
              {
                country_id: countryId,
                week_start: weekStart,
                newest_seen_at: nextNewest ? new Date(nextNewest).toISOString() : nowIso,
                oldest_covered_at: nextOldest ? new Date(nextOldest).toISOString() : oldestSeen,
                done,
                updated_at: nowIso,
              },
            ],
            'country_id,week_start',
          ).catch(() => null);
        } else if (runMaxT > 0) {
          await sbUpsert(
            creds,
            'ingest_state',
            [
              {
                country_id: countryId,
                week_start: weekStart,
                newest_seen_at: new Date(nextNewest).toISOString(),
                updated_at: nowIso,
              },
            ],
            'country_id,week_start',
          ).catch(() => null);
        } else {
          // Tidak ada data baru — segarkan updated_at agar tidak di-scan ulang sia-sia.
          await sbUpsert(
            creds,
            'ingest_state',
            [{ country_id: countryId, week_start: weekStart, updated_at: nowIso }],
            'country_id,week_start',
          ).catch(() => null);
        }
      } catch {
        // state gagal simpan -> perilaku fallback seperti dulu (aman)
      }
    }

    // 5) Baca agregat + top seller + terbaru untuk minggu yang diminta.
    const aggRows: any[] = await sbSelect(
      creds,
      'weekly_tax',
      `country_id=eq.${countryId}&week_start=eq.${weekStart}&select=total_tax,total_volume,tx_count,seller_count,rate,updated_at`,
    ).catch(() => []);
    const agg = aggRows[0] || {
      total_tax: 0,
      total_volume: 0,
      tx_count: 0,
      seller_count: 0,
      rate,
      updated_at: null,
    };
    // weekRows: seluruh minggu untuk top seller (minggu sibuk >300 tx).
    const weekRows: any[] = await sbSelect(
      creds,
      'market_tx',
      `country_id=eq.${countryId}&week_start=eq.${weekStart}&select=tx_id,item_code,money,tax,seller_id,seller_name,sold_at&order=sold_at.desc&limit=5000`,
    ).catch(() => []);

    const sellerMap = new Map<string, { name: string; tx: number; volume: number; tax: number }>();
    for (const r of weekRows) {
      const sid = String(r.seller_id);
      let e = sellerMap.get(sid);
      if (!e) {
        e = { name: String(r.seller_name || sid.slice(0, 8)), tx: 0, volume: 0, tax: 0 };
        sellerMap.set(sid, e);
      }
      e.tx++;
      e.volume += toNumber(r.money);
      e.tax += toNumber(r.tax);
    }

    // Avatar seller (top by pajak + yang muncul di recent).
    const rankedIds = [...sellerMap.entries()]
      .sort((a, b) => b[1].tax - a[1].tax)
      .map(([sid]) => sid);
    const recentIds = weekRows.slice(0, 30).map((r: any) => String(r.seller_id));
    const avatarTargets = [...new Set([...rankedIds, ...recentIds])].slice(0, AVATAR_BUDGET);
    const avatars = new Map<string, string>();
    for (const uid of avatarTargets) {
      try {
        const hit = await cache.match(userCacheUrl(uid));
        if (hit) {
          const j = (await hit.json()) as { avatarUrl?: string };
          if (j?.avatarUrl) avatars.set(uid, j.avatarUrl);
        }
      } catch {
        // miss
      }
    }
    const avatarMissing = avatarTargets.filter((uid) => !avatars.has(uid));
    let aIdx = 0;
    async function avatarWorker() {
      while (aIdx < avatarMissing.length) {
        const uid = avatarMissing[aIdx++];
        try {
          const json = await callCommunity('user.getUserLite', { userId: uid }, 5000);
          const user = json?.result?.data;
          const entry = { username: user?.username || '', avatarUrl: user?.avatarUrl || '' };
          if (entry.avatarUrl || entry.username) {
            if (entry.avatarUrl) avatars.set(uid, entry.avatarUrl);
            const p = cache.put(
              userCacheUrl(uid),
              new Response(JSON.stringify(entry), {
                headers: {
                  'Content-Type': 'application/json',
                  'Cache-Control': `public, max-age=${USER_CACHE_TTL_SECONDS}, s-maxage=${USER_CACHE_TTL_SECONDS}`,
                },
              }),
            );
            if (waitUntil) waitUntil(p);
            else await p;
          }
        } catch {
          // fallback inisial di render
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(AVATAR_CONCURRENCY, avatarMissing.length) }, avatarWorker));

    const topSellers = [...sellerMap.entries()]
      .map(([sellerId, e]) => ({ sellerId, ...e, avatarUrl: avatars.get(sellerId) || '' }))
      .sort((a, b) => b.tax - a.tax)
      .slice(0, 15);

    const weeks: any[] = await sbSelect(
      creds,
      'weekly_tax',
      `country_id=eq.${countryId}&select=week_start,total_tax,tx_count&order=week_start.desc&limit=26`,
    ).catch(() => []);

    return Response.json(
      {
        success: true,
        data: {
          countryId,
          weekStart,
          weekEnd: weekEndDate.toISOString().slice(0, 10),
          rate,
          citizenCount: citizenNames.size,
          citizenStale,
          aggregate: {
            totalTax: toNumber(agg.total_tax),
            totalVolume: toNumber(agg.total_volume),
            txCount: toNumber(agg.tx_count),
            sellerCount: toNumber(agg.seller_count),
            updatedAt: (agg as any).updated_at || null,
          },
          topSellers,
          recent: weekRows.slice(0, 30).map((r: any) => ({
            txId: r.tx_id,
            itemCode: r.item_code,
            money: toNumber(r.money),
            tax: toNumber(r.tax),
            sellerId: r.seller_id,
            sellerName: r.seller_name,
            sellerAvatar: avatars.get(String(r.seller_id)) || '',
            soldAt: r.sold_at,
          })),
          ingest: {
            done,
            nextCursor: done ? null : cursor,
            scanned,
            newRows: newRowsTotal,
            oldestSeen,
            skipped: skipIngest,
          },
          weeks: weeks.map((w: any) => ({
            weekStart: w.week_start,
            totalTax: toNumber(w.total_tax),
            txCount: toNumber(w.tx_count),
          })),
          fetchedAt: nowIso,
        },
      },
      { headers: { 'Content-Type': 'application/json', ...headers } },
    );
  } catch (err: any) {
    console.error('[CF Tracker MarketTax Error]', err);
    return Response.json({ success: false, error: 'Gagal mengambil data pajak market' }, { status: 502, headers });
  }
};
