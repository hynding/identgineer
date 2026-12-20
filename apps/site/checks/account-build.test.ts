import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseHtmlToDocument } from "@stencil/core/mock-doc";
import { describe, expect, it } from "vitest";
import { HEADERS_FILE } from "../scripts/security-headers";
import { accountRoutes, pageFile } from "../src/routes";

const WWW = fileURLToPath(new URL("../www", import.meta.url));
const built = existsSync(join(WWW, HEADERS_FILE));
const ACCOUNT_STYLESHEET = "/assets/account.css";
const SHELL_STYLESHEETS = ["/assets/tokens.css", "/assets/site.css", "/assets/table-cards.css"];
const ACCOUNT_FILES = accountRoutes()
  .map((route) => pageFile(route.path))
  .sort();

/** Rules only the account's pages draw: no other page has an element they select. */
const ACCOUNT_SELECTORS = [
  ".account-resend",
  ".property-create",
  ".property-created",
  ".property-rename-form",
  ".property-key",
  ".property-remove",
  ".property-failure",
];

const source = (sheet: string): string =>
  readFileSync(fileURLToPath(new URL(`../src/styles/${sheet}`, import.meta.url)), "utf8");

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

function stylesheetsOf(document: Document): Element[] {
  return [...document.querySelectorAll('link[rel="stylesheet"]')];
}

describe("the account's stylesheet in the source", () => {
  it("holds the rules only the account's pages draw, which every other page would load from the site's", () => {
    const site = source("site.css");
    const account = source("account.css");
    for (const selector of ACCOUNT_SELECTORS) {
      expect(account, selector).toContain(selector);
      expect(site, selector).not.toContain(selector);
    }
  });
});

// The account's pages are the only ones that draw its forms, so their rules are a stylesheet of
// their own, linked in the head like the shell's, which the first paint waits for: no page draws
// them unstyled first, and no other page pays for them.
describe.skipIf(!built)("the account's stylesheet in the built site", () => {
  it("is linked by every page of the account, and by no other", () => {
    const withIt = htmlFilesIn(WWW)
      .filter((file) =>
        stylesheetsOf(documentOf(file)).some(
          (link) => link.getAttribute("href") === ACCOUNT_STYLESHEET,
        ),
      )
      .sort();
    expect(withIt).toEqual(ACCOUNT_FILES);
  });

  it("comes after the shell's stylesheets, in the head, with its integrity, and blocks the first paint", () => {
    for (const file of ACCOUNT_FILES) {
      const links = stylesheetsOf(documentOf(file));
      expect(
        links.map((link) => link.getAttribute("href")),
        file,
      ).toEqual([...SHELL_STYLESHEETS, ACCOUNT_STYLESHEET]);
      const link = links.at(-1);
      expect(link?.closest("head"), file).not.toBeNull();
      expect(link?.getAttribute("integrity"), file).toMatch(/^sha384-[A-Za-z0-9+/]+={0,2}$/);
      for (const attribute of ["media", "disabled", "onload", "blocking"]) {
        expect(link?.hasAttribute(attribute), `${file} ${attribute}`).toBe(false);
      }
    }
  });

  it("serves the rules of its source without the comments", () => {
    const served = readFileSync(join(WWW, ACCOUNT_STYLESHEET.slice(1)), "utf8");
    expect(served).not.toContain("/*");
    const withoutComments = source("account.css").replace(/\/\*[\s\S]*?\*\//g, "");
    const tokens = (css: string) => css.replace(/[ \t\n\r\f]+/g, " ").trim();
    expect(tokens(served)).toBe(tokens(withoutComments));
  });
});
