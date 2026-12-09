import type { Framework } from "./frameworks.ts";

/**
 * The framework tab a visitor last chose is a preference of theirs, kept in their browser and not
 * in the address, which shares what is set on a component and not how one reads it. Storage is
 * reached through a function, since merely asking for it throws in a private window or with site
 * data blocked, and a page without it works the same, with the first tab.
 */
export const PREFERENCE_KEY = "idg-sandbox-snippet-framework";

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** `frameworks` are the tabs the panel was given: a panel is not to know them from a module of its own. */
export function readFrameworkPreference(
  storage: () => StorageLike | null,
  frameworks: readonly Framework[],
): Framework {
  try {
    const stored = storage()?.getItem(PREFERENCE_KEY);
    return frameworks.find((framework) => framework === stored) ?? "html";
  } catch {
    return "html";
  }
}

export function saveFrameworkPreference(
  storage: () => StorageLike | null,
  framework: Framework,
): void {
  try {
    storage()?.setItem(PREFERENCE_KEY, framework);
  } catch {
    // Not kept: the visitor meets the first tab again.
  }
}
