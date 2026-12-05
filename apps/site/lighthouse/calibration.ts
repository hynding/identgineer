import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startStaticServer } from "../scripts/static-server.ts";
import type { RunReport } from "./measure.ts";

/** How many scripts the calibration page runs, each one task of the same work. */
const SCRIPTS = 20;

/**
 * One script of the calibration page: a fixed computation, then sixty elements with a shadow root
 * and a style of their own each, laid out at the end, which is the kind of work the site's pages
 * do as they hydrate. It is the same on every run, so its main-thread work is the machine's.
 */
const SCRIPT = [
  "(function () {",
  "  var x = 0;",
  "  for (var i = 0; i < 600000; i += 1) x = (x * 31 + i) % 1000003;",
  '  var out = document.getElementById("out");',
  "  for (var j = 0; j < 60; j += 1) {",
  '    var host = document.createElement("div");',
  '    var root = host.attachShadow({ mode: "open" });',
  '    var style = document.createElement("style");',
  '    style.textContent = ":host{display:block;padding:" + (j % 7) + "px} p{margin:0;color:#" + ((j * 37) % 900 + 100) + "}";',
  "    root.appendChild(style);",
  '    var line = document.createElement("p");',
  '    line.textContent = "item " + j + " " + x;',
  "    root.appendChild(line);",
  "    out.appendChild(host);",
  "  }",
  "  out.getBoundingClientRect();",
  "})();",
  "",
].join("\n");

/** The calibration page's files, by their path in the folder it is served from. */
export function calibrationFiles(): Readonly<Record<string, string>> {
  const scripts = Array.from(
    { length: SCRIPTS },
    (_, index) => `<script src="/work-${String(index)}.js" defer></script>`,
  ).join("");
  return {
    "_headers.json": JSON.stringify({ headers: {}, files: {} }),
    "404.html": "<!doctype html><title>Not found</title>",
    "robots.txt": "User-agent: *\nAllow: /\n",
    "index.html": `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="description" content="A fixed amount of work, to measure the machine by."><title>Calibration</title>${scripts}</head><body><main><h1>Calibration</h1><p>A fixed amount of work.</p><div id="out"></div></main></body></html>`,
    ...Object.fromEntries(
      Array.from({ length: SCRIPTS }, (_, index) => [`work-${String(index)}.js`, SCRIPT]),
    ),
  };
}

/**
 * The calibration page's main-thread work, in milliseconds of Lighthouse's slowed-down CPU, as it
 * was observed: 440 to 858 ms on GitHub's runners and 571 to 826 ms on the four-core machine the
 * budgets were set on, and, with the measurement held to one core (`taskset -c 0`), 1183 to 1881
 * ms on one machine and 1294 to 2060 ms on another, where the pages block several times as long.
 * Over the limit, about one and a half times the usual median and well over the top of the usual
 * range, the machine counts as too slow or too busy to measure by.
 *
 * This is best effort: a one-core or busy machine may still calibrate under the limit on some
 * passes and be taken as a usual one. Being taken as too slow never passes a page; it only buys a
 * slow page its third measurement, and the failure of a page that is still slow says so.
 */
export const USUAL_CALIBRATION_RANGE_MS = [440, 860] as const;
export const CALIBRATION_LIMIT_MS = 1_100;

/** Whether any calibration of a measurement says the machine was too slow or busy to measure by. */
export function disturbed(calibrations: readonly number[]): boolean {
  return calibrations.some((work) => !(work <= CALIBRATION_LIMIT_MS));
}

/** What the log and a failure say of the calibrations of a measurement. */
export function describeCalibrations(calibrations: readonly number[]): string {
  const values = calibrations.map((work) => work.toFixed(0)).join(" ");
  return `the calibration page's main-thread work was ${values} ms (usually ${String(USUAL_CALIBRATION_RANGE_MS[0])} to ${String(USUAL_CALIBRATION_RANGE_MS[1])}, at most ${String(CALIBRATION_LIMIT_MS)})`;
}

export interface Calibration {
  /** Measures the calibration page once and gives its main-thread work in milliseconds. */
  readonly calibrate: () => Promise<number>;
  readonly close: () => Promise<void>;
}

/** Serves the calibration page on the machine, to be measured as the pages are. */
export async function startCalibration(
  measureOnce: (url: string) => Promise<RunReport>,
): Promise<Calibration> {
  const folder = mkdtempSync(join(tmpdir(), "idg-calibration-"));
  for (const [path, text] of Object.entries(calibrationFiles())) {
    writeFileSync(join(folder, path), text);
  }
  const server = await startStaticServer(folder, 0);
  const url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/`;
  return {
    calibrate: async () => (await measureOnce(url)).summary.mainThreadMs,
    close: () =>
      new Promise((resolve) => {
        server.close(() => {
          rmSync(folder, { recursive: true, force: true });
          resolve();
        });
      }),
  };
}
