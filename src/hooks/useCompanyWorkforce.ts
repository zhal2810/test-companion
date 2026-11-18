import { useEffect, useState } from 'react';
import {
  fetchWarera,
  getCompaniesByUserId,
  getCompanyRoster,
  getMyWorkforceSummary,
  getUserEcoSkills,
} from '../api/apiClient';
import { getMarketOverview } from '../api/trackerApi';

export interface CompanyWorkforceData {
  companies: any[];
  rosterByCompanyId: Record<string, any>;
  wfMetrics: any | null;
  userEco: any | null;
  marketItems: any[];
  /** regionId → kode/nama negara */
  countryByRegion: Record<string, string>;
  /** regionId → negara asli + status core (terhubung ibukota). */
  regionInfo: Record<
    string,
    { countryId: string; countryCode: string; name?: string; core: boolean }
  >;
}

/**
 * Sumber data bersama untuk Saya → Pabrik dan Tools → Pabrik & Perusahaan.
 * Mengambil daftar company milik user, roster karyawan tiap company,
 * ringkasan workforce, skill eco, dan overview pasar (harga median 7 hari).
 */
export function useCompanyWorkforce(userId: string | null, token: string | null = null) {
  const [data, setData] = useState<CompanyWorkforceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!userId) {
      setData(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    (async () => {
      const companyRes = await getCompaniesByUserId(userId, token);
      if (cancelled) return;

      const companies = companyRes.success ? (companyRes.companies || []) : [];
      const [wfRes, ecoRes, marketRes, regionRes, rosterList] = await Promise.all([
        getMyWorkforceSummary(token),
        getUserEcoSkills(userId, token),
        getMarketOverview<{ items?: any[] }>(),
        fetchWarera('region.getRegionsObject', {}, token),
        Promise.all(
          companies.map(async (c: any) => {
            const id = String(c?._id || c?.id || '');
            if (!id) return [id, null] as const;
            const r = await getCompanyRoster(id, token);
            return [id, r.success ? r.data : null] as const;
          }),
        ),
      ]);
      if (cancelled) return;

      const rosterByCompanyId: Record<string, any> = {};
      for (const [id, roster] of rosterList) {
        if (id) rosterByCompanyId[id] = roster;
      }

      const countryByRegion: Record<string, string> = {};
      const regionInfo: CompanyWorkforceData['regionInfo'] = {};
      const regionPayload: any = regionRes?.success ? regionRes.data : null;
      const regionList = Array.isArray(regionPayload?.regions)
        ? regionPayload.regions
        : Array.isArray(regionPayload)
          ? regionPayload
          : [];
      for (const region of regionList) {
        if (!region) continue;
        const regionId = String(region?._id || region?.id || '');
        if (!regionId) continue;
        const country = region?.countryData?.code || region?.countryData?.name || region?.country || '';
        if (country) countryByRegion[regionId] = String(country);
        regionInfo[regionId] = {
          countryId: String(region?.countryData?._id || region?.country || ''),
          countryCode: String(region?.countryData?.code || region?.countryCode || country || ''),
          name: region?.name ? String(region.name) : undefined,
          core: Boolean(region?.isLinkedToCapital),
        };
      }

      setData({
        companies,
        rosterByCompanyId,
        wfMetrics: wfRes.success ? wfRes.data : null,
        userEco: ecoRes.success ? ecoRes.data : null,
        marketItems: marketRes.success ? (marketRes.data?.items || []) : [],
        countryByRegion,
        regionInfo,
      });
      setLoading(false);
    })().catch((err: any) => {
      if (cancelled) return;
      setError(err?.message || 'Gagal memuat data perusahaan.');
      setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [userId, token]);

  return { data, loading, error };
}
