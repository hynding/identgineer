/** What a link's address holds: no code, a code, or something that is not one. */
export type LinkCode =
  | { readonly kind: "none" }
  | { readonly kind: "code"; readonly code: string }
  | { readonly kind: "invalid" };

/** What a reset link's address holds. */
export type ResetCode = LinkCode;

/** The identity client sends a reset code of up to 512 visible characters; camis issues 128. */
export const CODE = /^[A-Za-z0-9_-]{1,512}$/;

export interface Address {
  readonly pathname: string;
  readonly search: string;
}

export interface History {
  replaceState(state: unknown, unused: string, url: string): void;
}

/**
 * Takes the code from the address an email linked to, and takes it out of the address at once, so
 * it is not in the history, a bookmark, a shared link or the address a later request is sent from.
 * The code then lives only in the page's memory until it is sent to the backend. Only one code that
 * `pattern` matches is a code.
 */
export function takeLinkCode(location: Address, history: History, pattern: RegExp): LinkCode {
  const codes = new URLSearchParams(location.search).getAll("code");
  if (codes.length === 0) return { kind: "none" };
  history.replaceState(null, "", location.pathname);
  const [code] = codes;
  return codes.length === 1 && code !== undefined && pattern.test(code)
    ? { kind: "code", code }
    : { kind: "invalid" };
}

/** Takes the code of a reset link: see `takeLinkCode`. */
export function takeResetCode(location: Address, history: History): ResetCode {
  return takeLinkCode(location, history, CODE);
}
