import { createHash } from "node:crypto";

/** The integrity a browser checks a file's bytes against: their SHA-384 digest, in base64. */
export function integrityOfBytes(bytes: Buffer): string {
  return `sha384-${createHash("sha384").update(bytes).digest("base64")}`;
}

const SITE_PATH = /^\/(?!\/)/;
const SHA384 = /^sha384-[A-Za-z0-9+/]+={0,2}$/;

/**
 * The text of the pages' import map, which maps nothing and only gives the integrity of each file
 * a page may load with no element of its own to carry it: the chunks the client build imports as
 * it runs, and the stylesheet the token inspector adds (`src/sandbox/inspector/load-stylesheet.ts`).
 * A browser checks a module it imports against this integrity, and refuses it on a mismatch.
 * Addresses are the site's own paths, in their order, so the text, and its hash in the policy, is
 * the same for the same files.
 */
export function importMapText(integrity: ReadonlyMap<string, string>): string {
  const entries = [...integrity].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  for (const [address, value] of entries) {
    if (!SITE_PATH.test(address)) {
      throw new Error(`The import map names ${address}, which is not a path of the site's own`);
    }
    if (!SHA384.test(value)) {
      throw new Error(
        `The import map gives ${address} the integrity ${value}, which is not a SHA-384 digest`,
      );
    }
  }
  return JSON.stringify({ integrity: Object.fromEntries(entries) });
}
