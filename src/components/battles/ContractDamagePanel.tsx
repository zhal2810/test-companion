import React from 'react';
import { AlertCircle, Crosshair, TrendingUp } from 'lucide-react';
import {
  formatMillions,
  type BattleSide,
  type ContractDamageSummary,
  type ContractSideSummary,
} from '../../utils/contractDamage';

function shortId(id?: string): string {
  if (!id) return '—';
  return id.length > 8 ? id.slice(0, 8) : id;
}

function SideCard({
  side,
  data,
  mySide,
  muNames,
}: {
  side: BattleSide;
  data: ContractSideSummary;
  mySide: BattleSide | null;
  muNames: Record<string, string>;
}) {
  const isMine = mySide === side;
  const isAttacker = side === 'attacker';
  const boxCls = isAttacker
    ? 'bg-sky-500/[0.04] border-sky-500/20'
    : 'bg-rose-500/[0.04] border-rose-500/20';
  const titleCls = isAttacker ? 'text-sky-400' : 'text-rose-400';
  const valueCls = isAttacker ? 'text-sky-300' : 'text-rose-300';
  const barCls = isAttacker ? 'bg-sky-500' : 'bg-rose-500';
  const miniBarCls = isAttacker ? 'bg-sky-500/70' : 'bg-rose-500/70';
  const rankCls = isAttacker ? 'text-sky-400' : 'text-rose-400';
  const label = isAttacker ? 'Attacker' : 'Defender';

  return (
    <div className={`rounded-lg border p-3 ${boxCls}`}>
      <div className="flex items-center gap-1.5 mb-2 flex-wrap">
        <span className={`text-[10px] font-black uppercase tracking-wider ${titleCls}`}>
          {isAttacker ? '⚔️' : '🛡️'} {label}
        </span>
        {isMine && (
          <span className="text-[8px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/25">
            Ordermu
          </span>
        )}
        {!isMine && mySide !== null && (
          <span className="text-[8px] font-bold px-1.5 py-0.5 rounded bg-slate-500/15 text-slate-400 border border-slate-500/25">
            MUSUH
          </span>
        )}
        {data.unknownBaseline && (
          <span className="text-[8px] font-bold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/25">
            baseline ?
          </span>
        )}
        <span className="text-[8px] font-bold px-1.5 py-0.5 rounded bg-slate-500/10 text-slate-300 border border-slate-600/30">
          {data.unfinishedMuCount > 0
            ? `${data.unfinishedMuCount} MU belum selesai`
            : 'semua Contract selesai'}
        </span>
      </div>

      <div className="flex items-end justify-between gap-2">
        <div>
          <div className="text-[9px] text-slate-500 font-bold uppercase tracking-wider">
            Est. sisa kontrak
          </div>
          <div className={`text-xl font-black font-mono leading-none ${valueCls}`}>
            {formatMillions(data.remaining)}
            <span className="text-[10px] ml-0.5 text-slate-500">M</span>
          </div>
        </div>
        <div className="text-right">
          <div className="text-[9px] text-slate-500 font-mono">
            live {formatMillions(data.current)}M
          </div>
          <div className="text-[9px] text-slate-500 font-mono">
            est. {formatMillions(data.projected)}M
          </div>
        </div>
      </div>

      <div className="mt-2.5">
        <div className="flex items-center justify-between text-[9px] font-mono text-slate-500 mb-1">
          <span>
            Done {formatMillions(data.done)}M / {formatMillions(data.quota)}M
          </span>
          <span>{data.progressPct.toFixed(0)}%</span>
        </div>
        <div className="h-1.5 rounded-full overflow-hidden bg-slate-800">
          <div
            className={`h-full ${barCls} transition-all duration-500`}
            style={{ width: `${data.progressPct}%` }}
          />
        </div>
      </div>

      <div className="mt-2.5 border-t border-slate-800/40 pt-2">
        <div className="text-[9px] text-slate-500 font-bold uppercase tracking-wider mb-1.5">
          MU hampir selesai
        </div>
        {data.rows.length === 0 ? (
          <p className="text-[9px] text-slate-600">Tidak ada kontrak aktif dengan pemenang.</p>
        ) : (
          <div className="space-y-1.5">
            {data.rows.map((r) => {
              const pctDone = r.quota > 0 ? ((r.quota - r.remaining) / r.quota) * 100 : 0;
              return (
                <div key={r.auctionId} className="flex items-center gap-2">
                  <span className={`shrink-0 text-[9px] font-mono font-bold ${rankCls} w-5`}>
                    {r.rank > 0 ? `#${r.rank}` : '—'}
                  </span>
                  <span className="shrink-0 text-[9px] text-slate-300 w-20 truncate" title={r.mu}>
                    {muNames[r.mu] || shortId(r.mu)}
                  </span>
                  <div className="flex-1 h-1 rounded-full overflow-hidden bg-slate-800">
                    <div
                      className={`h-full ${miniBarCls}`}
                      style={{ width: `${Math.max(0, Math.min(100, pctDone))}%` }}
                    />
                  </div>
                  <span className="shrink-0 text-[9px] font-mono font-bold text-slate-200 w-12 text-right">
                    {r.exact ? formatMillions(r.remaining) : '?'}
                    <span className="text-slate-600">M</span>
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export default function ContractDamagePanel({
  summary,
  loading,
  mySide,
  muNames,
  baselineSince,
  battleActive,
}: {
  summary: ContractDamageSummary | null;
  loading: boolean;
  mySide: BattleSide | null;
  muNames: Record<string, string>;
  baselineSince: string | null;
  battleActive: boolean;
}) {
  const sinceLabel = baselineSince
    ? new Date(baselineSince).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
    : null;

  return (
    <div className="border-t border-slate-800/25 px-4 py-3">
      <div className="flex items-center gap-1.5 mb-2 flex-wrap">
        <Crosshair className="w-3 h-3 text-amber-400" />
        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
          Contract Damage — Estimasi Sisa
        </span>
        <span className="text-[9px] text-slate-600 font-mono">
          private mercenary damage per round
        </span>
        {battleActive && sinceLabel && (
          <span
            className="text-[8px] font-mono text-slate-500"
            title={`Baseline direkam mulai ${baselineSince}`}
          >
            sejak {sinceLabel} UTC
          </span>
        )}
      </div>

      {!battleActive ? (
        <p className="text-[10px] text-slate-600">Battle selesai — estimasi tidak dipakai.</p>
      ) : loading && !summary ? (
        <p className="text-[10px] text-slate-600 animate-pulse">Memuat data kontrak…</p>
      ) : !summary ? (
        <p className="text-[10px] text-slate-600">Data kontrak belum tersedia.</p>
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <SideCard
              side="defender"
              data={summary.defender}
              mySide={mySide}
              muNames={muNames}
            />
            <SideCard
              side="attacker"
              data={summary.attacker}
              mySide={mySide}
              muNames={muNames}
            />
          </div>

          <div className="mt-2 text-[9px] font-mono text-slate-500">
            Total MU belum selesai:{' '}
            <span className="text-slate-300">
              {summary.defender.unfinishedMuCount + summary.attacker.unfinishedMuCount}
            </span>{' '}
            · defender {summary.defender.unfinishedMuCount} · attacker{' '}
            {summary.attacker.unfinishedMuCount}
          </div>

          <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-slate-800/50 bg-[#0A0B10] px-3 py-2">
            <TrendingUp className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">
              Estimasi akhir
            </span>
            <span className="text-[10px] font-mono text-slate-300 ml-auto">
              defender {formatMillions(summary.defender.projected)}M vs attacker{' '}
              {formatMillions(summary.attacker.projected)}M
            </span>
            <span className="text-[10px] font-mono font-bold text-emerald-300 shrink-0">
              {mySide && summary.leadingSide && summary.leadingSide !== mySide
                ? `Kita ketinggalan ${formatMillions(summary.projectedDiff)}M`
                : mySide && summary.leadingSide === mySide
                  ? `Kita unggul ${formatMillions(summary.projectedDiff)}M`
                  : summary.leadingSide
                    ? `${summary.leadingSide === 'attacker' ? 'Attacker' : 'Defender'} unggul ${formatMillions(summary.projectedDiff)}M`
                    : 'Imbang'}
            </span>
          </div>

          {summary.attacker.unknownBaseline || summary.defender.unknownBaseline ? (
            <div className="mt-1.5 flex items-start gap-1.5 text-[9px] text-amber-300/80">
              <AlertCircle className="w-3 h-3 shrink-0 mt-px" />
              <span>
                `?` = kontrak selesai sebelum worker mulai merekam. Damage kumulatif ranking
                tidak dipakai sebagai pengurang kuota.
              </span>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
