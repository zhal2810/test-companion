// src/core/result.ts
/**
 * ATURAN 5: STRUCTURED RETURN VALUES
 * Standar industri Result<T, E> agar fungsi tidak pernah mengembalikan 'false' atau 'null' tanpa alasan.
 */

export interface SuccessResult<T> {
  readonly success: true;
  readonly data: T;
  readonly meta?: Record<string, unknown>;
}

export interface ErrorResult<E = string> {
  readonly success: false;
  readonly error: E;
  readonly code: number;
  readonly details?: unknown;
}

export type Result<T, E = string> = SuccessResult<T> | ErrorResult<E>;

export function Ok<T>(data: T, meta?: Record<string, unknown>): SuccessResult<T> {
  return {
    success: true,
    data,
    meta,
  };
}

export function Err<E = string>(
  error: E,
  code: number = 500,
  details?: unknown
): ErrorResult<E> {
  return {
    success: false,
    error,
    code,
    details,
  };
}
