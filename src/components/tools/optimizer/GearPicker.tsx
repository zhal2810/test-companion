import { useEffect, useRef, useState } from 'react';
import type { GearPiece, GearSlot } from '../../../data/combatConfig';
import { STAT_LABELS } from '../../../data/combatConfig';
import ItemIcon from '../../ItemIcon';

interface Props {
  slot: GearSlot;
  label: string;
  options: GearPiece[];
  current?: GearPiece;
  selected?: GearPiece;
  onSelect: (piece: GearPiece | null) => void;
  onPatch: (patch: Partial<GearPiece>) => void;
}

const RARITY_RING: Record<string, string> = {
  common: 'ring-slate-600',
  uncommon: 'ring-emerald-500/70',
  rare: 'ring-sky-500/70',
  epic: 'ring-purple-500/70',
  legendary: 'ring-yellow-500/70',
  mythic: 'ring-rose-500/70',
};

const MAIN_SLOTS: GearSlot[] = ['weapon', 'helmet', 'gloves', 'chest', 'pants', 'boots'];

export default function GearPicker({ slot, label, options, current, selected, onSelect, onPatch }: Props) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const piece = selected ?? current ?? null;
  const isMain = MAIN_SLOTS.includes(slot);
  const rarities = Array.from(new Set(options.map((o) => o.rarity)));

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!trigger.current?.contains(target) && !panel.current?.contains(target)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  function toggle() {
    const r = trigger.current?.getBoundingClientRect();
    if (r) {
      setPos({
        left: Math.max(8, Math.min(r.left, window.innerWidth - 240)),
        top: r.bottom + 220 > window.innerHeight && r.top > 220 ? r.top - 230 : r.bottom + 6,
      });
    }
    setOpen((v) => !v);
  }

  return (
    <div className="relative">
      <button
        ref={trigger}
        type="button"
        onClick={toggle}
        title={selected ? `${label}: ${selected.rarity} ${selected.name}` : current ? `${label}: sedang memakai ${current.rarity} ${current.name} (klik untuk lock)` : `${label}: Any`}
        className={`group relative aspect-square w-full overflow-hidden rounded-lg bg-[#0E1017] ring-1 ring-inset transition ${
          piece ? RARITY_RING[piece.rarity] ?? 'ring-slate-600' : 'ring-slate-800 hover:ring-slate-600'
        } ${selected ? '' : current ? 'ring-dashed' : ''}`}
      >
        {piece ? (
          <ItemIcon itemCode={piece.code} className="absolute inset-0 size-full object-contain p-1.5" />
        ) : (
          <span className="absolute inset-0 flex items-center justify-center text-[10px] font-bold text-slate-600">Any</span>
        )}
        {current && !selected && (
          <span className="absolute top-0 left-0 rounded bg-black/60 px-1 text-[8px] font-bold text-white uppercase">Now</span>
        )}
        <span className="absolute inset-x-0 bottom-0 truncate bg-black/45 px-1 py-0.5 text-center text-[9px] font-bold text-white uppercase">
          {label}
        </span>
      </button>

      {open && (
        <div
          ref={panel}
          className="fixed z-50 w-56 rounded-xl border border-slate-700 bg-[#14161D] p-2 shadow-2xl"
          style={{ left: pos.left, top: pos.top }}
        >
          <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">{label} · pilih rarity</div>
          <div className="grid grid-cols-4 gap-1.5">
            <button
              type="button"
              onClick={() => { onSelect(null); setOpen(false); }}
              className={`aspect-square rounded-md border text-[9px] font-bold ${!selected ? 'border-rose-400 bg-rose-500/10 text-rose-300' : 'border-slate-700 text-slate-500 hover:border-slate-500'}`}
            >
              Any
            </button>
            {rarities.map((rarity) => {
              const option = options.find((o) => o.rarity === rarity);
              if (!option) return null;
              return (
                <button
                  key={rarity}
                  type="button"
                  title={rarity}
                  onClick={() => { onSelect(option); setOpen(false); }}
                  className={`relative aspect-square overflow-hidden rounded-md ring-1 ring-inset ${RARITY_RING[rarity] ?? 'ring-slate-700'} ${selected?.rarity === rarity ? 'ring-2 ring-rose-400' : ''}`}
                >
                  <ItemIcon itemCode={option.code} className="absolute inset-0 size-full object-contain p-0.5" />
                </button>
              );
            })}
          </div>
          {selected && (
            <div className="mt-2 space-y-1.5 border-t border-slate-800 pt-2">
              {(Object.keys(selected.stats) as (keyof typeof STAT_LABELS)[]).map((key) => (
                <label key={key} className="flex items-center gap-2 text-[10px] text-slate-400">
                  <span className="w-20 shrink-0">{STAT_LABELS[key]}</span>
                  <input
                    type="number"
                    value={selected.stats[key] ?? 0}
                    min={selected.ranges?.[key]?.[0]}
                    max={selected.ranges?.[key]?.[1]}
                    onChange={(e) => onPatch({ stats: { ...selected.stats, [key]: Number(e.target.value) } })}
                    className="w-full rounded border border-slate-700 bg-[#08090C] px-1.5 py-0.5 font-mono text-slate-200 outline-none"
                  />
                </label>
              ))}
              <label className="flex items-center gap-2 text-[10px] text-slate-400">
                <span className="w-20 shrink-0">Harga</span>
                <input
                  type="number"
                  step="0.01"
                  value={selected.price}
                  onChange={(e) => onPatch({ price: Math.max(0, Number(e.target.value)) })}
                  className="w-full rounded border border-slate-700 bg-[#08090C] px-1.5 py-0.5 font-mono text-slate-200 outline-none"
                />
              </label>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
