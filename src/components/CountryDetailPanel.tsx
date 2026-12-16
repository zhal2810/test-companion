import React, { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Users, MapPin, Trophy, Coins, Swords, Landmark } from 'lucide-react';
import { getCountries, getCountryRegions, refreshCountry } from '../api/trackerApi';
import { logger } from '../core/logger';
import CountryFlag from './countries/CountryFlag';
import TrackingPanel from './TrackingPanel';


const INDONESIA_COUNTRY_ID = '6813b6d546e731854c7ac829';
import { fmtCompact, fmtDate, fmtInt, fmtNum, slugify } from './countries/format';
import type { CountryEntry, CountryRanking, CountryResource, RegionRow } from './countries/types';

function StatBox({ label, value, sub, accent = 'text-slate-200' }: { label: string; value: string; sub?: string; accent?: string }) {
  return (
    <div className="bg-slate-900/40 border border-slate-800/50 rounded-lg px-2.5 py-2">
      <div className="text-[8px] uppercase tracking-wider text-slate-500 font-bold">{label}</div>
      <div className={`text-sm font-mono font-black ${accent}`}>{value}</div>
      {sub && <div className="text-[9px] font-mono text-slate-500 mt-0.5">{sub}</div>}
    </div>
  );
}

function Section({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="bg-[#0C0D13] border border-slate-800/50 rounded-xl p-3 md:p-4 space-y-2.5">
      <div className="flex items-center gap-1.5 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
        {icon}{title}
      </div>
      {children}
    </section>
  );
}

function refLabel(ref: { name: string | null; code: string | null; id: string } | null | undefined) {
  if (!ref) return '—';
  return ref.name || String(ref.id || '').slice(0, 8);
}

function rankingLabel(key: string): string {
  return key
    .replace(/^country/, '')
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, (char) => char.toUpperCase())
    .trim();
}

function RankingRow({ name, ranking }: { name: string; ranking: CountryRanking }) {
  return (
    <div className="flex items-center justify-between gap-2 border-b border-slate-800/25 py-1.5 last:border-0">
      <span className="text-[11px] text-slate-300">{rankingLabel(name)}</span>
      <span className="flex items-center gap-2 text-[10px] font-mono">
        <span className="text-slate-200">{fmtNum(ranking.value, 2)}</span>
        <span className="text-slate-500">rank {ranking.rank ?? '—'}</span>
        {ranking.tier && <span className="text-amber-400 uppercase text-[8px] font-bold">{ranking.tier}</span>}
      </span>
    </div>
  );
}

