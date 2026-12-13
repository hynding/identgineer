import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseHtmlToDocument } from "@stencil/core/mock-doc";
import { beforeAll, describe, expect, it } from "vitest";
import { HEADERS_FILE, type HeadersFile } from "../scripts/security-headers";
import {
  MAX_HELD_EVENTS,
  MAX_LOGGED_REQUESTS,
  MAX_SEEN_EVENT_IDS,
} from "../src/sandbox/mock-collector/limits";
import { DEMO_SETTINGS, DROPS_SHOWN } from "../src/sandbox/tracking-demo/demo-session";
import { STORAGE_QUOTA_CHARACTERS } from "../src/sandbox/tracking-demo/demo-storage";
import { pageFile } from "../src/routes";

const WWW = fileURLToPath(new URL("../www", import.meta.url));
const built = existsSync(join(WWW, HEADERS_FILE));
const DEMO_FILE = pageFile("/sandbox/tracking/");
const OWN_STYLESHEET = "/assets/tracking-demo.css";

function htmlFilesIn(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return htmlFilesIn(path);
    return entry.name.endsWith(".html") ? [relative(WWW, path)] : [];
  });
}

function documentOf(file: string): Document {
  return parseHtmlToDocument(readFileSync(join(WWW, file), "utf8")) as Document;
}

function stylesheetsOf(document: Document): string[] {
  return [...document.querySelectorAll('link[rel="stylesheet"]')].map(
    (link) => link.getAttribute("href") ?? "",
  );
}

function linksOf(file: string): (string | null)[] {
  return [...documentOf(file).querySelectorAll("a")].map((link) => link.getAttribute("href"));
}

// The demo works under the site's usual policy, so the build must give it nothing of its own: no
// header of its own, no permission to connect, and a stylesheet that only its page loads.
describe.skipIf(!built)("the tracking demo in the built site", () => {
  let headers: HeadersFile;
  beforeAll(() => {
    headers = JSON.parse(readFileSync(join(WWW, HEADERS_FILE), "utf8")) as HeadersFile;
  });

  it("is a page of its own, with one stylesheet of its own besides the site's three, as the identity demo has", () => {
    const withIt = htmlFilesIn(WWW).filter((file) =>
      stylesheetsOf(documentOf(file)).includes(OWN_STYLESHEET),
    );
    expect(withIt).toEqual([DEMO_FILE]);
    expect(stylesheetsOf(documentOf(DEMO_FILE))).toEqual([
      "/assets/tokens.css",
      "/assets/site.css",
      "/assets/table-cards.css",
      OWN_STYLESHEET,
    ]);
  });

  it("serves that stylesheet as the rules the demo pages share followed by its own, without the comments of their sources", () => {
    const served = readFileSync(join(WWW, "assets/tracking-demo.css"), "utf8");
    const shared = readFileSync(join(WWW, "assets/demo.css"), "utf8");
    const source = (name: string) =>
      readFileSync(fileURLToPath(new URL(`../src/styles/${name}`, import.meta.url)), "utf8");
    const withoutComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
    const both = withoutComments(source("demo.css")) + withoutComments(source("tracking-demo.css"));
    const tokens = (css: string) => css.replace(/[ \t\n\r\f]+/g, " ").trim();
    expect(served).not.toContain("/*");
    expect(tokens(served)).toBe(tokens(both));
    // The shared rules come first and are the file the identity demo loads, so the cascade is the
    // one two files in this order would give.
    expect(tokens(served).startsWith(tokens(shared))).toBe(true);
    for (const mark of ["{", "}", ";"]) {
      expect(served.split(mark).length).toBe(both.split(mark).length);
    }
  });

  it("is linked from the sandbox page and from the identity demo", () => {
    expect(linksOf(pageFile("/sandbox/"))).toContain("/sandbox/tracking/");
    expect(linksOf(pageFile("/sandbox/identity/"))).toContain("/sandbox/tracking/");
  });

  it("has no header of its own, and the policy it is served under connects to nothing", () => {
    expect(headers.files[DEMO_FILE]).toBeUndefined();
    const policy = headers.headers["Content-Security-Policy"] ?? "";
    expect(policy).toContain("default-src 'none'");
    expect(policy).not.toContain("connect-src");
  });

  it("says it is a demonstration, and that this site's own consent is left alone", () => {
    const text = documentOf(DEMO_FILE).body.textContent.replace(/\s+/g, " ");
    expect(text).toContain("Nothing you do here is sent to any server");
    expect(text).toContain("this site's own consent choice is neither read nor changed");
  });

  it("says what it leaves out", () => {
    const text = documentOf(DEMO_FILE).body.textContent;
    for (const topic of [
      "A real network.",
      "Your own consent.",
      "Unlimited memory.",
      "Several tabs.",
      "Many properties and ranges.",
      "Time passing.",
    ]) {
      expect(text).toContain(topic);
    }
  });

  it("states the caps on what it holds, with the spaces between its words where a line breaks around an expression", () => {
    const text = documentOf(DEMO_FILE).body.textContent.replace(/\s+/g, " ");
    expect(text).toContain(
      `The endpoint holds at most ${String(MAX_HELD_EVENTS)} events and lists its newest ${String(MAX_LOGGED_REQUESTS)} requests. The tracker queues at most ${String(DEMO_SETTINGS.maxQueueEvents)} events or ${String(DEMO_SETTINGS.maxQueueBytes)} bytes, in a storage that takes at most ${String(STORAGE_QUOTA_CHARACTERS)} characters, and this page lists the newest ${String(DROPS_SHOWN)} drops. The endpoint also remembers the ids of the newest ${String(MAX_SEEN_EVENT_IDS)} events it has seen, so that an event sent again is held once; the real endpoint refuses every id it ever stored.`,
    );
  });

  // The page is drawn as a new session shows it, so that its first paint is what the script finds
  // and nothing moves when it runs. Only the preferences, a dialog, are drawn by the script alone.
  it("draws every block as a new session shows it, the consent question, the three figures and the table included, and the preferences not at all", () => {
    const document = documentOf(DEMO_FILE);
    const html = readFileSync(join(WWW, DEMO_FILE), "utf8");
    expect(document.querySelectorAll("idg-consent-banner[asking]")).toHaveLength(1);
    expect(document.querySelectorAll(".dashboard-figures > li")).toHaveLength(3);
    expect(document.querySelectorAll("idg-event-table")).toHaveLength(1);
    expect(html).not.toContain("<idg-consent-preferences");
    const text = document.body.textContent.replace(/\s+/g, " ");
    for (const empty of [
      "Nothing is stored.",
      "No event is waiting.",
      "No request yet.",
      "The tracker has dropped nothing.",
    ]) {
      expect(text).toContain(empty);
    }
  });

  it("holds the page's sections in the order a visitor does things, and the limits last, so that only the footer follows what the script draws", () => {
    const headings = [...documentOf(DEMO_FILE).querySelectorAll("section.demo-section > h2")].map(
      (heading) => heading.textContent.trim(),
    );
    expect(headings).toEqual([
      "What to try",
      "Consent",
      "Network",
      "Events",
      "Where the events are",
      "Requests",
      "Dashboard",
      "Not in this demo",
    ]);
  });
});
