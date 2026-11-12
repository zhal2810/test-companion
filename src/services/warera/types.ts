/**
 * Tipe hasil standar untuk semua panggilan WarEra.
 * Bentuk ini SENGAJA sama dengan `fetchWarera` yang lama supaya
 * komponen tidak perlu berubah saat backend diganti ke tRPC.
 */
export interface WareraResult<T> {
  success: boolean;
  error: string | null;
  data: T | null;
}

export interface WareraCall<P = unknown> {
  procedure: string;
  input?: P;
}
