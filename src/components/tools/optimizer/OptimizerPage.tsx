import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown, Coins, Crown, Download, Factory, Gem, Loader2, RefreshCw,
  Save, Shield, SlidersHorizontal, Sparkles, Trash2, Wand2, Zap,
} from 'lucide-react';
import { getEquipmentAvgPrices, getMarketItemHistory, getItemPrices, getManagerWageStats } from '../../../api/apiClient';
import { useCompanyWorkforce } from '../../../hooks/useCompanyWorkforce';
import { computeCompanyIncome } from '../../../data/companyIncome';
import {
  COMBAT_SKILLS, DEFAULT_POINTS_PER_LEVEL, DEFAULT_SETTINGS, DEFAULT_SIM_SETTINGS,
  ECONOMIC_SKILLS, GEAR_SLOTS, SKILL_MAP, SLOT_LABEL, buildGearOptions,
  clampLevel, computeCombatStats, fmtNum, simulateCombat, skillTotalCost,
} from '../../../data/combatConfig';
import type { BuildCandidate, CombatSkillKey, GearPiece, GearSlot, UnitGear } from '../../../data/combatConfig';
import { STRATEGIC_RESOURCES, copiesToLevel, emptyStrategicCopies, bonusFromCopies, describeBonus } from '../../../data/strategicResources';
import type { StrategicCopies } from '../../../data/strategicResources';
import {
  DEFAULT_COST_FACTORS, DEFAULT_INCOME, effectiveLevels, emptyCompanySlot,
  emptyEconomicPlan, emptySkillPlan, economicSkillCost, generateOptimizedBuildsDetailed,
  importPlansDetailed, incomeRate, maxAffordablePrestige, optimizePlan, planUsage, prestigeCost,
  settingsForPlan, economyFor, companyDailyProfit, companySlotsFor,
} from '../../../data/optimizerV2';
import type {
  BattleLootMode, CompanySlot, CostFactors, EconomicSkillPlan, GeneratedBuild,
  IncomeAssumptions, OptimizeGoal, OptimizeScope, OptimizerContext, SkillPins, SkillPlan,
} from '../../../data/optimizerV2';
import { analyzeGearRolls } from '../../../data/gearRollAnalysis';
import { formatPrice } from '../../../utils/priceHelper';
import CurrencyIcon from '../../CurrencyIcon';
import ItemIcon from '../../ItemIcon';
import ImportBar from './ImportBar';
import SkillPicker from './SkillPicker';
import GearPicker from './GearPicker';
import BuildModal from './BuildModal';
import { loadSavedBuilds, newSavedBuild, persistSavedBuilds } from './storage';
import type { SavedBuild } from './storage';

const MAIN_SLOTS: GearSlot[] = ['weapon', 'helmet', 'gloves', 'chest', 'pants', 'boots'];
const SKILL_ORDER: CombatSkillKey[] = [
  'attack', 'precision', 'criticalChance', 'criticalDamages',
  'armor', 'dodge', 'health', 'lootChance', 'hunger',
];

