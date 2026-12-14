import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";
import type { FrameworkName } from "./frameworks.ts";
import { examplePort } from "./paths.ts";

// CI installs the browser Playwright pins. Locally a matching download may be absent, so a
// preinstalled Chromium is used when its path is given or found at the usual location.
const LOCAL_CHROMIUM = "/opt/pw-browsers/chromium";
const executablePath =
  process.env.IDG_CHROMIUM_PATH ?? (existsSync(LOCAL_CHROMIUM) ? LOCAL_CHROMIUM : undefined);

/** The smoke test of one example: its own spec, its own server, on its own port. */
export function exampleConfig(name: FrameworkName) {
  return defineConfig({
    testDir: ".",
    testMatch: `smoke.${name}.browser.ts`,
    globalSetup: `./global-setup.${name}.ts`,
    workers: 2,
    forbidOnly: Boolean(process.env.CI),
    reporter: process.env.CI ? "github" : "list",
    use: {
      baseURL: `http://127.0.0.1:${String(examplePort(name, process.env))}`,
      trace: "off",
      launchOptions: executablePath === undefined ? {} : { executablePath },
    },
    projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  });
}
