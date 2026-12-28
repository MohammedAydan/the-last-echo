/**
 * Explicit success/failure values. Contracts parse untrusted data, so they
 * return a Result instead of throwing; callers decide how a failure surfaces.
 */
export type Result<T, E> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });

export const err = <E>(error: E): Result<never, E> => ({ ok: false, error });

/** A machine-readable validation problem, always carrying the data path it came from. */
export interface ContractIssue {
  /** JSON Pointer-ish path, e.g. "entities[2].asset". Empty string means the document root. */
  readonly path: string;
  readonly code: string;
  readonly message: string;
}

export const issue = (path: string, code: string, message: string): ContractIssue => ({ path, code, message });

export const joinPath = (base: string, segment: string | number): string => {
  if (typeof segment === "number") return `${base}[${segment}]`;
  return base.length === 0 ? segment : `${base}.${segment}`;
};
