import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseHtmlToDocument } from "@stencil/core/mock-doc";
import { beforeAll, describe, expect, it } from "vitest";
import { HEADERS_FILE, type HeadersFile } from "../scripts/security-headers";
import { DEMO_ACCOUNT } from "../src/sandbox/mock-backend";
import { ACCOUNTS_PER_PAGE, SESSIONS_PER_ACCOUNT } from "../src/sandbox/mock-backend/limits";
import { pageFile } from "../src/routes";

const WWW = fileURLToPath(new URL("../www", import.meta.url));
const built = existsSync(join(WWW, HEADERS_FILE));
const DEMO_FILE = pageFile("/sandbox/identity/");
const TRACKING_FILE = pageFile("/sandbox/tracking/");
const DEMO_STYLESHEET = "/assets/demo.css";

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

// The demo works under the site's usual policy, so the build must give it nothing of its own: no
// header of its own, no permission to connect, and a stylesheet that only its page loads.
describe.skipIf(!built)("the identity demo in the built site", () => {
  let headers: HeadersFile;
  beforeAll(() => {
    headers = JSON.parse(readFileSync(join(WWW, HEADERS_FILE), "utf8")) as HeadersFile;
  });

  it("is a page of its own with the stylesheet that only the demo pages load, and no other of its own", () => {
    const withIt = htmlFilesIn(WWW).filter((file) =>
      stylesheetsOf(documentOf(file)).includes(DEMO_STYLESHEET),
    );
    expect(withIt).toEqual([DEMO_FILE, TRACKING_FILE]);
    expect(existsSync(join(WWW, "assets/demo.css"))).toBe(true);
    expect(stylesheetsOf(documentOf(DEMO_FILE))).toEqual([
      "/assets/tokens.css",
      "/assets/site.css",
      "/assets/table-cards.css",
      DEMO_STYLESHEET,
    ]);
  });

  it("serves its stylesheet without the comments of its source, which are bytes every visit would pay for", () => {
    const served = readFileSync(join(WWW, "assets/demo.css"), "utf8");
    expect(served).not.toContain("/*");
    expect(served).toContain(".demo-form");
  });

  // An independent check of the stripper on the shipped file: with CSS whitespace folded, the served
  // text is the source with its comments cut out by a plain pattern, which is exact because the
  // stripper refuses a comment opener in a string or url(). It proves that the stripper took
  // nothing but comments and blank space, not that the rules are valid.
  it("serves the rules of its source: the same tokens, only the comments and the blank lines gone", () => {
    const served = readFileSync(join(WWW, "assets/demo.css"), "utf8");
    const source = readFileSync(
      fileURLToPath(new URL("../src/styles/demo.css", import.meta.url)),
      "utf8",
    );
    const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, "");
    const tokens = (css: string) => css.replace(/[ \t\n\r\f]+/g, " ").trim();
    expect(tokens(served)).toBe(tokens(withoutComments));
    for (const mark of ["{", "}", ";"]) {
      expect(served.split(mark).length).toBe(withoutComments.split(mark).length);
    }
  });

  it("is linked from the sandbox page", () => {
    const links = [...documentOf(pageFile("/sandbox/")).querySelectorAll("a")].map((link) =>
      link.getAttribute("href"),
    );
    expect(links).toContain("/sandbox/identity/");
  });

  it("has no header of its own, and the policy it is served under connects to nothing", () => {
    expect(headers.files[DEMO_FILE]).toBeUndefined();
    const policy = headers.headers["Content-Security-Policy"] ?? "";
    expect(policy).toContain("default-src 'none'");
    expect(policy).not.toContain("connect-src");
  });

  it("says it is a demonstration and shows the credentials of the demo account", () => {
    const text = documentOf(DEMO_FILE).body.textContent;
    expect(text).toContain("Nothing you do here is sent to any server");
    for (const value of [DEMO_ACCOUNT.username, DEMO_ACCOUNT.email, DEMO_ACCOUNT.password]) {
      expect(text).toContain(value);
    }
  });

  it("says what it leaves out", () => {
    const text = documentOf(DEMO_FILE).body.textContent;
    for (const topic of [
      "Third-party sign-in",
      "Passkeys",
      "Real password storage",
      "Confirming an email",
      "Many accounts",
    ]) {
      expect(text).toContain(topic);
    }
  });

  it("keeps the spaces between its words where a line breaks around an expression", () => {
    const text = documentOf(DEMO_FILE).body.textContent.replace(/\s+/g, " ");
    expect(text).toContain(
      `holds at most ${String(ACCOUNTS_PER_PAGE)} accounts, and ${String(SESSIONS_PER_ACCOUNT)} sessions for each.`,
    );
  });
});
