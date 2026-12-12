import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";
import { DENSE_SCREEN } from "./browser/parts";
import { SITE_PORT } from "./browser/port";

// CI installs the browser Playwright pins. Locally a matching download may be absent, so a
// preinstalled Chromium is used when its path is given or found at the usual location.
const LOCAL_CHROMIUM = "/opt/pw-browsers/chromium";
const executablePath =
  process.env.IDG_CHROMIUM_PATH ?? (existsSync(LOCAL_CHROMIUM) ? LOCAL_CHROMIUM : undefined);

const launchOptions = executablePath === undefined ? {} : { executablePath };
/** The frame's heights, which a scrollbar changes: run with scrollbars hidden and shown. */
const HEIGHT_FILE = "**/sandbox-height.browser.ts";
/** Where the stage of a wide preview puts its own scrollbar, which hidden scrollbars do not show. */
const STAGE_FILE = "**/sandbox-stage.browser.ts";
/** The test of the frame's heights that a dense screen's rounding changes, run on one alone. */
const DENSE = new RegExp(DENSE_SCREEN.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));

export default defineConfig({
  testDir: "browser",
  testMatch: "**/*.browser.ts",
  globalSetup: "./browser/global-setup.ts",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: `http://127.0.0.1:${String(SITE_PORT)}`,
    trace: "off",
    launchOptions,
  },
  projects: [
    { name: "chromium", grepInvert: DENSE, use: { ...devices["Desktop Chrome"] } },
    // Playwright hides scrollbars, which most desktops show and which narrow what they scroll.
    {
      name: "scrollbars",
      testMatch: [HEIGHT_FILE, STAGE_FILE],
      grepInvert: DENSE,
      use: {
        ...devices["Desktop Chrome"],
        launchOptions: { ...launchOptions, ignoreDefaultArgs: ["--hide-scrollbars"] },
      },
    },
    // A screen of two device pixels to a CSS pixel, for the page and its frame alike. Each way of
    // setting it reaches only one of them in one browser: Playwright's emulation reaches the frame,
    // which runs in a process of its own, in Chromium's headless shell (as CI runs it) but not in
    // the whole browser, and the forced scale of the screen reaches it in the whole browser but is
    // ignored by the headless shell. Both together hold in either, as the test checks.
    {
      name: "dense-screen",
      testMatch: HEIGHT_FILE,
      grep: DENSE,
      use: {
        ...devices["Desktop Chrome"],
        deviceScaleFactor: 2,
        launchOptions: { ...launchOptions, args: ["--force-device-scale-factor=2"] },
      },
    },
  ],
});
