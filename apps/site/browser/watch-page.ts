import type { Page } from "@playwright/test";
import { listPolicyViolations } from "./policy-violations";
import { BACKEND_ORIGIN } from "./port";

/**
 * Lists every problem of a page as it runs: each policy violation it reports
 * (`policy-violations.ts`), each console error or warning, uncaught exception and request to an
 * origin other than `origin` and the backend's. The suite's fixture watches its page so
 * (`fixtures.ts`), and a test that opens a page of its own watches that one too, so that no page
 * of the suite runs unchecked.
 *
 * The expected errors are the browser's note that the 404 page itself came with a 404 status, and
 * its note that a request to the backend of the build with one failed or was refused: the account's
 * suites answer those requests in the browser (`backend.ts`) and refuse some on purpose. That
 * backend is the one other origin a page may ask.
 */
export async function watchPage(page: Page, origin: string): Promise<string[]> {
  const own = new URL(origin).origin;
  const problems: string[] = [];
  await listPolicyViolations(page, problems);
  page.on("console", (message) => {
    if (message.type() !== "error" && message.type() !== "warning") return;
    const location = message.location().url;
    const ownStatus =
      message.text().includes("status of 404") && page.mainFrame().url().split("#")[0] === location;
    const backendAnswer =
      message.text().startsWith("Failed to load resource") &&
      location.startsWith(`${BACKEND_ORIGIN}/`);
    if (!ownStatus && !backendAnswer) problems.push(`console ${message.type()}: ${message.text()}`);
  });
  page.on("pageerror", (error) => {
    problems.push(`page error: ${error.message}`);
  });
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol !== "data:" && url.origin !== own && url.origin !== BACKEND_ORIGIN) {
      problems.push(`request to another origin: ${request.url()}`);
    }
  });
  return problems;
}

const OPENED = /(?:const\s+([A-Za-z_$][\w$]*)\s*=\s*)?await\s+[^;\n]*?\.newPage\(/g;

/**
 * The pages a browser test's source opens with `newPage` and does not hand to `watchPage` before
 * anything else is done with them, by name (a page with no name cannot be watched).
 */
export function unwatchedPages(source: string): string[] {
  const unwatched: string[] = [];
  for (const match of source.matchAll(OPENED)) {
    const name = match[1];
    if (name === undefined) {
      unwatched.push("a page with no name");
      continue;
    }
    const rest = source.slice(match.index + match[0].length);
    const statementEnd = rest.indexOf(";");
    const nextUse = new RegExp(
      `(?<![\\w$.])${name.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}(?![\\w$])`,
    ).exec(rest.slice(statementEnd + 1));
    const before = rest.slice(statementEnd + 1, statementEnd + 1 + (nextUse?.index ?? 0));
    if (nextUse === null || !/watchPage\(\s*$/.test(before)) unwatched.push(name);
  }
  return unwatched;
}