function ResourceTable({ resources }: { resources: CountryResource[] }) {
  if (!resources.length) {
    return <div className="text-[11px] text-slate-600">Tidak ada strategic resource.</div>;
  }
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-800/50">
      <table className="min-w-full text-[10px]">
        <thead className="bg-slate-900/60 text-slate-500 uppercase text-[9px]">
          <tr>
            <th className="text-left px-2 py-1 font-bold">Resource</th>
            <th className="text-left px-2 py-1 font-bold">Regions</th>
          </tr>
        </thead>
        <tbody>
          {resources.map((resource) => {
            const regionList = Array.isArray(resource.regions) ? resource.regions : [];
            return (
              <tr key={resource.name} id={`resource-${slugify(resource.name)}`} className="scroll-mt-24 border-t border-slate-800/40">
                <td className="px-2 py-1.5 align-top whitespace-nowrap">
                  <span className="text-[11px] font-bold text-emerald-300">{resource.name}</span>
                  <span className="ml-1 font-mono text-slate-500">{regionList.length}</span>
                </td>
                <td className="px-2 py-1.5">
                  <div className="flex flex-wrap gap-1">
                    {regionList.length ? regionList.map((region) => (
                      <span key={region.id} className="font-mono bg-slate-950/70 border border-slate-800/50 rounded px-1.5 py-0.5 text-slate-300" title={region.id}>
                        {region.name || String(region.id || '').slice(0, 8)}
                      </span>
                    )) : <span className="text-slate-600">—</span>}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default function CountryDetailPanel() {
  const { countryId } = useParams<{ countryId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const [countries, setCountries] = useState<CountryEntry[]>([]);
  const [regions, setRegions] = useState<RegionRow[]>([]);
  const totalRegionIncome = useMemo(() => {
    if (!regions.length) return null;
    return regions.reduce((acc, r) => {
      if (!r.income) return acc;
      return {
        development: acc.development + (r.income.development || 0),
        strategicResourcesBonus: acc.strategicResourcesBonus + (r.income.strategicResourcesBonus || 0),
        employeeIncomeTax: acc.employeeIncomeTax + (r.income.employeeIncomeTax || 0),
        managerIncomeTax: acc.managerIncomeTax + (r.income.managerIncomeTax || 0),
        govType: acc.govType + (r.income.govType || 0),
        total: acc.total + (r.income.total || 0),
      };
    }, { development: 0, strategicResourcesBonus: 0, employeeIncomeTax: 0, managerIncomeTax: 0, govType: 0, total: 0 });
  }, [regions]);
  const [liveResources, setLiveResources] = useState<CountryResource[]>([]);
  const [liveAlliance, setLiveAlliance] = useState<any | null>(null);
  const [liveParty, setLiveParty] = useState<any | null>(null);
  const [liveDiplomacy, setLiveDiplomacy] = useState<any | null>(null);
  const [liveCountryData, setLiveCountryData] = useState<any | null>(null);
  const [nonAggressionUntil, setNonAggressionUntil] = useState<Record<string, string> | null>(null);
  const [snapshot, setSnapshot] = useState<any | null>(null);
  const [topUsers, setTopUsers] = useState<any[]>([]);
  const [topMus, setTopMus] = useState<any[]>([]);
  const [topParties, setTopParties] = useState<any[]>([]);
  const [buffs, setBuffs] = useState<any[]>([]);
  const [entityTab, setEntityTab] = useState<'users' | 'mus' | 'parties'>('users');
  const [userSort, setUserSort] = useState<'damage' | 'wealth' | 'level'>('damage');
  const [muSort, setMuSort] = useState<'damage' | 'wealth' | 'members'>('damage');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    (async () => {
      // 1. Load list countries (tetap butuh untuk mapping nama di list aliansi/pact)
      const countryResult = await getCountries<{ countries?: CountryEntry[] }>();
      if (cancelled) return;
      if (countryResult.success) {
        setCountries(Array.isArray(countryResult.data.countries) ? countryResult.data.countries : []);
      }

      if (countryId) {
        // 2. Detail live (country, regions, aliansi, partai, diplomasi) dari backend.
        const regionResult = await getCountryRegions<{
          regions?: RegionRow[];
          resources?: CountryResource[];
          alliance?: any;
          rulingParty?: any;
          diplomacy?: any;
          country?: any;
          nonAggressionUntil?: Record<string, string>;
        }>(countryId);

        if (cancelled) return;

        if (regionResult.success) {
          setRegions(Array.isArray(regionResult.data.regions) ? regionResult.data.regions : []);
          setLiveResources(Array.isArray(regionResult.data.resources) ? regionResult.data.resources : []);
          setLiveAlliance(regionResult.data.alliance || null);
          setLiveParty(regionResult.data.rulingParty || null);
          setLiveDiplomacy(regionResult.data.diplomacy || null);
          setNonAggressionUntil(regionResult.data.nonAggressionUntil || null);
          setLiveCountryData(regionResult.data.country || null);
        } else {
          logger.warn('API_REQUEST', 'load country regions failed', regionResult.details);
          setRegions([]);
          setLiveResources([]);
          setLiveAlliance(null);
          setLiveParty(null);
          setLiveCountryData(null);
        }
      }
      setLoading(false);
    })().catch((loadError) => {
      if (cancelled) return;
      setError('Gagal memuat data negara');
      setLoading(false);
    });

    return () => { cancelled = true; };
  }, [countryId]);

  useEffect(() => {
    if (!countryId) return;
    let cancelled = false;
    (async () => {
      try {
        const [sRes, uRes, mRes, pRes, bRes] = await Promise.all([
          fetch(`/api/country/${encodeURIComponent(countryId)}/snapshot`).then(r => r.json()).catch(() => null),
          fetch(`/api/country/${encodeURIComponent(countryId)}/users?sort=${userSort}&limit=20`).then(r => r.json()).catch(() => null),
          fetch(`/api/country/${encodeURIComponent(countryId)}/mus?sort=${muSort}&limit=20`).then(r => r.json()).catch(() => null),
          fetch(`/api/country/${encodeURIComponent(countryId)}/parties?limit=20`).then(r => r.json()).catch(() => null),
          fetch(`/api/country/${encodeURIComponent(countryId)}/buffs`).then(r => r.json()).catch(() => null),
        ]);
        if (cancelled) return;
        const sAny: any = sRes;
        const uAny: any = uRes;
        const mAny: any = mRes;
        const pAny: any = pRes;
        const bAny: any = bRes;
        setSnapshot(sAny?.success ? sAny : null);
        setTopUsers(Array.isArray(uAny?.data) ? uAny.data : []);
        setTopMus(Array.isArray(mAny?.data) ? mAny.data : []);
        setTopParties(Array.isArray(pAny?.data) ? pAny.data : []);
        setBuffs(Array.isArray(bAny?.data) ? bAny.data : []);
      } catch {
        if (!cancelled) {
          setSnapshot(null); setTopUsers([]); setTopMus([]); setTopParties([]); setBuffs([]);
        }
      }
    })();
    return () => { cancelled = true; };
  }, [countryId, userSort, muSort]);

  const countryBase = useMemo(
    () => countries.find((entry) => entry.id === countryId) || null,
    [countries, countryId]
  );

  // Gabungkan data DB dengan data Live
  const country = useMemo<CountryEntry | null>(() => {
    if (!liveCountryData) return countryBase;
    const rankings = liveCountryData.rankings || {};
    const liveWealth = rankings?.countryWealth?.value;
    const mergedWealth = liveWealth ?? countryBase?.wealth ?? liveCountryData.money ?? null;
    const mergedPop = liveCountryData.currentPopulation ?? countryBase?.pop ?? null;
    return {
      ...countryBase,
      ...liveCountryData,
      id: countryId,
      name: liveCountryData.name || countryBase?.name,
      money: liveCountryData.money ?? countryBase?.money,
      wealth: mergedWealth,
      wealthRank: rankings?.countryWealth?.rank ?? countryBase?.wealthRank,
      wealthPerCapita: mergedWealth != null && mergedPop != null && Number(mergedPop) > 0
        ? Number(mergedWealth) / Number(mergedPop)
        : countryBase?.wealthPerCapita ?? null,
      dev: liveCountryData.averageDevelopment ?? countryBase?.dev,
      coreDev: liveCountryData.coreDevelopment ?? countryBase?.coreDev,
      pop: mergedPop,
      active: rankings?.countryActivePopulation?.value ?? countryBase?.active,
      taxIncome: liveCountryData.taxes?.income ?? countryBase?.taxIncome,
      taxMarket: liveCountryData.taxes?.market ?? countryBase?.taxMarket,
      taxSelf: liveCountryData.taxes?.selfwork ?? liveCountryData.taxes?.selfWork ?? countryBase?.taxSelf,
      // `warsWith` API = array ID negara; UI butuh objek { id, name, code }.
      warsWith: (liveCountryData.warsWith || []).map((id: string) => {
        const mapped = countries.find((c) => c.id === id);
        return { id, name: mapped?.name || null, code: mapped?.code || null };
      }),
      updatedAt: liveCountryData.updatedAt || new Date().toISOString(),
    } as CountryEntry;
  }, [countryBase, liveCountryData, countryId, countries]);

  // Simpan data live ke DB di background (server-side, service key aman).
  // Maksimal sekali per 10 menit per negara per sesi.
  useEffect(() => {
    if (!countryId || !liveCountryData) return;
    const key = `country_refresh_${countryId}`;
    const last = Number(sessionStorage.getItem(key) || 0);
    if (Date.now() - last < 600000) return;
    sessionStorage.setItem(key, String(Date.now()));
    refreshCountry(countryId).catch(() => {});
  }, [countryId, liveCountryData]);

  useEffect(() => {
    if (loading || !country || !location.hash) return;
    const element = document.getElementById(location.hash.slice(1));
    if (element) element.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [loading, country, location.hash]);

  if (loading) {
    return <div className="max-w-5xl mx-auto py-16 text-center text-xs text-slate-500 animate-pulse">Memuat detail negara…</div>;
  }

  if (error) {
    return (
      <div className="max-w-3xl mx-auto bg-rose-950/20 border border-rose-500/30 rounded-xl p-6 text-center space-y-3">
        <div className="text-sm font-bold text-rose-300">{error}</div>
        <Link to="/negara" className="inline-flex items-center gap-1 text-xs text-sky-400 hover:text-sky-300">
          <ArrowLeft className="w-3.5 h-3.5" /> Kembali ke daftar negara
        </Link>
      </div>
    );
  }

  if (!country) {
    return (
      <div className="max-w-3xl mx-auto bg-slate-900/40 border border-slate-800/50 rounded-xl p-6 text-center space-y-3">
        <div className="text-sm font-bold text-white">Negara tidak ditemukan</div>
        <div className="text-[11px] text-slate-500 font-mono">{countryId}</div>
        <Link to="/negara" className="inline-flex items-center gap-1 text-xs text-sky-400 hover:text-sky-300">
          <ArrowLeft className="w-3.5 h-3.5" /> Kembali ke daftar negara
        </Link>
      </div>
    );
  }

  const income = country.income || totalRegionIncome;
  const alliance = country.alliance;
  const allianceMembers = alliance?.members?.length ? alliance.members : (country.mates || []);
  const rankings = Object.entries(country.rankings || {}).sort(([a], [b]) => a.localeCompare(b));
  // Backend tracker tidak selalu mengirim field ini — jaga agar halaman tidak blank.
  const pacts = Array.isArray(country.pacts) ? country.pacts : [];
  const warsWith = (Array.isArray(country.warsWith) ? country.warsWith : []).map((w: any) => {
    if (typeof w === 'string') {
      const mapped = countries.find((c) => c.id === w);
      return { id: w, name: mapped?.name || null, code: mapped?.code || null };
    }
    return {
      id: w?.id || w?._id,
      name: w?.name || countries.find((c) => c.id === (w?.id || w?._id))?.name || null,
      code: w?.code || countries.find((c) => c.id === (w?.id || w?._id))?.code || null,
    };
  });

  // Data DB (`specialized_item`) hanya nama resource tanpa daftar region.
  // Data live dari API resmi sudah lengkap (region per resource) → menangkan itu.
  const resources = liveResources.length
    ? liveResources
    : (Array.isArray(country.resources) ? country.resources : []);
  const orgs = Array.isArray(country.orgs) ? country.orgs : [];
  // NAP dari API datang sebagai map {countryId: tanggalISO}.
  const naps = Object.entries(nonAggressionUntil || {})
    .map(([id, at]) => ({ id, at: String(at) }))
    .filter((n) => n.at)
    .sort((a, b) => b.at.localeCompare(a.at));
  const activeNaps = naps.filter((n) => new Date(n.at).getTime() > Date.now());
  const napCountry = (id: string) => countries.find((c) => c.id === id);
  

  return (
    <div className="max-w-7xl mx-auto space-y-3">
      <button
        onClick={() => navigate('/negara')}
        className="inline-flex items-center gap-1.5 text-[11px] text-slate-400 hover:text-white cursor-pointer"
      >
        <ArrowLeft className="w-3.5 h-3.5" /> Daftar negara
      </button>

      <div className="bg-[#0C0D13] border border-slate-800/50 rounded-2xl p-4 md:p-5">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3 min-w-0">
            <CountryFlag code={country.code} name={country.name} className="w-10 h-8" />
            <div className="min-w-0">
              <h1 className="text-xl md:text-2xl font-extrabold text-white truncate">{country.name}</h1>
              <div className="text-[10px] text-slate-500 font-mono flex flex-wrap gap-x-3 gap-y-0.5">
                <span>{country.code ? country.code.toUpperCase() : 'NO CODE'}</span>
                <span>{country.govType || '—'}</span>
                <span>{country.id}</span>
              </div>
            </div>
          </div>
          <div className="text-right text-[10px] text-slate-500">
            <div>Updated</div>
            <div className="font-mono text-slate-300">{fmtDate(country.updatedAt || country.capturedAt)}</div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 mt-4">
          <StatBox
            label="Wealth (total)"
            value={fmtCompact(country.wealth)}
            sub={`${country.wealthRank ? `rank ${country.wealthRank}` : 'rank —'}${country.money != null ? ` · kas ${fmtCompact(country.money)}` : ''}`}
            accent="text-amber-300"
          />
          <StatBox label="Dev avg" value={fmtNum(country.dev)} sub={`core ${fmtNum(country.coreDev)}`} />
          <StatBox label="Pop" value={fmtInt(country.pop)} />
          <StatBox label="Active" value={fmtInt(country.active)} />
          <StatBox label="Pajak emp/Mkt/Mgr" value={`${country.taxIncome != null ? `${country.taxIncome}%` : '—'} / ${country.taxMarket != null ? `${country.taxMarket}%` : '—'} / ${country.taxSelf != null ? `${country.taxSelf}%` : '—'}`} />
          <StatBox label="Wealth / capita" value={fmtCompact(country.wealthPerCapita)} />
        </div>
      </div>

      <Section title="Snapshot Warga/MU/Party (DB)" icon={<Users className="w-3.5 h-3.5 text-emerald-400" />}>
        {!snapshot ? (
          <div className="text-[11px] text-slate-600">Snapshot belum tersedia (data masih dikumpulkan).</div>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              <StatBox label="Citizens (total)" value={fmtInt(snapshot.counts?.citizens_total)} sub={`detail ${fmtInt(snapshot.counts?.detail_fetched)}`} />
              <StatBox label="Active" value={fmtInt(snapshot.counts?.citizens_active)} sub={`known ${fmtInt(snapshot.counts?.citizens_active_known)}`} accent="text-emerald-300" />
              <StatBox label="Leveling" value={fmtInt(snapshot.counts?.leveling)} />
              <StatBox label="Eco / Dmg / Hyb" value={`${fmtInt(snapshot.counts?.eco_build)} / ${fmtInt(snapshot.counts?.damage_build)} / ${fmtInt(snapshot.counts?.hybrid_build)}`} />
              <StatBox label="Buffed / Debuffed" value={`${fmtInt(snapshot.counts?.buffed)} / ${fmtInt(snapshot.counts?.debuffed)}`} accent="text-amber-300" />
              <StatBox label="MU / Party" value={`${fmtInt(snapshot.counts?.mu_count)} / ${fmtInt(snapshot.counts?.party_count)}`} />
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {(['users','mus','parties'] as const).map((t) => (
                <button key={t} onClick={() => setEntityTab(t)} className={`text-[10px] px-2 py-1 rounded border ${entityTab===t ? 'bg-slate-800 border-slate-600 text-white' : 'bg-slate-950/40 border-slate-800 text-slate-400 hover:text-slate-200'}`}>
                  {t === 'users' ? 'Citizens' : t === 'mus' ? 'MU' : 'Party'}
                </button>
              ))}
              {entityTab === 'users' && (
                <div className="ml-auto flex items-center gap-1 text-[10px] text-slate-500">
                  <span>sort</span>
                  {(['damage','wealth','level'] as const).map((k) => (
                    <button key={k} onClick={() => setUserSort(k)} className={`px-1.5 py-0.5 rounded border ${userSort===k ? 'border-sky-500/50 text-sky-300' : 'border-slate-800 text-slate-500 hover:text-slate-300'}`}>{k}</button>
                  ))}
                </div>
              )}
              {entityTab === 'mus' && (
                <div className="ml-auto flex items-center gap-1 text-[10px] text-slate-500">
                  <span>sort</span>
                  {(['damage','wealth','members'] as const).map((k) => (
                    <button key={k} onClick={() => setMuSort(k)} className={`px-1.5 py-0.5 rounded border ${muSort===k ? 'border-sky-500/50 text-sky-300' : 'border-slate-800 text-slate-500 hover:text-slate-300'}`}>{k}</button>
                  ))}
                </div>
              )}
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-800/50">
              {entityTab === 'users' && (
                <table className="min-w-full text-[10px]">
                  <thead className="bg-slate-900/60 text-slate-500 uppercase text-[9px]">
                    <tr><th className="text-left px-2 py-1">User</th><th className="text-right px-2 py-1">Lv</th><th className="text-right px-2 py-1">Damage</th><th className="text-right px-2 py-1">Wealth</th><th className="text-left px-2 py-1">Build</th><th className="text-left px-2 py-1">Active</th></tr>
                  </thead>
                  <tbody>
                    {topUsers.length ? topUsers.map((u: any) => (
                      <tr key={String(u.user_id)} className="border-t border-slate-800/40">
                        <td className="px-2 py-1.5 text-slate-200">{u.username || String(u.user_id).slice(0, 8)}</td>
                        <td className="px-2 py-1.5 text-right font-mono text-slate-300">{fmtInt(u.level)}</td>
                        <td className="px-2 py-1.5 text-right font-mono text-slate-300">{fmtCompact(u.damage)}</td>
                        <td className="px-2 py-1.5 text-right font-mono text-amber-300">{fmtCompact(u.wealth)}</td>
                        <td className="px-2 py-1.5 text-slate-400">{u.build_type || '—'}</td>
                        <td className="px-2 py-1.5">{u.is_active === true ? <span className="text-emerald-400">yes</span> : u.is_active === false ? <span className="text-slate-500">no</span> : <span className="text-slate-600">?</span>}</td>
                      </tr>
                    )) : <tr><td className="px-2 py-2 text-slate-600" colSpan={6}>Belum ada data.</td></tr>}
                  </tbody>
                </table>
              )}
              {entityTab === 'mus' && (
                <table className="min-w-full text-[10px]">
                  <thead className="bg-slate-900/60 text-slate-500 uppercase text-[9px]">
                    <tr><th className="text-left px-2 py-1">MU</th><th className="text-right px-2 py-1">Members</th><th className="text-right px-2 py-1">Damage</th><th className="text-right px-2 py-1">Wealth</th></tr>
                  </thead>
                  <tbody>
                    {topMus.length ? topMus.map((m: any) => (
                      <tr key={String(m.mu_id)} className="border-t border-slate-800/40">
                        <td className="px-2 py-1.5 text-slate-200">{m.name || String(m.mu_id).slice(0, 8)}</td>
                        <td className="px-2 py-1.5 text-right font-mono text-slate-300">{fmtInt(m.members_count)}</td>
                        <td className="px-2 py-1.5 text-right font-mono text-slate-300">{fmtCompact(m.damage)}</td>
                        <td className="px-2 py-1.5 text-right font-mono text-amber-300">{fmtCompact(m.wealth)}</td>
                      </tr>
                    )) : <tr><td className="px-2 py-2 text-slate-600" colSpan={4}>Belum ada data.</td></tr>}
                  </tbody>
                </table>
              )}
              {entityTab === 'parties' && (
                <table className="min-w-full text-[10px]">
                  <thead className="bg-slate-900/60 text-slate-500 uppercase text-[9px]">
                    <tr><th className="text-left px-2 py-1">Party</th><th className="text-right px-2 py-1">Members</th><th className="text-left px-2 py-1">Active</th></tr>
                  </thead>
                  <tbody>
                    {topParties.length ? topParties.map((p: any) => (
                      <tr key={String(p.party_id)} className="border-t border-slate-800/40">
                        <td className="px-2 py-1.5 text-slate-200">{p.name || String(p.party_id).slice(0, 8)}</td>
                        <td className="px-2 py-1.5 text-right font-mono text-slate-300">{fmtInt(p.members_count)}</td>
                        <td className="px-2 py-1.5">{p.is_active === true ? <span className="text-emerald-400">yes</span> : p.is_active === false ? <span className="text-slate-500">no</span> : <span className="text-slate-600">?</span>}</td>
                      </tr>
                    )) : <tr><td className="px-2 py-2 text-slate-600" colSpan={3}>Belum ada data.</td></tr>}
                  </tbody>
                </table>
              )}
            </div>

            <div className="pt-3 mt-3 border-t border-slate-800/40">
              <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                Buff / Debuff aktif ({buffs.length})
              </div>
              <div className="overflow-x-auto rounded-lg border border-slate-800/50">
                <table className="min-w-full text-[10px]">
                  <thead className="bg-slate-900/60 text-slate-500 uppercase text-[9px]">
                    <tr>
                      <th className="text-left px-2 py-1">User</th>
                      <th className="text-left px-2 py-1">Jenis</th>
                      <th className="text-left px-2 py-1">Kode</th>
                      <th className="text-left px-2 py-1">Berakhir</th>
                    </tr>
                  </thead>
                  <tbody>
                    {buffs.length ? buffs.flatMap((b: any) => [
                      ...(b.buff_end_at ? [{
                        key: `${b.user_id}-buff`,
                        user: b.username,
                        kind: 'Buff',
                        codes: b.buff_codes || [],
                        until: b.buff_end_at,
                      }] : []),
                      ...(b.debuff_end_at ? [{
                        key: `${b.user_id}-debuff`,
                        user: b.username,
                        kind: 'Debuff',
                        codes: b.debuff_codes || [],
                        until: b.debuff_end_at,
                      }] : []),
                    ]).map((row: any) => (
                      <tr key={row.key} className="border-t border-slate-800/40">
                        <td className="px-2 py-1.5 text-slate-200">{row.user}</td>
                        <td className={`px-2 py-1.5 font-bold ${row.kind === 'Buff' ? 'text-emerald-400' : 'text-rose-400'}`}>{row.kind}</td>
                        <td className="px-2 py-1.5 font-mono text-slate-400">{(row.codes || []).join(', ') || '—'}</td>
                        <td className="px-2 py-1.5 font-mono text-slate-300">{fmtDate(row.until)}</td>
                      </tr>
                    )) : (
                      <tr><td className="px-2 py-2 text-slate-600" colSpan={4}>Tidak ada buff/debuff aktif.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </Section>

      <Section title="Aliansi" icon={<Users className="w-3.5 h-3.5 text-sky-400" />}>
        {liveAlliance ? (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <StatBox label="name" value={liveAlliance.name || '—'} />
              <StatBox label="Leader" value={liveAlliance.leaderName || '—'} sub={liveAlliance.leader || undefined} />
              <StatBox label="Dev avg" value={fmtNum(liveAlliance.averageDevelopment)} sub={`core ${fmtNum(liveAlliance.coreDevelopment)}`} />
              <StatBox label="Members" value={fmtInt(liveAlliance.memberCount)} sub={liveAlliance.members?.[0] ? `core ${fmtNum(liveAlliance.members[0].coreDevelopment || 0)}` : ''} />
            </div>
            <div className="flex flex-wrap gap-3 text-[10px] text-slate-500 font-mono">
              <span>scheme {liveAlliance.scheme || '—'}</span>
              <span>map {liveAlliance.mapAccent || '—'}</span>
              <span>created {fmtDate(liveAlliance.createdAt)}</span>
              <span>updated {fmtDate(liveAlliance.updatedAt)}</span>
            </div>
            <div className="flex flex-wrap gap-1 mt-1">
              {(liveAlliance.members || []).length > 0 ? (liveAlliance.members || []).map((member: any) => (
                <span key={member.id} className="inline-flex items-center gap-1 text-[10px] bg-slate-900 border border-slate-800/50 rounded-full px-2 py-0.5 text-slate-300">
                  <CountryFlag code={countries.find((c) => c.id === member.id)?.code} name={countries.find((c) => c.id === member.id)?.name || ''} />
                  {countries.find((c) => c.id === member.id)?.name || String(member.id || '').slice(0, 8)}
                  {member.averageDevelopment != null && <span className="text-slate-500 font-mono">{fmtNum(member.averageDevelopment, 1)}</span>}
                  {member.suspended && <span className="text-rose-400 font-bold">suspend</span>}
                </span>
              )) : <span className="text-[11px] text-slate-600">Tidak ada anggota.</span>}
            </div>

            {liveAlliance.bonuses && (
              <div className="mt-4 pt-4 border-t border-slate-800/30 space-y-3">
                {liveAlliance.bonuses.regionIds && Object.keys(liveAlliance.bonuses.regionIds).length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Alliance Strategic Resources</div>
                    <div className="flex flex-wrap gap-1.5">
                      {Object.entries(liveAlliance.bonuses.regionIds).map(([res, ids]: [string, any]) => (
                        <div key={res} className="bg-emerald-950/20 border border-emerald-500/20 rounded px-2 py-1 flex items-center gap-2">
                          <span className="text-[11px] font-bold text-emerald-400 capitalize">{res}</span>
                          <span className="text-[9px] font-mono text-emerald-600">{(ids || []).length} region</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                
                {liveAlliance.bonuses.bonuses && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {Object.entries(liveAlliance.bonuses.bonuses.skills || {}).map(([key, val]) => (
                      <div key={key} className="bg-sky-950/10 border border-sky-500/10 rounded p-1.5">
                        <div className="text-[8px] text-slate-500 uppercase font-bold">{key.replace(/([A-Z])/g, ' $1')}</div>
                        <div className="text-[11px] font-mono font-black text-sky-400">+{String(val)}%</div>
                      </div>
                    ))}
                    {liveAlliance.bonuses.bonuses.developmentPercent > 0 && (
                      <div className="bg-amber-950/10 border border-amber-500/10 rounded p-1.5">
                        <div className="text-[8px] text-slate-500 uppercase font-bold">Dev Bonus</div>
                        <div className="text-[11px] font-mono font-black text-amber-400">+{liveAlliance.bonuses.bonuses.developmentPercent}%</div>
                      </div>
                    )}
                    {liveAlliance.bonuses.bonuses.productionPercent > 0 && (
                      <div className="bg-emerald-950/10 border border-emerald-500/10 rounded p-1.5">
                        <div className="text-[8px] text-slate-500 uppercase font-bold">Production</div>
                        <div className="text-[11px] font-mono font-black text-emerald-400">+{liveAlliance.bonuses.bonuses.productionPercent}%</div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="mt-4 pt-4 border-t border-slate-800/30 space-y-1.5">
              <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Country Strategic Resources ({resources.length})</div>
              <ResourceTable resources={resources} />
            </div>
          </>
        ) : (
          <div className="space-y-2">
            <div className="text-[11px] text-slate-600">Tanpa aliansi.</div>
            <div className="pt-2 border-t border-slate-800/30 space-y-1.5">
              <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Country Strategic Resources ({resources.length})</div>
              <ResourceTable resources={resources} />
            </div>
          </div>
        )}
      </Section>

      <Section title="Rankings" icon={<Trophy className="w-3.5 h-3.5 text-amber-400" />}>
        {rankings.length ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6">
            {rankings.map(([key, ranking]) => <RankingRow key={key} name={key} ranking={ranking} />)}
          </div>
        ) : <div className="text-[11px] text-slate-600">Tidak ada ranking.</div>}
      </Section>

      <Section title="Income" icon={<Coins className="w-3.5 h-3.5 text-emerald-400" />}>
        {income ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <StatBox label="Development" value={fmtNum(income.development, 4)} />
            <StatBox label="Strategic bonus" value={fmtNum(income.strategicResourcesBonus, 4)} />
            <StatBox label="Employee tax" value={fmtNum(income.employeeIncomeTax, 4)} />
            <StatBox label="Manager tax" value={fmtNum(income.managerIncomeTax, 4)} />
            <StatBox label="Gov type" value={fmtNum(income.govType, 4)} />
            <StatBox label="Total" value={fmtNum(income.total, 4)} accent="text-emerald-300" />
          </div>
        ) : <div className="text-[11px] text-slate-600">Tidak ada data income.</div>}
      </Section>

      <Section title="Diplomasi" icon={<Swords className="w-3.5 h-3.5 text-rose-400" />}>
        <div className="space-y-2 text-[11px]">
          {liveDiplomacy ? (
            <div className="space-y-3">
              {liveDiplomacy.swornEnemy && (
                <div className="bg-rose-950/10 border border-rose-500/20 rounded-lg p-2">
                  <div className="text-[9px] font-bold text-rose-400 uppercase mb-1">Musuh</div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 text-rose-300 font-bold">
                      <CountryFlag code={countries.find(c => c.id === liveDiplomacy.swornEnemy.enemy)?.code} name={countries.find(c => c.id === liveDiplomacy.swornEnemy.enemy)?.name || ''} />
                      {countries.find(c => c.id === liveDiplomacy.swornEnemy.enemy)?.name || String(liveDiplomacy.swornEnemy.enemy).slice(0, 8)}
                    </span>
                    <span className="text-[10px] font-mono text-rose-400">+{liveDiplomacy.swornEnemy.bonusPercent}%</span>
                  </div>
                </div>
              )}
              <div>
                <span className="text-slate-500">Defensive pacts ({liveDiplomacy.defensivePacts.length}): </span>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {liveDiplomacy.defensivePacts.map((p: any) => {
                    const partner = countries.find(c => c.id === p.partner);
                    return (
                      <span key={p.partner} className="inline-flex items-center gap-1 bg-slate-900 border border-slate-800/50 rounded-full px-2 py-0.5 text-slate-300">
                        <CountryFlag code={partner?.code} name={partner?.name || ''} />
                        {partner?.name || String(p.partner).slice(0, 8)}
                        <span className="text-[9px] font-mono text-emerald-400">+{p.bonusPercent}%</span>
                        {p.damagesDealt > 0 && <span className="text-[9px] font-mono text-slate-500">DMG {fmtCompact(p.damagesDealt)}</span>}
                      </span>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            <>
              <div>
                <span className="text-slate-500">Musuh: </span>
                {country.enemy ? (
                  <span className="inline-flex items-center gap-1 text-rose-300 font-bold"><CountryFlag code={country.enemy.code} name={country.enemy.name || ''} />{refLabel(country.enemy)}</span>
                ) : <span className="text-slate-600">—</span>}
              </div>
              <div>
                <span className="text-slate-500">Defensive pacts ({pacts.length}): </span>
                {pacts.length ? pacts.map((pact) => (
                  <span key={pact.id} className="inline-flex items-center gap-1 mr-1 mb-1 bg-slate-900 border border-slate-800/50 rounded-full px-2 py-0.5 text-slate-300">
                    <CountryFlag code={pact.code} name={pact.name || ''} />{refLabel(pact)}
                  </span>
                )) : <span className="text-slate-600">—</span>}
              </div>
            </>
          )}
          <div>
            <span className="text-slate-500">Wars with ({warsWith.length}): </span>
            {warsWith.length ? warsWith.map((target) => (
              <span key={target.id} className="inline-flex items-center gap-1 mr-1 mb-1 bg-rose-950/20 border border-rose-500/20 rounded-full px-2 py-0.5 text-rose-300">
                <CountryFlag code={target.code} name={target.name || ''} />{refLabel(target)}
              </span>
            )) : <span className="text-slate-600">—</span>}
          </div>
          <div>
            <span className="text-slate-500">Non-aggression aktif ({activeNaps.length}): </span>
            <div className="mt-1 flex flex-wrap gap-1">
              {activeNaps.length ? activeNaps.map((nap) => (
                <span key={nap.id} title={`${nap.id} · ${nap.at}`} className="inline-flex items-center gap-1 bg-cyan-950/20 border border-cyan-500/20 rounded-full px-2 py-0.5 text-cyan-200">
                  <CountryFlag code={napCountry(nap.id)?.code} name={napCountry(nap.id)?.name || ''} />
                  {napCountry(nap.id)?.name || String(nap.id).slice(0, 8)}
                  <span className="font-mono text-[9px] text-cyan-400">{fmtDate(nap.at)}</span>
                </span>
              )) : <span className="text-slate-600">—</span>}
            </div>
            {naps.length > activeNaps.length && (
              <div className="text-[9px] text-slate-600 mt-1">{naps.length - activeNaps.length} NAP kedaluwarsa</div>
            )}
          </div>
        </div>
      </Section>

      <Section title="Partai Berkuasa" icon={<Landmark className="w-3.5 h-3.5 text-slate-400" />}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
          <div className="bg-slate-900/40 border border-slate-800/50 rounded-lg p-2 space-y-1">
            <div>
              <span className="text-slate-500">Ruling party: </span>
              {liveParty ? (
                <span className="inline-flex items-center gap-1.5 font-bold text-white">
                  {liveParty.avatarUrl && <img src={liveParty.avatarUrl} alt="" className="w-3.5 h-3.5 rounded-full object-cover" />}
                  {liveParty.name}
                </span>
              ) : <span className="font-mono text-slate-300">{country.rulingParty || '—'}</span>}
            </div>
            {liveParty?.description && <div className="text-[10px] text-slate-400 italic">"{liveParty.description}"</div>}
            <div className="text-[10px] text-slate-400">
              Leader: <span className="font-mono text-slate-200">{liveParty?.leaderName || (liveParty?.leader ? String(liveParty.leader).slice(0, 8) : '—')}</span>
              {liveParty?.memberCount != null && <span className="ml-2 text-slate-500">members {liveParty.memberCount}</span>}
            </div>
            <div className="text-[10px] text-slate-400">
              Congress ({Array.isArray(liveParty?.congress) ? liveParty.congress.length : 0}):
              <div className="flex flex-wrap gap-1 mt-1">
                {Array.isArray(liveParty?.congress) && liveParty.congress.length ? liveParty.congress.map((m: any) => (
                  <span key={m.id} title={m.id} className="inline-flex items-center gap-1 bg-slate-950/70 border border-slate-800/50 rounded-full px-1.5 py-0.5 font-mono text-[9px] text-slate-300">
                    {m.name || String(m.id || '').slice(0, 8)}
                  </span>
                )) : <span className="text-slate-600">—</span>}
              </div>
            </div>
            {liveParty?.congressListUpdatedAt && (
              <div className="text-[9px] text-slate-500 font-mono">congress updated {fmtDate(liveParty.congressListUpdatedAt)}</div>
            )}
          </div>
          
        </div>
      </Section>

      {countryId === INDONESIA_COUNTRY_ID && (
        <Section title="Donasi & Biaya Negara (Indonesia)" icon={<Coins className="w-3.5 h-3.5 text-emerald-400" />}>
          <TrackingPanel countryId={countryId} />
        </Section>
      )}

      <Section title="Regions" icon={<MapPin className="w-3.5 h-3.5 text-sky-400" />}>
        {regions.length ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {regions.map((region) => (
              <div key={region.region_id} className="bg-slate-900/40 border border-slate-800/50 rounded-lg px-2.5 py-2 text-[10px] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-slate-200 font-bold truncate flex items-center gap-1.5">
                      {region.name || String(region.region_id || '').slice(0, 8)}
                      {region.is_capital && <span className="text-[8px] bg-amber-500/20 text-amber-500 px-1 rounded uppercase">Capital</span>}
                    </div>
                    <div className="text-slate-500 font-mono truncate">
                      {region.code || '—'} · {region.biome || '—'} · {region.climate || '—'}
                    </div>
                  </div>
                  <div className="text-right font-mono text-slate-400 shrink-0 leading-tight">
                    <div>dev {fmtNum(region.development, 1)}</div>
                    <div>pop {fmtInt(region.current_population)}</div>
                    <div className="text-emerald-500 font-bold">{region.deposit_type || 'no resource'}</div>
                  </div>
                </div>

                {region.income && (
                  <div className="pt-2 border-t border-slate-800/40 grid grid-cols-3 gap-x-2 gap-y-1">
                    <div className="space-y-0.5">
                      <div className="text-[7px] text-slate-500 uppercase font-bold">Dev Inc</div>
                      <div className="font-mono text-slate-300">{fmtNum(region.income.development, 2)}</div>
                    </div>
                    <div className="space-y-0.5">
                      <div className="text-[7px] text-slate-500 uppercase font-bold">SR Bonus</div>
                      <div className="font-mono text-slate-300">{fmtNum(region.income.strategicResourcesBonus, 2)}</div>
                    </div>
                    <div className="space-y-0.5">
                      <div className="text-[7px] text-slate-500 uppercase font-bold">Emp Tax</div>
                      <div className="font-mono text-slate-300">{fmtNum(region.income.employeeIncomeTax, 2)}</div>
                    </div>
                    <div className="space-y-0.5">
                      <div className="text-[7px] text-slate-500 uppercase font-bold">Mgr Tax</div>
                      <div className="font-mono text-slate-300">{fmtNum(region.income.managerIncomeTax, 2)}</div>
                    </div>
                    <div className="space-y-0.5">
                      <div className="text-[7px] text-slate-500 uppercase font-bold">Gov</div>
                      <div className="font-mono text-slate-300">{fmtNum(region.income.govType, 2)}</div>
                    </div>
                    <div className="space-y-0.5">
                      <div className="text-[7px] text-emerald-500 uppercase font-bold">Total</div>
                      <div className="font-mono text-emerald-400 font-bold">{fmtNum(region.income.total, 2)}</div>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : <div className="text-[11px] text-slate-600">Tidak ada data region.</div>}
      </Section>

      <details className="bg-[#0C0D13] border border-slate-800/50 rounded-xl p-3">
        <summary className="text-[10px] font-bold text-slate-400 uppercase tracking-wider cursor-pointer">Raw data API</summary>
        <pre className="mt-2 text-[9px] font-mono text-slate-400 overflow-x-auto whitespace-pre-wrap break-words">
          {JSON.stringify(country.raw || country, null, 2)}
        </pre>
      </details>
    </div>
  );
}
