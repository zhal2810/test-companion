import axios from 'axios';

const api = axios.create({ baseURL: '/api/tracker' });

export interface ContractBaselineData {
  baselines: Record<string, number>;
  sources: Record<string, string>;
  chains: Record<string, number>;
  meta: { firstSeenAt: string; lastSeenAt: string } | null;
}

export interface ContractBaselineUpsert {
  battleId: string;
  roundId: string;
  baselines?: Array<{
    auctionId: string;
    side: 'attacker' | 'defender';
    muId: string;
    value: number;
    source?: 'poll' | 'chain';
  }>;
  chains?: Array<{ side: 'attacker' | 'defender'; muId: string; value: number }>;
  meta?: { firstSeenAt?: string };
}

export const fetchContractBaseline = async (
  battleId: string,
  roundId: string,
): Promise<{ success: boolean; error: string | null; data: ContractBaselineData | null }> => {
  try {
    const res = await api.get('/contract-baseline', {
      params: { battleId, roundId },
      timeout: 8000,
    });
    return {
      success: res.data?.success !== false,
      error: res.data?.error || null,
      data: res.data?.data || null,
    };
  } catch (error: any) {
    return { success: false, error: error?.message || 'Gagal membaca baseline', data: null };
  }
};

export const upsertContractBaseline = async (
  payload: ContractBaselineUpsert,
): Promise<{ success: boolean; error: string | null }> => {
  try {
    const res = await api.post('/contract-baseline', payload, { timeout: 8000 });
    return { success: res.data?.success !== false, error: res.data?.error || null };
  } catch (error: any) {
    return { success: false, error: error?.message || 'Gagal menyimpan baseline' };
  }
};

export const cleanupContractBaseline = async (
  battleId: string,
): Promise<{ success: boolean; cleaned?: boolean; error?: string }> => {
  try {
    const res = await api.post('/contract-baseline', { action: 'cleanup', battleId }, { timeout: 10000 });
    return { success: res.data?.success !== false, cleaned: !!res.data?.cleaned, error: res.data?.error };
  } catch (error: any) {
    return { success: false, error: error?.message || 'Gagal menghapus baseline' };
  }
};
