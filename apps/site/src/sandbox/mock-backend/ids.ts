export type IdKind = "access-token" | "session" | "refresh-secret" | "salt" | "reset-code";

/** Where the mock gets every identifier, secret and code, so a test can make them predictable. */
export interface IdSource {
  readonly next: (kind: IdKind) => string;
}

/** Characters a person reads out without mistaking one for another: no 0, O, 1, I or L. */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 8;

const hex = (bytes: number): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

/** Draws each character from the whole alphabet without bias: a byte past the last multiple is thrown away. */
const code = (): string => {
  const limit = 256 - (256 % CODE_ALPHABET.length);
  let result = "";
  while (result.length < CODE_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(CODE_LENGTH))) {
      if (byte < limit && result.length < CODE_LENGTH) {
        result += CODE_ALPHABET.charAt(byte % CODE_ALPHABET.length);
      }
    }
  }
  return result;
};

/** The page's identifiers: from the browser's own random source. */
export const randomIds = (): IdSource => ({
  next: (kind) => {
    if (kind === "reset-code") return code();
    return hex(kind === "salt" ? 8 : 16);
  },
});

/** Identifiers that count up, for tests: `access-token-1`, `session-1`, `CODE0001`. */
export const sequentialIds = (): IdSource => {
  const counts = new Map<IdKind, number>();
  return {
    next: (kind) => {
      const count = (counts.get(kind) ?? 0) + 1;
      counts.set(kind, count);
      return kind === "reset-code"
        ? `CODE${String(count).padStart(4, "0")}`
        : `${kind}-${String(count)}`;
    },
  };
};
