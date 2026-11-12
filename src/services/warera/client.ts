/**
 * Adapter tunggal ke WarEra API.
 *
 * SEKARANG : memakai proxy lokal `/api/players/:procedure` lewat `fetchWarera`.
 * NANTI    : cukup ganti isi `query` + `batch` di file ini ke
 *            `@wareraprojects/api` (tRPC). Komponen tidak perlu disentuh.
 *
 * Aturan main:
 * - Jangan panggil `fetchWarera` langsung dari komponen. Selalu lewat
 *   service domain (`userService`, `transactionService`, dst).
 * - `batch` meniru perilaku tRPC batching: kumpulkan beberapa prosedur,
 *   kirim sekali, lalu kembalikan array hasil dengan urutan tetap.
 */
import { fetchWarera } from '../../api/apiClient';
import type { WareraCall, WareraResult } from './types';

export const wareraClient = {
  /** Satu prosedur. Di tRPC nanti: `client[router][method](input)`. */
  async query<T>(
    procedure: string,
    input?: unknown,
    token: string | null = null,
  ): Promise<WareraResult<T>> {
    const res = await fetchWarera(procedure, input, token);
    return res as WareraResult<T>;
  },

  /** Versi yang melempar error. Cocok untuk `try/catch` di service. */
  async queryOrThrow<T>(
    procedure: string,
    input?: unknown,
    token: string | null = null,
  ): Promise<T> {
    const res = await wareraClient.query<T>(procedure, input, token);
    if (!res.success || res.data == null) {
      throw new Error(res.error || `Panggilan ${procedure} gagal`);
    }
    return res.data;
  },

  /**
   * Batch N prosedur.
   *
   * Saat ini dijalankan paralel (`Promise.all`) karena proxy lokal hanya
   * menerima satu prosedur per request. Saat pindah ke tRPC, method ini
   * otomatis memakai `httpBatchLink` (satu HTTP request untuk semua call)
   * tanpa mengubah pemanggil.
   *
   * Hasil selalu array dengan urutan sama seperti `calls`.
   */
  async batch<T = unknown[]>(
    calls: WareraCall[],
    token: string | null = null,
  ): Promise<WareraResult<T>> {
    if (calls.length === 0) {
      return { success: true, error: null, data: [] as unknown as T };
    }

    const results = await Promise.all(
      calls.map((call) => wareraClient.query(call.procedure, call.input, token)),
    );

    const failed = results.find((res) => !res.success);
    if (failed) {
      return { success: false, error: failed.error, data: null };
    }

    return {
      success: true,
      error: null,
      data: results.map((res) => res.data) as unknown as T,
    };
  },
};
