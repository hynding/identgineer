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

  it("is a page of its own, with the demo pages' stylesheet and the one that only it loads", () => {
    const withIt = htmlFilesIn(WWW).filter((file) =>
      stylesheetsOf(documentOf(file)).includes(OWN_STYLESHEET),
    );
    expect(withIt).toEqual([DEMO_FILE]);
    expect(stylesheetsOf(documentOf(DEMO_FILE))).toEqual([
      "/assets/tokens.css",
      "/assets/site.css",
      "/assets/table-cards.css",
      "/assets/demo.css",
      OWN_STYLESHEET,
    ]);
  });

  it("serves its stylesheet without the comments of its source, as the same tokens", () => {
    const served = readFileSync(join(WWW, "assets/tracking-demo.css"), "utf8");
    const source = readFileSync(
      fileURLToPath(new URL("../src/styles/tracking-demo.css", import.meta.url)),
      "utf8",
    );
    const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, "");
    const tokens = (css: string) => css.replace(/[ \t\n\r\f]+/g, " ").trim();
    expect(served).not.toContain("/*");
    expect(tokens(served)).toBe(tokens(withoutComments));
    for (const mark of ["{", "}", ";"]) {
      expect(served.split(mark).length).toBe(withoutComments.split(mark).length);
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

  it("draws nothing of the tracker without a script: no consent, no figures, no table", () => {
    const html = readFileSync(join(WWW, DEMO_FILE), "utf8");
    for (const tag of [
      "idg-consent-banner",
      "idg-consent-preferences",
      "idg-stat",
      "idg-event-table",
    ]) {
      expect(html).not.toContain(`<${tag}`);
    }
  });
});
