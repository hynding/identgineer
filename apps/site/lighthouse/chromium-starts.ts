import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromiumPath } from "./chromium-path.ts";

/**
 * Whether a browser starts at all: it cannot when a library it links to is missing, which the
 * loader says before the browser runs. The CI runner's image has them (it ships Chrome), so the
 * system packages Playwright would add, from a mirror that took up to eight minutes, are installed
 * only when this says the browser does not start:
 *
 *   node lighthouse/chromium-starts.ts   exits 1, with what the browser said, when it cannot start
 */
export function browserStarts(path: string): { readonly starts: boolean; readonly said: string } {
  const run = spawnSync(path, ["--headless=new", "--version"], { encoding: "utf8" });
  const said = `${run.stdout}${run.stderr}${run.error?.message ?? ""}`.trim();
  return { starts: run.status === 0, said };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const path = chromiumPath();
  const { starts, said } = browserStarts(path);
  console.log(`${path}: ${said}`);
  process.exitCode = starts ? 0 : 1;
}
