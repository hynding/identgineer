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

// What opens a page: a context's or a browser's `newPage`, and a context's or a page's `page` or
// `popup` event. A download or a file chooser is no page.
const OPENED = /\.newPage\s*\(|\.waitForEvent\(\s*["'](?:page|popup)["']/g;
const NAMED = /^\s*(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*await\b/;
const PROBLEMS = /(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*await\s+watchPage\(\s*$/;

/** A pattern of `name` used as a name, not as a part of another or a property. */
function asName(name: string): RegExp {
  return new RegExp(`(?<![\\w$.])${name.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}(?![\\w$])`);
}

/**
 * The pages a browser test's source opens (`OPENED`) and does not hand to `watchPage` before
 * anything else is done with them, by name (a page with no name, or one opened without `await`,
 * cannot be watched), and those whose problems `watchPage` lists are never read again. It reads the
 * source as text, statement by statement (from the `;`, `{` or `}` before each opening to the `;`
 * after it), as the suite writes them.
 */
export function unwatchedPages(source: string): string[] {
  const unwatched: string[] = [];
  for (const match of source.matchAll(OPENED)) {
    const statementStart =
      Math.max(
        source.lastIndexOf(";", match.index),
        source.lastIndexOf("{", match.index),
        source.lastIndexOf("}", match.index),
      ) + 1;
    const name = NAMED.exec(source.slice(statementStart, match.index))?.[1];
    if (name === undefined) {
      unwatched.push("a page with no name");
      continue;
    }
    const rest = source.slice(match.index + match[0].length);
    const after = rest.slice(rest.indexOf(";") + 1);
    const nextUse = asName(name).exec(after);
    const before = after.slice(0, nextUse?.index ?? 0);
    if (nextUse === null || !/watchPage\(\s*$/.test(before)) {
      unwatched.push(name);
      continue;
    }
    const problems = PROBLEMS.exec(before.slice(before.lastIndexOf(";") + 1))?.[1];
    const read =
      problems !== undefined &&
      asName(problems).test(after.slice(after.indexOf(";", nextUse.index) + 1));
    if (!read) unwatched.push(`${name} (its problems are never read)`);
  }
  return unwatched;
}
