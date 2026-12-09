import { isFramework, type Framework } from "./frameworks.ts";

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

export function readFrameworkPreference(storage: () => StorageLike | null): Framework {
  try {
    const stored = storage()?.getItem(PREFERENCE_KEY);
    return isFramework(stored) ? stored : "html";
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
