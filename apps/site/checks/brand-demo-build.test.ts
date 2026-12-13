import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseHtmlToDocument } from "@stencil/core/mock-doc";
import { beforeAll, describe, expect, it } from "vitest";
import { HEADERS_FILE, type HeadersFile } from "../scripts/security-headers";
import { MAX_KITS } from "../src/sandbox/brand-demo/demo-kit-store";
import { EXAMPLE_KIT, EXAMPLE_THEME } from "../src/sandbox/brand-demo/example-kit";
import { pageFile } from "../src/routes";
import { SVG_LOGO_LIMITS } from "@identgineer/brand/edit";
import { emitBrandThemeCss } from "@identgineer/brand/emit";

const WWW = fileURLToPath(new URL("../www", import.meta.url));
const built = existsSync(join(WWW, HEADERS_FILE));
const DEMO_FILE = pageFile("/sandbox/brand/");
const OWN_STYLESHEET = "/assets/brand-demo.css";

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

const tokens = (css: string) => css.replace(/[ \t\n\r\f]+/g, " ").trim();
const withoutComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const source = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../src/styles/${name}`, import.meta.url)), "utf8");

// The demo works under the site's usual policy, but for the one source it adds to draw a kit's logo
// (`data:` images), so the build gives it nothing else of its own: no permission to connect, and a
// stylesheet that only its page loads.
describe.skipIf(!built)("the brand demo in the built site", () => {
  let headers: HeadersFile;
  beforeAll(() => {
    headers = JSON.parse(readFileSync(join(WWW, HEADERS_FILE), "utf8")) as HeadersFile;
  });

  it("is a page of its own, with one stylesheet of its own besides the site's three", () => {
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

  it("serves that stylesheet as the shared rules, its own and the example kit's theme as the package emits it, without comments", () => {
    const served = readFileSync(join(WWW, "assets/brand-demo.css"), "utf8");
    const shared = readFileSync(join(WWW, "assets/demo.css"), "utf8");
    const both =
      withoutComments(source("demo.css")) +
      withoutComments(source("brand-demo.css")) +
      withoutComments(emitBrandThemeCss(EXAMPLE_THEME));
    expect(served).not.toContain("/*");
    expect(tokens(served)).toBe(tokens(both));
    expect(tokens(served).startsWith(tokens(shared))).toBe(true);
    for (const mark of ["{", "}", ";"]) {
      expect(served.split(mark).length).toBe(both.split(mark).length);
    }
    expect(served).toContain(`[data-theme="${EXAMPLE_THEME.id}"]`);
  });

  it("is linked from the sandbox page, the identity demo and the tracking demo", () => {
    for (const from of ["/sandbox/", "/sandbox/identity/", "/sandbox/tracking/"] as const) {
      expect(linksOf(pageFile(from))).toContain("/sandbox/brand/");
    }
  });

  it("is served with the site's policy and that alone widened, to show the kit's logo, an image drawn from data", () => {
    const site = headers.headers["Content-Security-Policy"] ?? "";
    expect(site).toContain("; img-src 'self';");
    expect(headers.files[DEMO_FILE]).toEqual({
      "Content-Security-Policy": site.replace("; img-src 'self';", "; img-src 'self' data:;"),
    });
    const policy = headers.files[DEMO_FILE]?.["Content-Security-Policy"] ?? "";
    expect(policy).toContain("default-src 'none'");
    expect(policy).not.toContain("connect-src");
    expect(policy).not.toMatch(/unsafe-|blob:|https?:|\*/);
  });

  it("says it is a demonstration, and that this site's own appearance choice is left alone", () => {
    const text = documentOf(DEMO_FILE).body.textContent.replace(/\s+/g, " ");
    expect(text).toContain("Nothing you do here is sent to any server, and nothing is stored.");
    expect(text).toContain("this site's own appearance choice is neither read nor changed");
  });

  it("says what it leaves out, and no longer that it cannot draw a logo, which it draws", () => {
    const text = documentOf(DEMO_FILE).body.textContent;
    for (const topic of [
      "A real CMS.",
      "Keeping a kit.",
      "Unlimited memory.",
      "This site's own look.",
    ]) {
      expect(text).toContain(topic);
    }
    expect(text).not.toContain("A drawn logo.");
    expect(text.replace(/\s+/g, " ")).toContain(
      "the cleaned logo is drawn as an image, which runs nothing and loads nothing.",
    );
  });

  it("states the caps on what it holds", () => {
    const text = documentOf(DEMO_FILE).body.textContent.replace(/\s+/g, " ");
    expect(text).toContain(`The store holds at most ${String(MAX_KITS)} kits`);
    expect(text).toContain(
      `a logo or mark is at most ${String(SVG_LOGO_LIMITS.inputBytes / 1024)} KB`,
    );
  });

  it("draws the page as a new session shows it: no editor but the place of one with the button that asks for it, the region in its theme, no style attribute", () => {
    const document = documentOf(DEMO_FILE);
    const html = readFileSync(join(WWW, DEMO_FILE), "utf8");
    expect(html).not.toMatch(/\sstyle\s*=/i);
    expect(document.querySelectorAll("idg-brand-editor")).toHaveLength(0);
    expect(document.querySelector("h3#brand-editor-title")?.textContent.trim()).toBe(
      "Brand kit editor",
    );
    const asking = [...document.querySelectorAll("idg-button")].filter(
      (button) => button.textContent.trim() === "Edit this brand",
    );
    expect(asking).toHaveLength(1);
    expect(asking[0]?.getAttribute("variant")).toBe("primary");
    // No editor is open, so no kit is the one being edited: its button is the quiet one and says nothing of editing.
    const kitButton = document.querySelector(".brand-kits idg-button");
    expect(kitButton?.getAttribute("variant")).toBe("ghost");
    expect(kitButton?.textContent).not.toContain("(editing)");
    const region = document.querySelector(".brand-region");
    expect(region?.getAttribute("data-theme")).toBe(EXAMPLE_THEME.id);
    expect(document.querySelectorAll(".brand-kits > li")).toHaveLength(1);
    expect(document.querySelector(".brand-kits")?.textContent).toContain(EXAMPLE_KIT.name);
  });

  it("draws the saved kit's colours and export on request only: closed disclosures, with neither component drawn", () => {
    const document = documentOf(DEMO_FILE);
    for (const [disclosure, component] of [
      ["details.brand-colours", "idg-brand-swatches"],
      ["details.brand-export", "idg-brand-export"],
    ] as const) {
      const found = document.querySelectorAll(disclosure);
      expect(found, disclosure).toHaveLength(1);
      expect(found[0]?.hasAttribute("open"), disclosure).toBe(false);
      expect(document.querySelectorAll(component), component).toHaveLength(0);
    }
  });

  it("holds the page's sections in the order a visitor does things, the limits last", () => {
    const headings = [...documentOf(DEMO_FILE).querySelectorAll("section.demo-section > h2")].map(
      (heading) => heading.textContent.trim(),
    );
    expect(headings).toEqual([
      "What to try",
      "Brand kits",
      "Preview",
      "The saved kit",
      "Not in this demo",
    ]);
  });
});
