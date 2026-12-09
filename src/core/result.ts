// Structured Result<T, AppError> separating expected domain errors from infrastructure failures
// (used to prevent silent main-thread fallbacks on deterministic validation errors).

export type AppErrorKind =
  | 'unsupported-format'
  | 'encrypted-rom'
  | 'already-patched'
  | 'unsupported-registers'
  | 'invalid-config'
  | 'worker-timeout'
  | 'worker-crash'
  | 'oom'
  | 'internal';

export interface AppError {
  readonly kind: AppErrorKind;
  readonly message: string;
  readonly hint?: string;
}

export type Result<T, E = AppError> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

export function ok<T>(value: T): Result<T, never> {
  return { ok: true, value };
}

export function err<E = AppError>(error: E): Result<never, E> {
  return { ok: false, error };
}

export function appError(kind: AppErrorKind, message: string, hint?: string): AppError {
  return hint ? { kind, message, hint } : { kind, message };
}

export function isInfraError(error: AppError): boolean {
  return error.kind === 'worker-timeout' || error.kind === 'worker-crash' || error.kind === 'oom';
}
