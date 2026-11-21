import type { CombatSkillKey, SkillDef } from '../../../data/combatConfig';
import { MAX_SKILL_LEVEL, skillValue, skillTotalCost } from '../../../data/combatConfig';
import { prestigeCost } from '../../../data/optimizerV2';

interface Props {
  def: SkillDef;
  base: number;
  prestige: number;
  maxPrestige: number;
  unlocked: boolean;
  skillPointsLeft: number;
  prestigeLeft: number;
  recommended?: number | null;
  onChangeBase: (key: CombatSkillKey, value: number) => void;
  onChangePrestige: (key: CombatSkillKey, value: number) => void;
}

export default function SkillPicker({
  def,
  base,
  prestige,
  maxPrestige,
  unlocked,
  skillPointsLeft,
  prestigeLeft,
  recommended,
  onChangeBase,
  onChangePrestige,
}: Props) {
  const effective = Math.min(MAX_SKILL_LEVEL + maxPrestige, base + prestige);
  const value = skillValue(def, effective, MAX_SKILL_LEVEL + maxPrestige);
  const recValue = recommended !== null && recommended !== undefined
    ? skillValue(def, Math.min(MAX_SKILL_LEVEL + maxPrestige, recommended), MAX_SKILL_LEVEL + maxPrestige)
    : null;

  return (
    <div className={`rounded-lg border px-2.5 py-2 ${unlocked ? 'border-slate-800/60 bg-[#0E1017]' : 'border-slate-800/30 bg-[#0E1017]/40 opacity-50'}`}>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[11px] font-bold text-slate-200">{def.name}</span>
            {prestige > 0 && (
              <span className="rounded bg-amber-500/15 px-1 text-[9px] font-bold text-amber-400">P{prestige}</span>
            )}
            {recommended !== null && recommended !== undefined && recommended !== effective && (
              <span className={`text-[9px] font-bold ${recommended > effective ? 'text-emerald-400' : 'text-amber-400'}`}>
                {recommended > effective ? '▲' : '▼'}{recommended}
              </span>
            )}
          </div>
          <div className="text-[9px] text-slate-600">{def.desc}</div>
        </div>
        <div className="text-right">
          <div className="font-mono text-xs font-bold text-white">{value}</div>
          {recValue !== null && recValue !== value && (
            <div className="font-mono text-[9px] text-slate-500">→ {recValue}</div>
          )}
        </div>
      </div>

      <div className="mt-1.5 flex items-center gap-1">
        <div className="flex flex-1 gap-0.5">
          {Array.from({ length: MAX_SKILL_LEVEL }, (_, i) => i + 1).map((level) => {
            const target = base === level ? 0 : level;
            const cost = skillTotalCost(target) - skillTotalCost(base);
            const blocked = cost > 0 && cost > skillPointsLeft;
            return (
              <button
                key={level}
                type="button"
                disabled={!unlocked || blocked}
                title={blocked
                  ? `Butuh ${cost} pts, sisa ${skillPointsLeft}`
                  : `Lock ${def.name} di L${level}`}
                onClick={() => onChangeBase(def.key, target)}
                className={`h-4 flex-1 rounded-[2px] transition disabled:cursor-not-allowed ${
                  blocked ? 'bg-slate-800/50 opacity-40'
                    : level <= base
                      ? level === base ? 'bg-emerald-500' : 'bg-emerald-500/50'
                      : 'bg-slate-800 hover:bg-slate-700'
                }`}
              />
            );
          })}
          {Array.from({ length: Math.max(0, maxPrestige) }, (_, i) => i + 1).map((level) => {
            const target = prestige === level ? 0 : level;
            const cost = prestigeCost(target) - prestigeCost(prestige);
            const blocked = cost > 0 && cost > prestigeLeft;
            return (
              <button
                key={`p${level}`}
                type="button"
                disabled={!unlocked || blocked}
                title={blocked
                  ? `Butuh ${cost} PP, sisa ${prestigeLeft}`
                  : `Prestige +${level} (total ${prestigeCost(level)} PP)`}
                onClick={() => onChangePrestige(def.key, target)}
                className={`h-4 flex-1 rounded-[2px] transition disabled:cursor-not-allowed ${
                  blocked ? 'bg-slate-800/50 opacity-40'
                    : level <= prestige
                      ? level === prestige ? 'bg-amber-500' : 'bg-amber-500/50'
                      : 'bg-slate-800 hover:bg-slate-700'
                }`}
              />
            );
          })}
        </div>
        <span className="w-12 shrink-0 text-right font-mono text-[10px] text-slate-400">L{effective}</span>
      </div>
      <div className="mt-0.5 text-right font-mono text-[9px] text-slate-600">
        {skillTotalCost(base)} pts · {prestigeCost(prestige)} PP
      </div>
    </div>
  );
}
