import { existsSync } from "node:fs";
import { chromium } from "@playwright/test";

/** Where a Chromium may be preinstalled, as the browser suite looks for it too. */
const PREINSTALLED = "/opt/pw-browsers/chromium";

interface Sources {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly exists: (path: string) => boolean;
  readonly playwrightPath: () => string;
}

const PROCESS_SOURCES: Sources = {
  env: process.env,
  exists: existsSync,
  playwrightPath: () => chromium.executablePath(),
};

/**
 * The Chromium to measure with: the one `IDG_CHROMIUM_PATH` names, a preinstalled one, or the one
 * Playwright installed for the browser suite, which is the only one CI has, so nothing else is
 * downloaded.
 */
export function chromiumPath(sources: Sources = PROCESS_SOURCES): string {
  const named = sources.env.IDG_CHROMIUM_PATH;
  if (named !== undefined && named !== "") return named;
  if (sources.exists(PREINSTALLED)) return PREINSTALLED;
  const none = new Error(
    "No Chromium: set IDG_CHROMIUM_PATH, or install Playwright's with `playwright install chromium`",
  );
  let installed: string;
  try {
    installed = sources.playwrightPath();
  } catch {
    throw none;
  }
  if (!sources.exists(installed)) throw none;
  return installed;
}
