import { LogTag } from './logger';

export interface AppErrorOptions {
  code?: number;
  tag?: LogTag;
  details?: unknown;
  cause?: unknown;
}

export class AppError extends Error {
  readonly code: number;
  readonly tag: LogTag;
  readonly details?: unknown;

  constructor(message: string, options: AppErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'AppError';
    this.code = options.code ?? 500;
    this.tag = options.tag ?? 'SYS_ERROR';
    this.details = options.details;
  }
}

export function isAppError(value: unknown): value is AppError {
  return value instanceof AppError;
}

export function toAppError(
  error: unknown,
  fallbackMessage: string = 'Unexpected error',
  fallbackCode: number = 500
): AppError {
  if (isAppError(error)) {
    return error;
  }

  if (error instanceof Error) {
    return new AppError(error.message || fallbackMessage, {
      code: fallbackCode,
      details: error,
      cause: error,
    });
  }

  return new AppError(fallbackMessage, {
    code: fallbackCode,
    details: error,
    cause: error,
  });
}

export function statusFromError(error: unknown, fallbackCode: number = 500): number {
  return isAppError(error) ? error.code : fallbackCode;
}