function fmtCard(n: number): string {
  if (!Number.isFinite(n)) return '—';
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  return n.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function fmtSigned(n: number): string {
  const value = n === 0 ? 0 : n;
  return `${value < 0 ? '−' : '+'}${fmtCard(Math.abs(value))}`;
}

/** Rate /1k: 4 desimal supaya nilai kecil (−0,0022) tidak jadi −0,0. */
function fmtRate(n: number): string {
  if (!Number.isFinite(n)) return '—';
  const value = n === 0 ? 0 : n;
  return `${value < 0 ? '−' : ''}${Math.abs(value).toLocaleString('en-US', {
    minimumFractionDigits: 4,
    maximumFractionDigits: 4,
  })}`;
}

function profileNumber(value: any): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

const GEAR_STAT_LABEL: Record<string, string> = {
  attack: 'atk',
  percentAttack: '% atk',
  criticalChance: '% crit',
  criticalDamages: '% crit dmg',
  armor: 'armor',
  dodge: '% dodge',
  precision: '% prec',
  healthRegenPercent: '% hp/s',
};

function gearStatText(piece: GearPiece | undefined): string {
  if (!piece) return '—';
  const parts = Object.entries(piece.stats ?? {})
    .filter(([, value]) => Number.isFinite(value) && Number(value) !== 0)
    .map(([key, value]) => `${Math.round(Number(value))}${GEAR_STAT_LABEL[key] ? ` ${GEAR_STAT_LABEL[key]}` : ''}`);
  return parts.slice(0, 2).join(' · ') || '—';
}

const SLOT_STAT_KEY: Record<GearSlot, string> = {
  weapon: 'attack',
  helmet: 'criticalDamages',
  gloves: 'precision',
  chest: 'armor',
  pants: 'armor',
  boots: 'dodge',
  ammo: 'percentAttack',
  food: 'healthRegenPercent',
};

function GearTile({
  slot, piece, history, marginal,
}: {
  slot: GearSlot;
  piece: GearPiece | undefined;
  history: unknown[];
  marginal: (statKey: string, value: number) => number;
}) {
  const [open, setOpen] = useState(false);
  const analysis = useMemo(() => {
    if (!open || !piece) return null;
    const statKey = SLOT_STAT_KEY[slot];
    return analyzeGearRolls(history, {
      slot,
      statKey,
      statKeys: Object.keys(piece.stats ?? {}),
      valuePerPoint: (value) => marginal(statKey, value),
    });
  }, [open, piece, history, slot, marginal]);
  const statKey = SLOT_STAT_KEY[slot];
  const range = analysis?.rollRange[statKey];
  return (
    <div
      className="relative min-w-0 rounded border border-slate-800 bg-[#08090C] p-1"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <div className="flex items-center gap-1">
        {piece && <ItemIcon itemCode={piece.code} className="size-5 shrink-0 object-contain" />}
        <span className="truncate text-[8px] uppercase text-slate-500">{slot}</span>
      </div>
      <div className="mt-0.5 truncate font-mono text-[9px] text-slate-200" title={gearStatText(piece)}>{gearStatText(piece)}</div>
      <div className="truncate text-[8px] text-slate-500">{piece ? `$${formatPrice(piece.price)}` : '—'}</div>
      {open && analysis && (
        <div className="absolute bottom-full left-0 z-30 mb-1 w-52 rounded-lg border border-slate-700 bg-[#08090C] p-2 text-[9px] shadow-xl">
          <div className="mb-1 font-bold uppercase tracking-wider text-slate-400">{piece?.name ?? slot} · market rolls</div>
          {range ? (
            <div className="flex justify-between gap-2 text-slate-400">
              <span>Roll range</span>
              <b className="font-mono text-slate-200">{GEAR_STAT_LABEL[statKey] ?? statKey} {range.min}–{range.max}</b>
            </div>
          ) : (
            <div className="text-slate-600">Roll range tidak tersedia</div>
          )}
          {analysis.optimal && (
            <div className="flex justify-between gap-2 text-slate-400">
              <span>Optimal</span>
              <b className="font-mono text-emerald-300">{analysis.optimal.statValue} · ${formatPrice(analysis.optimal.price)}</b>
            </div>
          )}
          {analysis.value && (
            <div className="flex justify-between gap-2 text-slate-400">
              <span>Value</span>
              <b className="font-mono text-amber-300">{analysis.value.statValue} · ${formatPrice(analysis.value.price)}</b>
            </div>
          )}
          <div className="mt-1 text-slate-600">{analysis.sampleCount} sampel transaksi</div>
        </div>
      )}
    </div>
  );
}

const GOALS: { key: OptimizeGoal; label: string; hint: string }[] = [
  { key: 'soldier', label: 'Soldier', hint: 'max damage · min net cost' },
  { key: 'profiteer', label: 'Profiteer', hint: 'max cases · net of value' },
];

const BATTLE_LOOT_MODES = [
  { key: 'off', label: 'Off' },
  { key: 'ceiling', label: 'Ceiling' },
  { key: 'average', label: 'Average day' },
] as const;

function NumberField({
  label, value, onChange, step = 1, min, max, suffix, readOnly,
}: {
  label: string; value: number; onChange: (v: number) => void;
  step?: number; min?: number; max?: number; suffix?: string; readOnly?: boolean;
}) {
  return (
    <label className="block min-w-0">
      <span className="mb-0.5 block text-[9px] font-bold uppercase tracking-wider text-slate-500">{label}</span>
      <span className="flex items-center rounded-lg border border-slate-800 bg-[#08090C] px-2">
        <input
          type="number"
          value={Number.isFinite(value) ? value : ''}
          step={step}
          min={min}
          max={max}
          readOnly={readOnly}
          onChange={(e) => onChange(e.target.value === '' ? 0 : Number(e.target.value))}
          className="no-spin w-full bg-transparent py-1.5 text-xs font-semibold text-slate-200 outline-none read-only:text-slate-500"
        />
        {suffix && <span className="shrink-0 text-[9px] text-slate-600">{suffix}</span>}
      </span>
    </label>
  );
}

export default function OptimizerPage({ userId, token }: { userId?: string; token?: string | null }) {
  const [view, setView] = useState<'simplified' | 'customizable'>('simplified');
  const [username, setUsername] = useState('');
  const [profile, setProfile] = useState<any>(null);
  const [importWarning, setImportWarning] = useState<string | null>(null);
  const [level, setLevel] = useState(45);
  const [prestigePoints, setPrestigePoints] = useState(0);
  const [pointsPerLevel, setPointsPerLevel] = useState(DEFAULT_POINTS_PER_LEVEL);
  const [totalSkillPoints, setTotalSkillPoints] = useState<number | null>(null);
  const [lockedPoints, setLockedPoints] = useState(0);
  const [plan, setPlan] = useState<SkillPlan>(emptySkillPlan());
  const [economicPlan, setEconomicPlan] = useState<EconomicSkillPlan | null>(emptyEconomicPlan());
  const [settings, setSettings] = useState({ ...DEFAULT_SETTINGS });
  const [strategicCopies, setStrategicCopies] = useState<StrategicCopies>(emptyStrategicCopies());
  const [assumptions, setAssumptions] = useState<IncomeAssumptions>({ ...DEFAULT_INCOME });
  const [companies, setCompanies] = useState<CompanySlot[]>(() => Array.from({ length: 19 }, () => emptyCompanySlot()));
  const [anyCompanies, setAnyCompanies] = useState(false);
  const [gearOptions, setGearOptions] = useState<Record<GearSlot, GearPiece[]>>(() => buildGearOptions(null));
  const [gear, setGear] = useState<UnitGear>({});
  const [lockedGear, setLockedGear] = useState<UnitGear>({});
  const [currentGear, setCurrentGear] = useState<UnitGear>({});
  const [buildPlan, setBuildPlan] = useState<SkillPlan | null>(null);
  const [mode, setMode] = useState<OptimizeScope>('both');
  const [expandedBuilds, setExpandedBuilds] = useState<number[]>([]);
  const [goal, setGoal] = useState<OptimizeGoal>('soldier');
  const [pins, setPins] = useState<SkillPins>({});
  const [costFactors, setCostFactors] = useState<CostFactors>({ ...DEFAULT_COST_FACTORS });
  const [battleLootRate, setBattleLootRate] = useState<number | null>(null);
  const [targetDamage, setTargetDamage] = useState<number | null>(null);
  const [targetCases, setTargetCases] = useState<number | null>(null);
  const [progress, setProgress] = useState(0);
  const [builds, setBuilds] = useState<GeneratedBuild[] | null>(null);
  const [generating, setGenerating] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [recommended, setRecommended] = useState<SkillPlan | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [saved, setSaved] = useState<SavedBuild[]>(loadSavedBuilds);
  const [modalEntry, setModalEntry] = useState<SavedBuild | null>(null);
  const [showSimulation, setShowSimulation] = useState(false);
  const [simResult, setSimResult] = useState<ReturnType<typeof simulateCombat> | null>(null);
  const [simHits, setSimHits] = useState(100);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [windowHours, setWindowHours] = useState<number | null>(null);
  const [incomeUserId, setIncomeUserId] = useState<string | null>(userId ?? null);
  const [importSeq, setImportSeq] = useState(0);
  const [marketPrices, setMarketPrices] = useState<Record<string, number>>({});
  const [gearHistory, setGearHistory] = useState<Record<string, unknown[]>>({});
  const [managerTopOffer, setManagerTopOffer] = useState(0);
  const workforce = useCompanyWorkforce(incomeUserId, token ?? null);
  const initialized = useRef(false);
  const skipDirty = useRef(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      const equipmentCodes = [...new Set(
        Object.values(gearOptions).flat().map((piece) => piece.code),
      )];
      const [res, gearRes] = await Promise.all([
        getItemPrices(),
        getEquipmentAvgPrices(equipmentCodes),
      ]);
      if (!alive || !res.success || !res.data) return;
      const prices = { ...(res.data as Record<string, number>), ...(gearRes.data ?? {}) };
      setMarketPrices(prices);
      setGearOptions(buildGearOptions(prices));
      if (prices.cocain > 0) {
        setSettings((s) => ({ ...s, pillPrice: prices.cocain }));
      }
      setAssumptions((a) => ({
        ...a,
        cases: prices.case1 ?? a.cases,
        redCases: prices.case2 ?? a.redCases,
        scrap: prices.scraps ?? a.scrap,
      }));
    })();
    return () => { alive = false; };
  }, []);

  // Upah manager terbaik pasar — dipakai sebagai pendapatan work/hari.
  useEffect(() => {
    let alive = true;
    getManagerWageStats(token ?? null).then((res) => {
      if (alive && res.success && res.data) setManagerTopOffer(res.data.topOffer);
    });
    return () => { alive = false; };
  }, [token]);

  // Auto income: companies (/tools/pabrik) + manager + self-work (/saya/pabrik).
  // Jalan tiap import dan menimpa input manual.
  useEffect(() => {
    if (!incomeUserId || !workforce.data) return;
    const income = computeCompanyIncome(workforce.data, marketPrices);
    const regen = profileNumber(profile?.skills?.energy?.hourlyBarRegen);
    const production = profileNumber(profile?.skills?.production?.value);
    const selfWorkPP = (regen * 24 / 10) * production;
    skipDirty.current = true;
    setCompanies([
      { ...emptyCompanySlot(), override: income.profit },
      ...Array.from({ length: 18 }, () => emptyCompanySlot()),
    ]);
    setAssumptions((a) => ({
      ...a,
      work: managerTopOffer * 24,
      loot: selfWorkPP * income.bestNetPerPP,
    }));
    setImportWarning((w) => w ? `${w} · auto income dari pabrik` : 'Auto income dari pabrik');
  }, [incomeUserId, importSeq, workforce.data, marketPrices, managerTopOffer, profile]);

  const ctx = useMemo<OptimizerContext>(() => ({
    level,
    pointsPerLevel,
    totalSkillPoints,
    economicPlan,
    lockedNonCombatPoints: lockedPoints,
    prestigePoints,
    settings,
    gearOptions,
    assumptions,
    companies: anyCompanies ? companies.map((c, i) => (i < 12 && c.engine === 0 ? { ...c, engine: 7 } : c)) : companies,
    unlimitedCompanies: anyCompanies,
    windowHours,
    pins,
    costFactors: goal === 'profiteer' ? { ...costFactors, cases: true } : costFactors,
    targetDamage,
    targetCases,
    goal,
  }), [level, pointsPerLevel, totalSkillPoints, economicPlan, lockedPoints, prestigePoints, settings, gearOptions, assumptions, companies, anyCompanies, windowHours, pins, costFactors, targetDamage, targetCases, goal]);

  // Riwayat transaksi per item dipakai tooltip roll range / optimal / value.
  useEffect(() => {
    if (!builds) return;
    const codes = [...new Set(builds.flatMap((b) =>
      Object.values(b.gear).filter((p): p is GearPiece => Boolean(p)).map((p) => p.code)))];
    const missing = codes.filter((code) => !(code in gearHistory));
    if (!missing.length) return;
    let alive = true;
    Promise.all(missing.slice(0, 40).map(async (code) => {
      const res = await getMarketItemHistory(code);
      return [code, res.trades] as const;
    })).then((entries) => {
      if (alive) setGearHistory((prev) => ({ ...prev, ...Object.fromEntries(entries) }));
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [builds]);

  const usage = useMemo(() => planUsage(ctx, plan), [ctx, plan]);
  const previewGear = useMemo<UnitGear>(
    () => ({ ...currentGear, ...gear, ...lockedGear }),
    [currentGear, gear, lockedGear],
  );
  const finalSettings = useMemo(() => settingsForPlan(ctx, plan), [ctx, plan]);
  const stats = useMemo(
    () => computeCombatStats(effectiveLevels(plan), previewGear, finalSettings),
    [plan, previewGear, finalSettings],
  );
  const eco = useMemo(() => economyFor(ctx, plan, previewGear, stats), [ctx, plan, previewGear, stats]);
  // Stat ditampilkan tanpa battle bonus — battle hanya masuk perhitungan DPH/DPD.
  const displayAttack = stats.attackBase
    * (1 + (previewGear.ammo?.stats.percentAttack ?? 0) / 100)
    * (1 + Math.max(0, settings.militaryRankPercent) / 100)
    * (settings.pillEnabled ? 1.6 : 1);
  const lootChancePct = Math.min(
    25,
    (0.05 + 0.02 * effectiveLevels(plan).lootChance + (settings.strategicBonus.lootChance ?? 0) / 100) * 100,
  );

  useEffect(() => {
    if (!initialized.current) { initialized.current = true; return; }
    if (skipDirty.current) { skipDirty.current = false; return; }
    setDirty(true);
  }, [
    plan, gear, lockedGear, currentGear, level, prestigePoints, totalSkillPoints,
    economicPlan, lockedPoints, settings, assumptions, companies,
    anyCompanies, goal, windowHours, mode, pins, costFactors, targetDamage, targetCases,
  ]);

  function updatePlan(next: SkillPlan) {
    setPlan(next);
    setRecommended(null);
  }

  function changeBase(key: CombatSkillKey, value: number) {
    const target = clampLevel(value);
    const cost = skillTotalCost(target) - skillTotalCost(plan.base[key] ?? 0);
    if (cost > usage.skillPointsLeft) return;
    updatePlan({ ...plan, base: { ...plan.base, [key]: target } });
  }

  function changePrestige(key: CombatSkillKey, value: number) {
    const cap = maxAffordablePrestige(prestigePoints);
    const target = Math.max(0, Math.min(cap, value));
    const cost = prestigeCost(target) - prestigeCost(plan.prestige[key] ?? 0);
    if (cost > usage.prestigeLeft) return;
    updatePlan({ ...plan, prestige: { ...plan.prestige, [key]: target } });
  }

  function setSlotGear(slot: GearSlot, piece: GearPiece | null) {
    const apply = (g: UnitGear): UnitGear => {
      if (!piece) {
        const next = { ...g };
        delete next[slot];
        return next;
      }
      return { ...g, [slot]: piece };
    };
    if (!piece) {
      setLockedGear(apply);
      setGear(apply);
      return;
    }
    // Rarity tiap slot bebas (chest+pants tetap berpasangan di optimizer).
    setLockedGear(apply(lockedGear));
    setGear(apply(gear));
  }

  function handleImported(importedProfile: any, equipment: any, importedUserId: string) {
    setIncomeUserId(importedUserId);
    setImportSeq((n) => n + 1);
    setProfile(importedProfile);
    const pp = Math.max(0, Math.round(Number(importedProfile.leveling?.prestigeLevel ?? importedProfile.prestigeLevel) || 0));
    setPrestigePoints(pp);
    setLevel(Math.max(1, Math.round(Number(importedProfile.leveling?.level) || 1)));
    const imported = importPlansDetailed(importedProfile.skills, pp);
    setPlan(imported.combat);
    setEconomicPlan(imported.economic);
    setImportWarning(imported.warning ?? null);

    const reportedTotal = Number(importedProfile.leveling?.totalSkillPoints);
    const total = Number.isFinite(reportedTotal) && reportedTotal > 0 ? Math.round(reportedTotal) : null;
    setTotalSkillPoints(total);

    const combatCost = COMBAT_SKILLS.reduce(
      (sum, def) => sum + skillTotalCost(imported.combat.base[def.key] ?? 0),
      0,
    );
    const economicCost = economicSkillCost(imported.economic);
    const reportedAvailable = Number(importedProfile.leveling?.availableSkillPoints);
    const reportedSpent = Number(importedProfile.leveling?.spentSkillPoints);
    const available = Number.isFinite(reportedAvailable) && reportedAvailable >= 0
      ? Math.round(reportedAvailable)
      : total !== null && Number.isFinite(reportedSpent) && reportedSpent >= 0
        ? Math.max(0, total - Math.round(reportedSpent))
        : null;
    // Skill ekonomi sudah dihitung terpisah. Field ini hanya poin tambahan di
    // luar daftar combat/ekonomi supaya sisa poin cocok dengan server.
    setLockedPoints(available !== null && total !== null
      ? Math.max(0, total - combatCost - economicCost - available)
      : 0);
    setSettings((s) => ({
      ...s,
      prestigeLevel: pp,
      militaryRankPercent: Math.min(100, Math.max(0, Number(importedProfile.skills?.attack?.militaryRankPercent) || s.militaryRankPercent)),
      strategicBonus: {
        ...s.strategicBonus,
        precision: Number(importedProfile.skills?.precision?.strategic) || 0,
        health: Number(importedProfile.skills?.health?.strategic) || 0,
        lootChance: Number(importedProfile.skills?.lootChance?.strategic) || 0,
      },
    }));
    if (!equipment) return;
    const next: UnitGear = {};
    const map: Partial<Record<GearSlot, string>> = {
      weapon: 'weapon', helmet: 'helmet', chest: 'chest', pants: 'pants',
      boots: 'boots', gloves: 'gloves', ammo: 'ammo',
    };
    (Object.keys(map) as GearSlot[]).forEach((slot) => {
      const entry = equipment[map[slot]!];
      if (!entry) return;
      const code = typeof entry === 'string' ? entry : entry.code;
      const piece = gearOptions[slot]?.find((o) => o.code === code);
      if (!piece) return;
      const copy: GearPiece = { ...piece };
      if (slot !== 'ammo' && entry.skills && typeof entry.skills === 'object') {
        copy.stats = { ...copy.stats, ...entry.skills };
      }
      next[slot] = copy;
    });
    setCurrentGear(next);
    setGear({});
    setLockedGear({});
  }

  function runOptimize() {
    const next = optimizePlan(ctx, plan, previewGear, 'respec');
    updatePlan(next);
    setRecommended(next);
  }

  async function runGenerate() {
    setGenerating(true);
    setProgress(0);
    setSelected([]);
    setExpandedBuilds([]);
    await new Promise<void>((resolve) => window.setTimeout(resolve, 30));
    const lockedOptions = { ...gearOptions };
    if (mode === 'skills') {
      // Gear beku: batasi opsi ke piece yang sedang dipakai supaya repair tidak
      // memilih tier lain saat populasi di-seed.
      (Object.keys(previewGear) as GearSlot[]).forEach((slot) => {
        const piece = previewGear[slot];
        if (piece) lockedOptions[slot] = [piece];
      });
    }
    if (Object.values(lockedGear).some(Boolean)) {
      // Kunci per-slot: gear campuran diperbolehkan, tiap slot ambil piece persis.
      (Object.keys(lockedGear) as GearSlot[]).forEach((slot) => {
        const piece = lockedGear[slot];
        if (piece && gearOptions[slot].some((p) => p.code === piece.code)) {
          lockedOptions[slot] = [piece];
        }
      });
    }
    const genCtx: OptimizerContext = {
      ...ctx,
      gearOptions: lockedOptions,
      battleLootRate: battleLootRate ?? undefined,
      onProgress: (fraction) => setProgress(fraction),
    };
    try {
      const result = await generateOptimizedBuildsDetailed(genCtx, plan, 0, previewGear, mode);
      skipDirty.current = true;
      if (mode !== 'gear') {
        setBuildPlan(result.plan);
        setEconomicPlan(result.economicPlan);
      }
      setBuilds(result.builds);
      setProgress(1);
      setDirty(false);
      setImportWarning(null);
    } catch (err: any) {
      setBuilds([]);
      setImportWarning(err?.message ?? String(err));
    } finally {
      setGenerating(false);
    }
  }

  function applyGenerated(applyGear: UnitGear, nextPlan: SkillPlan) {
    if (mode !== 'gear') {
      setBuildPlan({ ...nextPlan });
      setRecommended({ ...nextPlan });
    }
    if (mode !== 'skills') {
      setGear({ ...applyGear });
      setLockedGear({ ...applyGear });
    }
    setDirty(true);
  }

  function saveBuild(entryGear?: UnitGear) {
    const item = newSavedBuild(`Build ${saved.length + 1}`, entryGear ?? previewGear, {
      level, prestige: prestigePoints, militaryRankPct: settings.militaryRankPercent,
      battleBonusPct: settings.battleBonusPercent, engineLevel: 7, plan: { base: { ...plan.base }, prestige: { ...plan.prestige } },
      economicPlan: economicPlan ? { level: { ...economicPlan.level }, prestige: { ...economicPlan.prestige } } : null,
      assumptions: { ...assumptions }, companies: companies.map((c) => ({ ...c })),
      pointsPerLevel, totalSkillPoints, lockedNonCombatPoints: lockedPoints, goal,
      windowHours, pins, costFactors, targetDamage, targetCases, mode,
    }, settings.pillEnabled);
    const next = [item, ...saved].slice(0, 20);
    setSaved(next);
    persistSavedBuilds(next);
    setModalEntry(item);
  }

  function updateSaved(entry: SavedBuild) {
    const next = saved.map((s) => s.id === entry.id ? entry : s);
    setSaved(next);
    persistSavedBuilds(next);
    setModalEntry(entry);
  }

  function saveCopy(entry: SavedBuild) {
    const copy: SavedBuild = {
      ...entry,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      title: `${entry.title} (copy)`.slice(0, 60),
      savedAt: Date.now(),
    };
    const next = [copy, ...saved].slice(0, 20);
    setSaved(next);
    persistSavedBuilds(next);
    setModalEntry(copy);
  }

  function loadSaved(entry: SavedBuild) {
    setLevel(entry.context.level);
    setPrestigePoints(entry.context.prestige);
    setPointsPerLevel(entry.context.pointsPerLevel ?? DEFAULT_POINTS_PER_LEVEL);
    setTotalSkillPoints(entry.context.totalSkillPoints ?? null);
    setLockedPoints(entry.context.lockedNonCombatPoints ?? 0);
    setPlan({ base: { ...entry.context.plan.base }, prestige: { ...entry.context.plan.prestige } });
    setEconomicPlan(entry.context.economicPlan
      ? { level: { ...entry.context.economicPlan.level }, prestige: { ...entry.context.economicPlan.prestige } }
      : null);
    setAssumptions({ ...DEFAULT_INCOME, ...entry.context.assumptions });
    if (entry.context.companies?.length) setCompanies(entry.context.companies.map((c) => ({ ...c })));
    setGoal((entry.context.goal as OptimizeGoal) ?? 'soldier');
    setWindowHours(entry.context.windowHours ?? null);
    setPins(entry.context.pins ?? {});
    setCostFactors({ ...DEFAULT_COST_FACTORS, ...(entry.context.costFactors ?? {}) });
    setTargetDamage(entry.context.targetDamage ?? null);
    setTargetCases(entry.context.targetCases ?? null);
    setMode(entry.context.mode ?? 'both');
    setSettings((s) => ({
      ...s,
      pillEnabled: entry.pill,
      militaryRankPercent: entry.context.militaryRankPct,
      battleBonusPercent: entry.context.battleBonusPct,
      prestigeLevel: entry.context.prestige,
    }));
    setCurrentGear({});
    setGear({ ...entry.gear });
    setLockedGear({});
    setBuildPlan(null);
    setModalEntry(null);
    setDirty(true);
  }

  function deleteSaved(id: string) {
    const next = saved.filter((s) => s.id !== id);
    setSaved(next);
    persistSavedBuilds(next);
    if (modalEntry?.id === id) setModalEntry(null);
  }

  function runSimulation() {
    setSimResult(simulateCombat(
      stats, previewGear,
      { ...DEFAULT_SIM_SETTINGS, numHits: simHits, bountyPer1000: incomeRate(assumptions), case1Price: assumptions.cases, case2Price: assumptions.redCases, scrapPrice: assumptions.scrap, steelPrice: 0, scrapConsumedPrice: 0 },
      finalSettings,
      effectiveLevels(plan).lootChance,
    ));
  }

  const maxPrestigePerSkill = maxAffordablePrestige(prestigePoints);
  const shownEconomic = economicPlan ?? emptyEconomicPlan();
  const activeEconomicSkills = ECONOMIC_SKILLS
    .filter((def) => (shownEconomic.level[def.key] ?? 0) > 0)
    .map((def) => {
      const lv = shownEconomic.level[def.key] ?? 0;
      const pr = shownEconomic.prestige[def.key] ?? 0;
      return `${def.name} L${lv}${pr > 0 ? ` P${pr}` : ''}`;
    });
  const activeCompanyCount = ctx.companies.filter((slot) => slot.engine > 0).length;
  const shownBuildPlan = buildPlan ?? plan;
  const buildLevels = effectiveLevels(shownBuildPlan);
  const buildSettings = settingsForPlan(ctx, shownBuildPlan);
  const buildSessionHours = buildSettings.hoursPerDay;
  // DPD kartu dihitung ulang dengan sesi aktif, supaya toggle pill langsung
  // mengubah angka walaupun build belum di-generate ulang.
  const buildStats = useMemo(
    () => (builds ?? []).map((b) => computeCombatStats(buildLevels, b.gear, buildSettings)),
    [builds, buildLevels, buildSettings],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">Era Planer Optimizer</h1>
          <p className="mt-0.5 text-sm text-slate-500"> economy goals · live market prices</p>
        </div>
        <div className="inline-flex rounded-lg border border-slate-800 p-0.5">
          {(['simplified', 'customizable'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => {
                setView(mode);
                if (mode === 'customizable') setShowAdvanced(true);
              }}
              className={`rounded-md px-4 py-1.5 text-xs font-semibold capitalize transition ${view === mode ? 'bg-rose-600 text-white' : 'text-slate-400 hover:text-white'}`}
            >
              {mode}
            </button>
          ))}
        </div>
      </div>

      {saved.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto rounded-xl border border-slate-800 bg-[#0C0D13] px-3 py-2">
          <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-slate-500">Saved builds</span>
          {saved.map((entry) => (
            <div key={entry.id} className="group flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/60 py-1 pr-1 pl-2.5">
              <button type="button" onClick={() => setModalEntry(entry)} className="flex flex-col leading-tight text-left">
                <span className="max-w-32 truncate text-xs font-semibold text-slate-200">{entry.title}</span>
                <span className="font-mono text-[9px] text-slate-500">
                  {formatPrice(computeCombatStats(effectiveLevels(entry.context.plan), entry.gear, { ...finalSettings, prestigeBySkill: entry.context.plan.prestige, militaryRankPercent: entry.context.militaryRankPct, battleBonusPercent: entry.context.battleBonusPct }).dPD)}
                </span>
              </button>
              <button type="button" title="Use in optimizer" onClick={() => loadSaved(entry)} className="text-slate-500 hover:text-emerald-400"><Download className="size-3.5" /></button>
              <button type="button" title="Remove" onClick={() => deleteSaved(entry.id)} className="text-slate-600 hover:text-rose-400"><Trash2 className="size-3.5" /></button>
            </div>
          ))}
        </div>
      )}

      <ImportBar
        userId={userId}
        token={token}
        username={username}
        onUsername={setUsername}
        onImported={handleImported}
      />
      {profile && (
        <p className="text-xs text-emerald-400">
          {profile.username} · Lv {profile.leveling?.level ?? level} · prestige {prestigePoints} tersedia di optimizer.
        </p>
      )}
      {importWarning && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
          {importWarning}
        </p>
      )}

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {[
          { label: 'Level', value: String(level) },
          { label: 'DPH', value: fmtNum(stats.eDPH) },
          { label: 'DPD', value: fmtNum(stats.dPD) },
          { label: 'Net / hari', value: formatPrice(eco.net), accent: eco.net >= 0 ? 'text-emerald-400' : 'text-rose-400' },
        ].map((box) => (
          <div key={box.label} className="rounded-xl border border-slate-800/60 bg-[#0C0D13] px-3 py-2">
            <div className="text-[9px] font-bold uppercase tracking-wider text-slate-500">{box.label}</div>
            <div className={`mt-0.5 font-mono text-sm font-bold ${box.accent ?? 'text-white'}`}>{box.value}</div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-9">
        {[
          { label: 'Attack', value: fmtNum(displayAttack) },
          { label: 'Precision', value: `${fmtNum(stats.precision)}%` },
          { label: 'Crit', value: `${fmtNum(stats.critChance)}%` },
          { label: 'Crit dmg', value: `${fmtNum(stats.critDamage)}%` },
          { label: 'Armor', value: fmtNum(stats.armorTotal) },
          { label: 'Dodge', value: fmtNum(stats.dodgeTotal) },
          { label: 'Rank', value: `+${fmtNum(settings.militaryRankPercent)}%` },
          { label: 'Loot chance', value: `${fmtNum(lootChancePct)}%` },
          { label: 'Hunger', value: fmtNum(stats.maxHunger) },
        ].map((box) => (
          <div key={box.label} className="rounded-xl border border-slate-800/60 bg-[#0C0D13] px-3 py-2">
            <div className="text-[9px] font-bold uppercase tracking-wider text-slate-500">{box.label}</div>
            <div className="mt-0.5 font-mono text-sm font-bold text-white">{box.value}</div>
          </div>
        ))}
      </div>

      <section className="rounded-2xl border border-slate-800/60 bg-[#0C0D13] p-4">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
            <SlidersHorizontal className="size-4 text-slate-500" /> Skills
          </h3>
          <span className={`font-mono text-[10px] ${usage.skillPointsLeft < 0 || usage.prestigeLeft < 0 ? 'text-rose-400' : 'text-slate-500'}`}>
            {usage.skillPointsLeft} pts · {usage.prestigeLeft} PP sisa
            {activeEconomicSkills.length > 0 && (
              <b className="ml-1 font-semibold text-amber-300"> · {activeEconomicSkills.join(' · ')}</b>
            )}
            {(usage.skillPointsLeft < 0 || usage.prestigeLeft < 0) && ' · turunkan skill/prestige atau Optimalkan Skill'}
          </span>
          <button type="button" onClick={runOptimize} className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-500">
            <Wand2 className="size-3.5" /> Optimalkan Skill
          </button>
        </div>
        <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
          {COMBAT_SKILLS.filter((d) => d.key !== 'lootChance').map((def) => (
            <SkillPicker
              key={def.key}
              def={def}
              base={plan.base[def.key] ?? 0}
              prestige={plan.prestige[def.key] ?? 0}
              maxPrestige={maxPrestigePerSkill}
              unlocked={level >= def.unlockAtLevel}
              skillPointsLeft={usage.skillPointsLeft}
              prestigeLeft={usage.prestigeLeft}
              recommended={recommended ? effectiveLevels(recommended)[def.key] : null}
              onChangeBase={changeBase}
              onChangePrestige={changePrestige}
            />
          ))}
        </div>
      </section>

      <section className="rounded-2xl border border-slate-800/60 bg-[#0C0D13] p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
            <Shield className="size-4 text-slate-500" /> Gear & Consumables
          </h3>
          {Object.keys(currentGear).length > 0 && (
            <button type="button" onClick={() => setGear({ ...currentGear })} className="text-[10px] font-bold text-slate-500 hover:text-emerald-400">Pakai gear terpasang</button>
          )}
          <button type="button" onClick={() => { setCurrentGear({}); setGear({}); setLockedGear({}); }} className="text-[10px] font-bold text-slate-500 hover:text-rose-400">Kosongkan</button>
        </div>
        <div className="flex flex-wrap items-stretch gap-1 [&>*]:h-auto [&>*]:w-auto [&>*]:min-w-[96px] [&>*]:p-3 [&_img]:mx-auto [&_img]:my-2 [&_img]:size-12 [&_img]:object-contain">
          {GEAR_SLOTS.map(({ slot }) => (
            <GearPicker
              key={slot}
              slot={slot}
              label={SLOT_LABEL[slot]}
              options={gearOptions[slot] ?? []}
              current={currentGear[slot]}
              selected={lockedGear[slot]}
              onSelect={(piece) => setSlotGear(slot, piece)}
              onPatch={(patch) => {
                const piece = lockedGear[slot] ?? currentGear[slot];
                if (!piece) return;
                setSlotGear(slot, { ...piece, ...patch });
              }}
            />
          ))}
          <div className="relative">
            <button
              type="button"
              title={`Pill ${settings.pillEnabled ? 'aktif · sesi 8h' : 'off · sesi 24h'}`}
              onClick={() => setSettings((s) => ({ ...s, pillEnabled: !s.pillEnabled }))}
              className={`group relative aspect-square w-full overflow-hidden rounded-lg bg-[#0E1017] ring-1 ring-inset transition ${
                settings.pillEnabled ? 'ring-2 ring-rose-400 bg-rose-500/10' : 'ring-slate-800 hover:ring-slate-600'
              }`}
            >
              <ItemIcon itemCode="cocain" className={`absolute inset-0 size-full object-contain p-1.5 ${settings.pillEnabled ? '' : 'opacity-40 grayscale'}`} />
              <span className="absolute inset-x-0 bottom-0 truncate bg-black/45 px-1 py-0.5 text-center text-[9px] font-bold text-white uppercase">
                Pill · {settings.pillEnabled ? '8h' : '24h'}
              </span>
            </button>
          </div>
        </div>
        <p className="mt-2 text-[10px] text-slate-600">Klik kotak untuk lock rarity. “Any” berarti optimizer yang memilih. Badge “Now” = gear sedang terpasang. Pill aktif = sesi 8h, non-pill = 24h; ekonomi tetap dihitung 24h tanpa pill.</p>
      </section>

      <section className="rounded-2xl border border-slate-800/60 bg-[#0C0D13] p-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="block">
            <span className="mb-0.5 block text-[9px] font-bold uppercase tracking-wider text-slate-500">Optimize for</span>
            <select value={goal} onChange={(e) => setGoal(e.target.value as OptimizeGoal)} className="rounded-lg border border-slate-800 bg-[#08090C] px-2 py-1.5 text-xs text-slate-200 outline-none">
              {GOALS.map((g) => <option key={g.key} value={g.key}>{g.label} — {g.hint}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="mb-0.5 block text-[9px] font-bold uppercase tracking-wider text-slate-500">
              {goal === 'profiteer' ? 'Target case / hari' : 'Target damage / hari (dPD)'}
            </span>
            <input
              type="number"
              min={0}
              value={goal === 'profiteer' ? (targetCases ?? '') : (targetDamage ?? '')}
              placeholder="maks"
              onChange={(e) => {
                const raw = e.target.value;
                const value = raw === '' ? null : Math.max(0, Number(raw));
                if (goal === 'profiteer') setTargetCases(value);
                else setTargetDamage(value);
              }}
              className="w-32 rounded-lg border border-slate-800 bg-[#08090C] px-2 py-1.5 text-xs text-slate-200 outline-none"
            />
          </label>
          <div className="flex items-center gap-1 pb-0.5">
            <span className="text-[9px] font-bold uppercase tracking-wider text-slate-500">Mode</span>
            {([
              ['both', 'Skills + Gear'],
              ['skills', 'Skills'],
              ['gear', 'Gear'],
            ] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setMode(value)}
                className={`rounded-lg border px-2 py-1 text-[10px] font-bold uppercase tracking-wider transition ${
                  mode === value
                    ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-300'
                    : 'border-slate-800 text-slate-500 hover:border-slate-600 hover:text-slate-300'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={!buildPlan || mode === 'gear'}
            onClick={() => {
              if (!buildPlan) return;
              setPlan({ base: { ...buildPlan.base }, prestige: { ...buildPlan.prestige } });
              setRecommended(buildPlan);
            }}
            className="rounded-lg border border-emerald-600/50 px-3 py-2 text-[11px] font-bold text-emerald-300 hover:bg-emerald-500/10 disabled:opacity-40"
          >
            Pakai saran skill
          </button>
          <button type="button" onClick={runGenerate} disabled={generating} className="ml-auto inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-50">
            {generating ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
            {dirty && builds ? 'Update builds' : 'Generate builds'}
          </button>
        </div>

        {generating && (
          <div className="mt-2">
            <div className="mb-1 flex justify-between text-[9px] uppercase tracking-wider text-slate-500">
              <span>NSGA-II generation</span>
              <span>{Math.round(progress * 100)}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
              <div className="h-full rounded-full bg-rose-500 transition-all" style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
          </div>
        )}

        <div className="mt-3 flex flex-wrap gap-3 rounded-lg border border-slate-800/60 bg-[#0A0B10] p-2.5">
          <span className="text-[9px] font-bold uppercase tracking-wider text-slate-500">Cost factors</span>
          {([
            ['cases', 'Cases'],
            ['scrap', 'Scrap'],
            ['companies', 'Company engine'],
            ['baseIncome', 'Base income'],
          ] as const).map(([key, label]) => (
            <label key={key} className="flex items-center gap-1 text-[10px] text-slate-400">
              <input
                type="checkbox"
                checked={costFactors[key]}
                disabled={goal === 'profiteer' && key === 'cases'}
                onChange={(e) => setCostFactors((f) => ({ ...f, [key]: e.target.checked }))}
                className="accent-emerald-500"
              />
              {label}
            </label>
          ))}
          <label className="flex items-center gap-1 text-[10px] text-slate-400">
            Battle loot
            <select
              value={costFactors.battleLoot}
              onChange={(e) => setCostFactors((f) => ({ ...f, battleLoot: e.target.value as BattleLootMode }))}
              className="rounded border border-slate-800 bg-[#08090C] px-1.5 py-0.5 text-[10px] text-slate-300"
            >
              {BATTLE_LOOT_MODES.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-1 text-[10px] text-slate-400">
            Battle loot /1k override
            <input
              type="number"
              step="0.001"
              min="0"
              placeholder="auto"
              value={battleLootRate ?? ''}
              onChange={(e) => setBattleLootRate(e.target.value === '' ? null : Number(e.target.value))}
              className="w-16 rounded border border-slate-800 bg-[#08090C] px-1.5 py-0.5 text-[10px] text-slate-300"
            />
          </label>
          <span className="ml-auto text-[9px] text-slate-600">
            Employee income ditampilkan, tidak masuk scoring.
          </span>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-slate-800/60 bg-[#0A0B10] p-2.5">
          <span className="text-[9px] font-bold uppercase tracking-wider text-slate-500">Pin skills</span>
          {COMBAT_SKILLS.map((def) => (
            <button
              key={def.key}
              type="button"
              title={`${pins[def.key] ? 'Lepas pin' : 'Pin'} ${def.name}`}
              onClick={() => setPins((p) => ({ ...p, [def.key]: !p[def.key] }))}
              className={`rounded border px-1.5 py-0.5 text-[9px] ${pins[def.key] ? 'border-amber-500 bg-amber-500/15 text-amber-300' : 'border-slate-800 text-slate-500'}`}
            >
              {def.name.split(' ')[0]}
            </button>
          ))}
          {ECONOMIC_SKILLS.map((def) => (
            <button
              key={def.key}
              type="button"
              title={`${pins[def.key] ? 'Lepas pin' : 'Pin'} ${def.name}`}
              onClick={() => setPins((p) => ({ ...p, [def.key]: !p[def.key] }))}
              className={`rounded border px-1.5 py-0.5 text-[9px] ${pins[def.key] ? 'border-amber-500 bg-amber-500/15 text-amber-300' : 'border-slate-800 text-slate-500'}`}
            >
              {def.name}
            </button>
          ))}
        </div>

        {builds && !generating && (
          <div className="mt-4">
            <div className="mb-2 flex items-center justify-between text-[10px] text-slate-500">
              <span>{builds.length} build · sorted by {goal === 'profiteer' ? 'loot profit' : 'damage'}</span>
              <span>{selected.length}/4 selected</span>
            </div>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {[...builds]
                .sort((a, b) => goal === 'profiteer'
                  ? b.eco.lootProfit - a.eco.lootProfit
                  : b.stats.dPD - a.stats.dPD)
                .map((raw, i) => {
                  const gen = raw as GeneratedBuild;
                  const cardPlan = gen.plan ?? shownBuildPlan;
                  const cardEconomic = gen.economic ?? shownEconomic;
                  const cardCtx: OptimizerContext = { ...ctx, economicPlan: cardEconomic };
                  const cardSettings = settingsForPlan(cardCtx, cardPlan);
                  const cardStat = computeCombatStats(effectiveLevels(cardPlan), gen.gear, cardSettings);
                  const cardEco = economyFor(cardCtx, cardPlan, gen.gear, cardStat, 'combat');
                  const b = cardEco.breakdown;
                  const hours = cardSettings.hoursPerDay;
                  const profiteer = goal === 'profiteer';
                  const isSelected = selected.includes(i);
                  const gold = Boolean(gen.gold);
                  const minusRows = [
                    { label: 'gear', value: -b.gear },
                    { label: 'consumables', value: -(b.ammo + b.food + b.pill) },
                  ];
                  const plusRows = [
                    { label: 'selling', value: b.scrap },
                    { label: 'selling case and red', value: b.cases + b.redCases },
                    { label: 'rate /1k', value: b.rate },
                    { label: 'battle loot', value: b.battleLoot },
                    { label: 'from company engines', value: b.companies },
                    { label: 'daily base income', value: b.managerWork + b.selfWork },
                  ].filter((row) => Math.abs(row.value) >= 0.005);
                  const skillTiles = [
                    ...SKILL_ORDER.map((key) => ({
                      key,
                      label: SKILL_MAP[key].name.split(' ')[0],
                      level: cardPlan.base[key] ?? 0,
                      prestige: cardPlan.prestige[key] ?? 0,
                      pinned: Boolean(pins[key]),
                    })),
                    ...ECONOMIC_SKILLS.map((def) => ({
                      key: def.key,
                      label: def.name.split(' ')[0],
                      level: cardEconomic.level[def.key] ?? 0,
                      prestige: cardEconomic.prestige[def.key] ?? 0,
                      pinned: Boolean(pins[def.key]),
                    })),
                  ].filter((tile) => tile.level > 0 || tile.prestige > 0 || tile.pinned);
                  return (
                    <div key={gen.key || i} className={`rounded-xl border p-3 ${gold ? 'border-amber-400/80 bg-amber-500/5 ring-1 ring-amber-400/30' : isSelected ? 'border-rose-500/60 bg-rose-500/5' : 'border-slate-800 bg-[#0E1017]'}`}>
                      {/* Headline */}
                      <div className="text-center">
                        <div className={`font-mono text-[30px] font-bold leading-none ${gold ? 'text-amber-200' : 'text-white'}`}>
                          {profiteer ? `${fmtCard(cardEco.cases)} ` : ''}{profiteer ? 'CASE' : fmtCard(cardStat.dPD)}{!profiteer && <span className="ml-1 text-base">DMG</span>}
                        </div>
                        <div className="mt-1 text-[9px] font-bold uppercase tracking-widest text-slate-500">
                          {profiteer ? `cases / ${hours}h` : `average ${hours}h damage`}
                        </div>
                        <div className="mt-1 inline-flex items-center rounded-full border border-slate-700 bg-slate-800/40 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-slate-300">
                          target {gen.tier >= 0 ? '+' : ''}{gen.tier.toFixed(2)} /1k
                        </div>
                        {gold && (
                          <div className="mt-1 inline-flex items-center gap-1 rounded-full border border-amber-400/60 bg-amber-400/10 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-200">
                            <Crown className="size-3" /> highest damage
                          </div>
                        )}
                      </div>
                      {/* Net row */}
                      <div className="mt-2 grid grid-cols-2 gap-2 border-y border-slate-800 py-2 text-center">
                        <div>
                          <div className={`font-mono text-base font-bold ${profiteer ? (cardEco.lootProfit >= 0 ? 'text-emerald-300' : 'text-rose-300') : (cardEco.netCostPer1k <= 0 ? 'text-emerald-300' : 'text-rose-300')}`}>
                            {profiteer ? fmtSigned(cardEco.lootProfit) : fmtRate(cardEco.netCostPer1k)}
                          </div>
                          <div className="text-[9px] uppercase tracking-wider text-slate-500">{profiteer ? 'loot profit' : `${hours}h net cost`}</div>
                        </div>
                        <div>
                          <div className="font-mono text-base font-bold text-amber-300">{fmtRate(profiteer ? cardEco.netCostPer1k : cardEco.costPer1k)}</div>
                          <div className="text-[9px] uppercase tracking-wider text-slate-500">{profiteer ? 'net cost /1k' : 'cost / 1k dmg'}</div>
                        </div>
                      </div>
                      {/* Breakdown */}
                      <div className="mt-2 space-y-0.5 text-[10px]">
                        {minusRows.map((row) => (
                          <div key={row.label} className="flex justify-between gap-2">
                            <span className="truncate text-slate-400">{row.label}</span>
                            <b className="font-mono text-rose-300">{fmtSigned(row.value)}</b>
                          </div>
                        ))}
                        {plusRows.map((row) => (
                          <div key={row.label} className="flex justify-between gap-2">
                            <span className="truncate text-slate-400">{row.label}</span>
                            <b className="font-mono text-emerald-400">{fmtSigned(row.value)}</b>
                          </div>
                        ))}
                        <div className="mt-1 flex justify-between gap-2 border-t border-slate-800 pt-1 font-bold">
                          <span className="uppercase tracking-wider text-slate-300">net</span>
                          <b className={`font-mono ${cardEco.net >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{fmtSigned(cardEco.net)}</b>
                        </div>
                      </div>
                      {/* Skills */}
                      <div className="mt-2 border-t border-slate-800 pt-2">
                        <div className="mb-1 text-[9px] font-bold uppercase tracking-wider text-slate-500">skills</div>
                        <div className="grid grid-cols-6 gap-1 sm:grid-cols-9">
                          {skillTiles.map((tile) => (
                            <div key={tile.key} title={tile.label} className="relative rounded border border-slate-800 bg-[#08090C] px-0.5 py-1 text-center">
                              {tile.pinned && <Factory className="absolute right-0.5 top-0.5 size-2.5 text-amber-500" />}
                              <div className="truncate text-[8px] uppercase text-slate-500">{tile.label}</div>
                              <div className="font-mono text-sm font-bold leading-tight text-slate-100">{tile.level}</div>
                              {tile.prestige > 0 && <div className="font-mono text-[8px] font-bold text-amber-400">+{tile.prestige}</div>}
                            </div>
                          ))}
                        </div>
                      </div>
                      {/* Gear 4x2 */}
                      <div className="mt-2 border-t border-slate-800 pt-2">
                        <div className="mb-1 text-[9px] font-bold uppercase tracking-wider text-slate-500">gear</div>
                        <div className="grid grid-cols-4 gap-1">
                          {(['weapon', 'helmet', 'gloves', 'chest', 'pants', 'boots', 'ammo', 'food'] as GearSlot[]).map((slot) => {
                            const piece = gen.gear[slot];
                            const marginal = (statKey: string, value: number) => {
                              if (!piece) return 1;
                              const bumped: UnitGear = {
                                ...gen.gear,
                                [slot]: { ...piece, stats: { ...piece.stats, [statKey]: value } },
                              };
                              return Math.max(1, computeCombatStats(
                                effectiveLevels(cardPlan), bumped, cardSettings,
                              ).dPD - cardStat.dPD);
                            };
                            return (
                              <GearTile
                                key={slot}
                                slot={slot}
                                piece={piece}
                                history={piece ? (gearHistory[piece.code] ?? []) : []}
                                marginal={marginal}
                              />
                            );
                          })}
                        </div>
                      </div>
                      <div className="mt-2 flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSelected((s) => s.includes(i) ? s.filter((n) => n !== i) : s.length < 4 ? [...s, i] : s)}
                          className={`flex-1 rounded-lg border py-1.5 text-[11px] font-semibold ${isSelected ? 'border-rose-400 text-rose-300' : 'border-slate-700 text-slate-400 hover:border-slate-500'}`}
                        >
                          {isSelected ? '✓ Selected' : 'Select'}
                        </button>
                        <button type="button" onClick={() => applyGenerated(gen.gear, cardPlan)} className="rounded-lg border border-slate-700 px-2 py-1.5 text-[11px] text-slate-300 hover:border-emerald-500/50">Pakai</button>
                        <button type="button" title="Save build" onClick={() => saveBuild(gen.gear)} className="rounded-lg border border-slate-700 px-2 py-1.5 text-slate-300 hover:border-rose-400/50"><Save className="size-3.5" /></button>
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        )}
        {!builds && !generating && (
          <div className="mt-4 rounded-xl border border-dashed border-slate-800 py-8 text-center text-xs text-slate-600">
            Atur skill & gear, lalu tekan Generate builds.
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-slate-800/60 bg-[#0C0D13]">
        <button
          type="button"
          onClick={() => {
            if (view !== 'customizable') {
              setView('customizable');
              setShowAdvanced(true);
            } else {
              setShowAdvanced((v) => !v);
            }
          }}
          className="flex w-full items-center justify-between px-4 py-3 text-xs font-bold uppercase tracking-wider text-slate-400"
        >
          <span className="flex items-center gap-2"><Gem className="size-4 text-amber-500" /> Customizable · model, companies, income & combat log</span>
          <ChevronDown className={`size-4 transition ${showAdvanced ? 'rotate-180' : ''}`} />
        </button>
        {view === 'customizable' && showAdvanced && (
          <div className="space-y-4 border-t border-slate-800 px-4 py-4">
            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
              <NumberField label="Level" value={level} min={1} onChange={(v) => { setLevel(Math.max(1, Math.round(v))); setTotalSkillPoints(null); }} />
              <NumberField label="Prestige PP" value={prestigePoints} min={0} max={19} onChange={(v) => setPrestigePoints(Math.max(0, Math.round(v)))} />
              <NumberField label="Rank %" value={settings.militaryRankPercent} step={0.25} onChange={(v) => setSettings((s) => ({ ...s, militaryRankPercent: v }))} suffix="%" />
              <NumberField label="Battle %" value={settings.battleBonusPercent} onChange={(v) => setSettings((s) => ({ ...s, battleBonusPercent: v }))} suffix="%" />
              <NumberField label="Rate /1k (bounty + kontrak)" value={incomeRate(assumptions)} step={0.01} onChange={(v) => setAssumptions((a) => ({ ...a, ratePer1k: v, bounty: v }))} suffix="cc" />
              <NumberField label="Ammo / hit" value={settings.ammoPerHit} onChange={(v) => setSettings((s) => ({ ...s, ammoPerHit: Math.max(0, v) }))} />
              <NumberField label={settings.pillEnabled ? 'Jam / hari (pill 8h)' : 'Jam / hari (non-pill 24h)'} value={windowHours ?? (settings.pillEnabled ? 8 : 24)} max={24} readOnly={windowHours == null} onChange={() => {}} suffix="h" />
              <NumberField label="Window (0 = auto)" value={windowHours ?? 0} min={0} max={24} onChange={(v) => setWindowHours(v <= 0 ? null : Math.max(1, Math.min(24, Math.round(v))))} suffix="h" />
              <NumberField label="Poin non-combat ekstra" value={lockedPoints} min={0} onChange={(v) => setLockedPoints(Math.max(0, Math.round(v)))} />
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#0E1017] p-3">
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Strategic resources</h4>
                <span className="font-mono text-[9px] text-slate-600">{describeBonus(bonusFromCopies(strategicCopies)).join(' · ') || 'Belum ada bonus'}</span>
              </div>
              <div className="grid grid-cols-3 gap-2 md:grid-cols-6">
                {STRATEGIC_RESOURCES.map((def) => (
                  <label key={def.key} className="block">
                    <span className="block truncate text-[9px] text-slate-500">{def.name} <b className="text-emerald-400">L{copiesToLevel(strategicCopies[def.key])}</b></span>
                    <input
                      type="number"
                      min={0}
                      value={strategicCopies[def.key]}
                      onChange={(e) => {
                        const next = { ...strategicCopies, [def.key]: Math.max(0, Math.round(Number(e.target.value) || 0)) };
                        setStrategicCopies(next);
                        setSettings((s) => ({ ...s, strategicBonus: { ...s.strategicBonus, ...bonusFromCopies(next) } }));
                      }}
                      className="w-full rounded border border-slate-800 bg-[#08090C] px-1.5 py-1 font-mono text-xs text-slate-200"
                    />
                  </label>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#0E1017] p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h4 className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  <Coins className="size-3.5 text-amber-500" /> Companies · profit {formatPrice(companyDailyProfit(ctx.companies, companySlotsFor(ctx)))}/hari
                  <span className="font-normal normal-case tracking-normal text-slate-600">
                    ({Number.isFinite(companySlotsFor(ctx)) ? `${Math.min(companySlotsFor(ctx), activeCompanyCount)}/${activeCompanyCount}` : 'any'} slot aktif)
                  </span>
                </h4>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => setAnyCompanies((v) => !v)} className={`rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase ${anyCompanies ? 'border-rose-400 text-rose-300' : 'border-slate-700 text-slate-500'}`}>Any # of companies</button>
                  <button type="button" onClick={() => setCompanies(Array.from({ length: 19 }, () => emptyCompanySlot()))} className="text-slate-600 hover:text-rose-400"><RefreshCw className="size-3.5" /></button>
                </div>
              </div>
              <div className="max-h-56 overflow-y-auto">
                <table className="w-full text-left text-[10px]">
                  <thead className="text-slate-600"><tr><th className="py-1">#</th><th>Engine</th><th>Barang</th><th>Worker/day</th><th>PP value</th><th>Override</th></tr></thead>
                  <tbody>
                    {companies.map((slot, i) => (
                      <tr key={i} className="border-t border-slate-800/60">
                        <td className="py-1 font-mono text-slate-500">{i + 1}</td>
                        <td><input type="number" min={0} max={7} value={slot.engine} onChange={(e) => setCompanies((s) => s.map((c, n) => n === i ? { ...c, engine: Math.min(7, Math.max(0, Number(e.target.value) || 0)) } : c))} className="w-12 rounded border border-slate-800 bg-[#08090C] px-1 py-0.5 font-mono text-slate-200" /></td>
                        <td><input value={slot.good ?? ''} placeholder="good" onChange={(e) => setCompanies((s) => s.map((c, n) => n === i ? { ...c, good: e.target.value || null } : c))} className="w-20 rounded border border-slate-800 bg-[#08090C] px-1 py-0.5 text-slate-200" /></td>
                        <td><input type="number" step="0.01" value={slot.workerProfit ?? ''} onChange={(e) => setCompanies((s) => s.map((c, n) => n === i ? { ...c, workerProfit: e.target.value === '' ? null : Number(e.target.value) } : c))} className="w-20 rounded border border-slate-800 bg-[#08090C] px-1 py-0.5 font-mono text-slate-200" /></td>
                        <td><input type="number" step="0.01" value={slot.ppValue ?? ''} onChange={(e) => setCompanies((s) => s.map((c, n) => n === i ? { ...c, ppValue: e.target.value === '' ? null : Number(e.target.value) } : c))} className="w-20 rounded border border-slate-800 bg-[#08090C] px-1 py-0.5 font-mono text-slate-200" /></td>
                        <td><input type="number" step="0.01" value={slot.override ?? ''} onChange={(e) => setCompanies((s) => s.map((c, n) => n === i ? { ...c, override: e.target.value === '' ? null : Number(e.target.value) } : c))} className="w-20 rounded border border-slate-800 bg-[#08090C] px-1 py-0.5 font-mono text-slate-200" /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#0E1017] p-3">
              <h4 className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">Income assumptions</h4>
              <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
                <NumberField label="Cases (gold/case)" value={assumptions.cases} step={0.01} onChange={(v) => setAssumptions((a) => ({ ...a, cases: v }))} />
                <NumberField label="Red cases" value={assumptions.redCases} step={0.01} onChange={(v) => setAssumptions((a) => ({ ...a, redCases: v }))} />
                <NumberField label="Scrap" value={assumptions.scrap} step={0.01} onChange={(v) => setAssumptions((a) => ({ ...a, scrap: v }))} />
                <NumberField label="Manager work /day" value={assumptions.work} step={0.01} onChange={(v) => setAssumptions((a) => ({ ...a, work: v }))} />
                <NumberField label="Self-work /day" value={assumptions.loot} step={0.01} onChange={(v) => setAssumptions((a) => ({ ...a, loot: v }))} />
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#0E1017] p-3">
              <button type="button" onClick={() => setShowSimulation((v) => !v)} className="flex w-full items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-400">
                <span className="flex items-center gap-2"><Zap className="size-3.5 text-amber-400" /> Combat log</span>
                <ChevronDown className={`size-4 transition ${showSimulation ? 'rotate-180' : ''}`} />
              </button>
              {showSimulation && (
                <div className="mt-3 flex flex-wrap items-end gap-3">
                  <NumberField label="Jumlah hit" value={simHits} min={1} onChange={(v) => setSimHits(Math.max(1, Math.round(v)))} />
                  <button type="button" onClick={runSimulation} className="rounded-lg bg-amber-500 px-3 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400">Run simulation</button>
                  {simResult && (
                    <div className="flex flex-wrap gap-3 font-mono text-[11px] text-slate-400">
                      <span>Damage <b className="text-white">{fmtNum(simResult.totalDamage)}</b></span>
                      <span>Crit <b className="text-amber-300">{simResult.critPct.toFixed(1)}%</b></span>
                      <span>Miss <b className="text-slate-300">{simResult.missPct.toFixed(1)}%</b></span>
                      <span>Net <b className={simResult.netProfit >= 0 ? 'text-emerald-400' : 'text-rose-400'}>{fmtNum(simResult.netProfit)}</b></span>
                      <span>Cost/1k <b className="text-amber-400">{fmtNum(simResult.costPer1kDmg)}</b></span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
        {view === 'customizable' && !showAdvanced && (
          <button type="button" onClick={() => setShowAdvanced(true)} className="w-full border-t border-slate-800 px-4 py-2 text-left text-[11px] text-slate-500 hover:text-slate-300">
            Buka panel model, companies, income assumptions & combat log →
          </button>
        )}
      </section>

      {modalEntry && (
        <BuildModal
          entry={modalEntry}
          settings={finalSettings}
          onClose={() => setModalEntry(null)}
          onRename={(title) => updateSaved({ ...modalEntry, title })}
          onSave={updateSaved}
          onSaveCopy={saveCopy}
          onLoad={loadSaved}
        />
      )}
    </div>
  );
}
