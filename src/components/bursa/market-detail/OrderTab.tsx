import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import OrderBook from '../../OrderBook';
import { formatPrice } from '../../../utils/priceHelper';
import { getMuById } from '../../../api/trackerApi';
import { getCountryMap, isoForCountry, flagImgUrl, type CountryInfo } from '../../../utils/countryFlag';
import { DEFAULT_USERNAME, DEFAULT_USER_ID } from '../../../config/appDefaults';
import { logger } from '../../../core/logger';
import type { MarketOrder } from '../../../api/apiClient';

interface OrderTabProps {
  marketOrders: { buyOrders: MarketOrder[]; sellOrders: MarketOrder[] };
  loading: boolean;
  error: string;
}

export default function OrderTab({ marketOrders, loading, error }: OrderTabProps) {
  const [depthMuNames, setDepthMuNames] = useState<Record<string, string>>({});
  const [depthExpand, setDepthExpand] = useState<Record<string, boolean>>({});
  const [depthQuery, setDepthQuery] = useState('');
  const [countryInfo, setCountryInfo] = useState<Record<string, CountryInfo>>({});

  useEffect(() => {
    getCountryMap().then(setCountryInfo).catch(() => {});
  }, []);

  useEffect(() => {
    const ids = [...new Set(
      [...marketOrders.buyOrders, ...marketOrders.sellOrders]
        .map((o) => String(o?.mu || ''))
        .filter(Boolean),
    )];
    if (ids.length === 0) return;
    let aliases: Record<string, string> = {};
    try {
      const raw = JSON.parse(localStorage.getItem('warera_mu_alias') || '{}');
      if (raw && typeof raw === 'object') aliases = raw;
    } catch {
      aliases = {};
    }
    const known: Record<string, string> = {};
    const missing = ids.filter((id) => {
      if (typeof aliases[id] === 'string' && aliases[id]) {
        known[id] = aliases[id];
        return false;
      }
      return true;
    });
    if (Object.keys(known).length > 0) setDepthMuNames((p) => ({ ...p, ...known }));
    if (missing.length === 0) return;
    let cancelled = false;
    (async () => {
      const got: Record<string, string> = {};
      await Promise.all(missing.map(async (id) => {
        try {
          const result = await getMuById<{ name?: string; title?: string }>(id);
          if (result.success) {
            const data = result.data;
            const nm = data?.name || data?.title;
            if (nm) got[id] = String(nm);
          } else {
            logger.warn('API_REQUEST', `load MU detail failed: ${id}`, result.details);
          }
        } catch (err) {
          logger.error('SYS_ERROR', `failed loading MU detail: ${id}`, err);
        }
      }));
      if (cancelled || Object.keys(got).length === 0) return;
      setDepthMuNames((p) => ({ ...p, ...got }));
      try {
        localStorage.setItem('warera_mu_alias', JSON.stringify({ ...aliases, ...got }));
      } catch (err) {
        logger.warn('SYS_ERROR', 'failed saving MU alias cache', err);
      }
    })();
    return () => { cancelled = true; };
  }, [marketOrders]);

  const selfIdentity = useMemo(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('warera_config') || '{}');
      const username = String(saved.username || DEFAULT_USERNAME || '').toLowerCase();
      const userId = String(saved.userId || saved.user?._id || DEFAULT_USER_ID || '');
      return { username, userId };
    } catch {
      return { username: String(DEFAULT_USERNAME || '').toLowerCase(), userId: String(DEFAULT_USER_ID || '') };
    }
  }, []);

  const depth = (() => {
    const agg = (orders: MarketOrder[], desc: boolean) => {
      const m = new Map<number, { qty: number; n: number }>();
      for (const o of orders) {
        const p = Number(o?.price);
        const q = Number(o?.quantity) || 0;
        if (!Number.isFinite(p) || p <= 0) continue;
        const e = m.get(p) || { qty: 0, n: 0 };
        e.qty += q; e.n += 1; m.set(p, e);
      }
      const rows = [...m.entries()].map(([price, e]) => ({ price, ...e }));
      rows.sort((a, b) => (desc ? b.price - a.price : a.price - b.price));
      let cum = 0;
      return rows.map((r) => ({ ...r, depth: (cum += r.qty) }));
    };
    const buyDepth = agg(marketOrders.buyOrders, true);
    const sellDepth = agg(marketOrders.sellOrders, false);
    if (buyDepth.length === 0 && sellDepth.length === 0) return null;

    const sortSide = (list: MarketOrder[], desc: boolean) => [...list].sort((a, b) =>
      (desc ? Number(b?.price) - Number(a?.price) : Number(a?.price) - Number(b?.price)) ||
      (new Date(a?.offerAt || 0).getTime() - new Date(b?.offerAt || 0).getTime()));
    const sBuyAll = sortSide(marketOrders.buyOrders, true);
    const sSellAll = sortSide(marketOrders.sellOrders, false);
    const qnorm = depthQuery.trim().toLowerCase();
    const matchOrder = (o: MarketOrder): boolean => {
      const uid = String(o?.user || '');
      const nm = String(o?.username || '').toLowerCase();
      if (qnorm) {
        const nameMatch = nm.length > 0 && nm.includes(qnorm);
        const idMatch = uid.length > 0 && (uid === qnorm || uid.toLowerCase().startsWith(qnorm));
        return nameMatch || idMatch;
      }
      if (selfIdentity.userId && uid === selfIdentity.userId) return true;
      return !!selfIdentity.username && !!nm && nm === selfIdentity.username;
    };
    const hotIds = new Set<string>();
    [...marketOrders.buyOrders, ...marketOrders.sellOrders].forEach((o) => {
      if (matchOrder(o)) {
        hotIds.add(String(o?.user || ''));
        if (o?.username) hotIds.add(String(o.username).toLowerCase());
      }
    });
    const buyMax = Math.max(1, buyDepth.length ? buyDepth[buyDepth.length - 1].depth : 0);
    const sellMax = Math.max(1, sellDepth.length ? sellDepth[sellDepth.length - 1].depth : 0);
    const fmtQty = (v: number) => Math.round(v).toLocaleString('id-ID');
    const numCls = 'px-2 py-[3px] text-right text-[8px] font-mono tabular-nums whitespace-nowrap overflow-hidden text-ellipsis';
    const bidRows = buyDepth.map((r) => (
      <tr
        key={r.price}
        className="border-b border-slate-800/25 [content-visibility:auto] [contain-intrinsic-size:auto_24px]"
        style={{ background: `linear-gradient(to right, rgb(16 185 129 / 0.15) ${(r.depth / buyMax) * 100}%, transparent ${(r.depth / buyMax) * 100}%)` }}
      >
        <td className="px-2 py-[3px] text-left text-[8px] font-mono tabular-nums whitespace-nowrap overflow-hidden text-ellipsis text-slate-500">{fmtQty(r.depth)}</td>
        <td className={`${numCls} text-slate-300`}>{fmtQty(r.qty)}</td>
        <td className={`${numCls} font-black text-emerald-400`}>{formatPrice(r.price)}</td>
        <td className={`${numCls} text-slate-400`}>{r.n}</td>
        <td className={`${numCls} text-slate-200`}>{fmtQty(r.price * r.qty)}</td>
      </tr>
    ));
    const askRows = sellDepth.map((r) => (
      <tr
        key={r.price}
        className="border-b border-slate-800/25 [content-visibility:auto] [contain-intrinsic-size:auto_24px]"
        style={{ background: `linear-gradient(to left, rgb(244 63 94 / 0.15) ${(r.depth / sellMax) * 100}%, transparent ${(r.depth / sellMax) * 100}%)` }}
      >
        <td className={`${numCls} text-slate-200`}>{fmtQty(r.price * r.qty)}</td>
        <td className={`${numCls} text-slate-400`}>{r.n}</td>
        <td className={`${numCls} font-black text-rose-400`}>{formatPrice(r.price)}</td>
        <td className={`${numCls} text-slate-300`}>{fmtQty(r.qty)}</td>
        <td className={`${numCls} text-slate-500`}>{fmtQty(r.depth)}</td>
      </tr>
    ));
    const headCls = 'px-2 py-1 text-right text-[8px] uppercase tracking-wider font-bold text-slate-500 whitespace-nowrap';

    const sideLines = (() => {
      const posOf = (sorted: MarketOrder[]) => {
        const out: string[] = [];
        sorted.forEach((o, i) => {
          if (hotIds.has(String(o?.user || ''))) out.push(`#${i + 1} @${formatPrice(Number(o?.price))}`);
        });
        return out;
      };
      const bPos = posOf(sBuyAll);
      const sPos = posOf(sSellAll);
      if (bPos.length === 0 && sPos.length === 0) return null;
      return (
        <div className="mt-1 text-[9px] font-mono text-sky-300 bg-sky-500/5 border border-sky-500/20 rounded-md px-2 py-1 break-words">
          {qnorm ? `“${depthQuery.trim()}”` : 'Ordermu'}: {[
            bPos.length > 0 ? `BID ${bPos.join(' · ')}` : '',
            sPos.length > 0 ? `ASK ${sPos.join(' · ')}` : '',
          ].filter(Boolean).join('  |  ')}
        </div>
      );
    })();

    const volumeBar = (() => {
      const totBuy = buyDepth.reduce((s, r) => s + r.qty, 0);
      const totSell = sellDepth.reduce((s, r) => s + r.qty, 0);
      const tot = totBuy + totSell;
      const buyPct = tot > 0 ? (totBuy / tot) * 100 : 50;
      const fmtC = (v: number) => v >= 1000000 ? `${(v / 1000000).toFixed(1)}M` : v >= 1000 ? `${(v / 1000).toFixed(1)}K` : `${Math.round(v)}`;
      const segLabel = (pct: number, v: number) => {
        if (pct >= 25) return `${pct.toFixed(0)}% · ${fmtC(v)}`;
        if (pct >= 15) return `${pct.toFixed(0)}%`;
        return '';
      };
      return (
        <div className="flex h-4 rounded-full overflow-hidden mt-1.5 bg-slate-800/60" title={`Bid ${fmtQty(totBuy)} vs Ask ${fmtQty(totSell)}`}>
          <div className="bg-emerald-500/80 flex items-center justify-center" style={{ width: `${buyPct}%` }}>
            <span className="text-[8px] font-black font-mono text-white/90 whitespace-nowrap px-1">{segLabel(buyPct, totBuy)}</span>
          </div>
          <div className="bg-rose-500/80 flex items-center justify-center" style={{ width: `${100 - buyPct}%` }}>
            <span className="text-[8px] font-black font-mono text-white/90 whitespace-nowrap px-1">{segLabel(100 - buyPct, totSell)}</span>
          </div>
        </div>
      );
    })();

    const attribution = (() => {
      const fmtK = (v: number) => v >= 1000
        ? `${parseFloat((v / 1000).toFixed(1)).toLocaleString('id-ID')}K`
        : Math.round(v).toLocaleString('id-ID');
      const isMu = (o: MarketOrder) => !!String(o?.mu || '');
      const isCountry = (o: MarketOrder) => !isMu(o) && !!String(o?.country || '');
      const byKey = (list: MarketOrder[], keyFn: (o: MarketOrder) => string, desc: boolean) => {
        const m = new Map<string, { qty: number; money: number; best: number; ids: string[] }>();
        for (const o of list) {
          const k = keyFn(o);
          if (!k) continue;
          const q = Number(o?.quantity) || 0;
          const p = Number(o?.price) || 0;
          const e = m.get(k) || { qty: 0, money: 0, best: desc ? 0 : Infinity, ids: [] as string[] };
          e.qty += q;
          e.money += p * q;
          e.best = desc ? Math.max(e.best, p) : Math.min(e.best, p);
          if (o?._id) e.ids.push(String(o._id));
          m.set(k, e);
        }
        return [...m.entries()]
          .map(([key, e]) => ({ key, qty: e.qty, avg: e.qty > 0 ? e.money / e.qty : 0, best: e.best, ids: e.ids }))
          .sort((a, b) => (desc ? b.best - a.best : a.best - b.best) || b.qty - a.qty);
      };
      const muLabel = (id: string) => depthMuNames[id] || `${id.slice(0, 6)}…`;
      const userNameOf = (list: MarketOrder[], id: string) => {
        const o = list.find((x) => String(x?.user || '') === id);
        return String(o?.username || o?.user || id).slice(0, 16) || id.slice(0, 8);
      };
      const group = (
        side: 'bid' | 'ask',
        kind: 'personal' | 'mu' | 'country',
        title: string,
        total: number,
        countLabel: string,
        detail: { key: string; icon: ReactNode; name: string; qty: number; avg: number; hot?: boolean; rank: string }[],
      ) => {
        const gk = `${side}:${kind}`;
        const open = !!depthExpand[gk];
        return (
          <div>
            <button
              onClick={() => setDepthExpand((p) => ({ ...p, [gk]: !p[gk] }))}
              className="w-full flex items-center justify-between gap-1 cursor-pointer"
            >
              <span className="text-[8px] uppercase tracking-wider text-slate-600 font-bold">
                {open ? '▾' : '▸'} {title}
              </span>
              <span className="text-[8px] font-mono text-slate-500">{countLabel}</span>
              <span className="text-[10px] font-mono font-black text-slate-200">{fmtK(total)}</span>
            </button>
            {open && detail.length > 0 && (
              <div className="mt-0.5 space-y-px max-h-28 overflow-y-auto">
                {detail.map((d) => (
                  <div key={d.key} className={`flex items-center gap-2 text-[9px] font-mono rounded px-0.5 [content-visibility:auto] [contain-intrinsic-size:auto_20px] ${d.hot ? 'bg-sky-500/10 outline outline-1 outline-sky-500/30' : ''}`}>
                    <span className="text-slate-500 shrink-0 min-w-[52px]" title="Posisi di depth">{d.rank}</span>
                    {d.icon}
                    <span className="flex-1 truncate min-w-0 text-slate-300">{d.name}</span>
                    <span className="text-slate-600 shrink-0 min-w-[64px] text-right">@{d.avg > 0 ? formatPrice(d.avg) : '—'}</span>
                    <span className="text-slate-400 shrink-0 min-w-[44px] text-right">{fmtK(d.qty)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      };
      const sideBlock = (side: 'bid' | 'ask', list: MarketOrder[]) => {
        const desc = side === 'bid';
        const ranked = [...list].sort((a, b) =>
          (desc ? Number(b?.price) - Number(a?.price) : Number(a?.price) - Number(b?.price)) ||
          (new Date(a?.offerAt || 0).getTime() - new Date(b?.offerAt || 0).getTime()));
        const rankById = new Map<string, number>();
        ranked.forEach((o, i) => {
          const id = String(o?._id || '');
          if (id && !rankById.has(id)) rankById.set(id, i + 1);
        });
        const rankOf = (ids: string[]): string => {
          const rs = [...new Set(
            ids.map((id) => rankById.get(id)).filter((n): n is number => typeof n === 'number'),
          )].sort((a, b) => a - b);
          if (rs.length === 0) return '—';
          if (rs.length === 1) return `#${rs[0]}`;
          return `#${rs[0]}–${rs[rs.length - 1]}`;
        };
        const muRows = byKey(list, (o) => String(o?.mu || '').trim(), desc).filter((r) => !!r.key);
        const cRows = byKey(list, (o) => (isMu(o) ? '' : String(o?.country || '').trim()), desc).filter((r) => !!r.key);
        const pRows = byKey(
          list.filter((o) => !isMu(o) && !isCountry(o)),
          (o) => String(o?.user || ''),
          desc,
        );
        const minRankOf = (ids: string[]): number => {
          const rs = ids
            .map((id) => rankById.get(id))
            .filter((n): n is number => typeof n === 'number');
          return rs.length > 0 ? Math.min(...rs) : Infinity;
        };
        const pRowsShown = pRows.filter((r) => minRankOf(r.ids) > 10);
        const pTotal = pRows.reduce((s, r) => s + r.qty, 0);
        const muTotal = muRows.reduce((s, r) => s + r.qty, 0);
        const cTotal = cRows.reduce((s, r) => s + r.qty, 0);
        return (
          <div className="space-y-1">
            <div className={`text-[8px] font-black uppercase tracking-wider mb-0.5 ${side === 'bid' ? 'text-emerald-500/80' : 'text-rose-500/80'}`}>
              {side === 'bid' ? 'Bid · user total' : 'Ask · user total'}
            </div>
            {group(side, 'personal', 'Personal', pTotal, `${pRowsShown.length} orang`,
              pRowsShown.slice(0, 8).map((r) => ({
                key: r.key, icon: null, name: userNameOf(list, r.key), qty: r.qty, avg: r.avg,
                hot: hotIds.has(r.key) || hotIds.has(userNameOf(list, r.key).toLowerCase()),
                rank: rankOf(r.ids),
              })))}
            {pRowsShown.length === 0 && (
              <div className="text-[8px] font-mono text-slate-600">semua sudah di book ↑</div>
            )}
            {group(side, 'mu', 'MU', muTotal, `${muRows.length} MU`,
              muRows.map((r) => ({
                key: r.key, icon: null, name: muLabel(r.key), qty: r.qty, avg: r.avg,
                hot: hotIds.has(r.key) || hotIds.has(muLabel(r.key).toLowerCase()),
                rank: rankOf(r.ids),
              })))}
            {group(side, 'country', 'Country', cTotal, `${cRows.length} negara`,
              cRows.map((r) => {
                const info = countryInfo[r.key];
                const iso = info ? isoForCountry(info.code, info.name) : '';
                return {
                  key: r.key,
                  icon: iso ? <img src={flagImgUrl(iso)} alt="" loading="lazy" className="w-3 h-2.5 object-cover rounded-[2px] shrink-0" /> : null,
                  name: info?.name || r.key.slice(0, 8),
                  qty: r.qty,
                  avg: r.avg,
                  hot: false,
                  rank: rankOf(r.ids),
                };
              }))}
          </div>
        );
      };
      return (
        <>
          {sideBlock('bid', marketOrders.buyOrders)}
          {sideBlock('ask', marketOrders.sellOrders)}
        </>
      );
    })();

    return { buyDepth, sellDepth, bidRows, askRows, headCls, sideLines, volumeBar, attribution };
  })();

  return (
    <div className="space-y-4 p-3 sm:p-4">
      {depth ? (
        <div className="border border-slate-800/50 rounded-xl overflow-hidden bg-[#07080C]">
          <div className="px-2.5 py-1.5 border-b border-slate-800/25 bg-slate-900/30">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[9px] font-black uppercase tracking-wider text-slate-400">
                Depth <span className="text-slate-600 font-bold">· {depth.buyDepth.length + depth.sellDepth.length} level</span>
              </div>
              <input
                value={depthQuery}
                onChange={(e) => setDepthQuery(e.target.value)}
                placeholder="Cari ordermu…"
                title="Ketik username untuk lihat nomor antrian"
                className="w-28 bg-[#08090C] border border-slate-800/50 rounded-md px-1.5 py-0.5 text-[9px] text-slate-200 outline-none focus:border-sky-500"
              />
            </div>
            {depth.sideLines}
            {depth.volumeBar}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 max-h-64 overflow-y-auto">
            <table className="w-full table-fixed border-collapse">
              <thead className="sticky top-0 bg-[#07080C] z-10">
                <tr className="border-b border-slate-800/25">
                  <th className="px-2 py-1 text-left text-[8px] uppercase tracking-wider font-bold text-slate-500 whitespace-nowrap">Depth</th>
                  <th className={depth.headCls}>Size</th>
                  <th className={depth.headCls}>Price</th>
                  <th className={depth.headCls}>Ord</th>
                  <th className={depth.headCls}>Total</th>
                </tr>
              </thead>
              <tbody>{depth.bidRows}</tbody>
            </table>
            <table className="w-full table-fixed border-collapse border-t sm:border-t-0 sm:border-l border-slate-800/25">
              <thead className="sticky top-0 bg-[#07080C] z-10">
                <tr className="border-b border-slate-800/25">
                  <th className={depth.headCls}>Total</th>
                  <th className={depth.headCls}>Ord</th>
                  <th className={depth.headCls}>Price</th>
                  <th className={depth.headCls}>Size</th>
                  <th className={depth.headCls}>Depth</th>
                </tr>
              </thead>
              <tbody>{depth.askRows}</tbody>
            </table>
          </div>
          <div className="border-t border-slate-800/25 px-2.5 py-1.5 grid grid-cols-1 sm:grid-cols-2 gap-2">
            {depth.attribution}
          </div>
        </div>
      ) : null}

      <OrderBook
        buyOrders={marketOrders.buyOrders}
        sellOrders={marketOrders.sellOrders}
        loading={loading}
        error={error}
      />
    </div>
  );
}
