import { describe, expect, it } from "vitest";
import { attributeProblem, inlineCodeProblems, snapshotProblems } from "./inline-code.ts";

const page = (body: string) => `<!doctype html><html><head></head><body>${body}</body></html>`;

describe("inlineCodeProblems", () => {
  it("accepts a module script with a src, and a stylesheet link", async () => {
    expect(
      await inlineCodeProblems(
        page(
          '<script type="module" crossorigin src="/assets/a.js"></script><link rel="stylesheet" href="/a.css">',
        ),
      ),
    ).toEqual([]);
  });

  it.each([
    ["an upper case tag", "<SCRIPT>alert(1)</SCRIPT>"],
    ["a space before the bracket", "<script >alert(1)</script >"],
    ["a newline before the bracket", "<script\n>alert(1)</script\n>"],
    ["a mixed case tag", "<ScRiPt>alert(1)</sCrIpT>"],
  ])("refuses an inline script written with %s", async (_name, markup) => {
    expect(await inlineCodeProblems(page(markup))).toEqual([
      expect.stringContaining("inline script"),
    ]);
  });

  it("refuses a script closed by an end tag with an attribute, which the parser does not read", async () => {
    expect(await inlineCodeProblems(page("<script>alert(1)</script foo><p>x</p>"))).toEqual([
      expect.stringContaining("does not close"),
    ]);
  });

  it("refuses a script that names no file, even an empty one", async () => {
    expect(await inlineCodeProblems(page("<script></script>"))).toHaveLength(1);
  });

  it("refuses a script that has a src and a body too", async () => {
    expect(await inlineCodeProblems(page('<script src="/a.js">alert(1)</script>'))).toHaveLength(1);
  });

  it("refuses an inline handler attribute, in any case", async () => {
    expect(await inlineCodeProblems(page('<div ONCLICK="x()"></div>'))).toEqual([
      expect.stringContaining("onclick"),
    ]);
    expect(await inlineCodeProblems(page('<img src="/a.svg" onerror="x()">'))).toHaveLength(1);
  });

  it.each(["javascript:alert(1)", " JavaScript:alert(1)", "java\tscript:alert(1)"])(
    "refuses a javascript: URL (%j)",
    async (url) => {
      expect(await inlineCodeProblems(page(`<a href="${url}">x</a>`))).toEqual([
        expect.stringContaining("own origin"),
      ]);
    },
  );

  it("does not count a script, a handler or a URL inside a comment", async () => {
    expect(
      await inlineCodeProblems(
        page('<!-- <script>alert(1)</script> <a href="javascript:x()" onclick="y()"> --><p>x</p>'),
      ),
    ).toEqual([]);
  });

  it("refuses a style element and a style attribute, which the policy would block", async () => {
    expect(await inlineCodeProblems(page("<style>a{}</style>"))).toHaveLength(1);
    expect(await inlineCodeProblems(page('<p style="color:red">x</p>'))).toHaveLength(1);
  });
});

const BASE = "https://page.test/app/";

describe("attributeProblem, the allowlist of URLs", () => {
  it.each([
    ["a path relative to the page", "href", "other.html"],
    ["a path from the root", "src", "/assets/a.js"],
    ["a fragment", "href", "#top"],
    ["an empty value", "action", ""],
    ["an absolute URL of the page's own origin", "href", "https://page.test/x"],
    ["a query", "formaction", "?a=1"],
    ["xlink:href to a fragment", "xlink:href", "#shape"],
    ["a value of an attribute that is no URL", "title", "javascript:not-a-url"],
  ])("accepts %s", (_name, attribute, value) => {
    expect(attributeProblem("a", attribute, value, BASE)).toBeUndefined();
  });

  it.each([
    ["javascript:alert(1)"],
    ["JaVaScRiPt:alert(1)"],
    ["java\tscript:alert(1)"],
    ["java\nscript:alert(1)"],
    ["  javascript:alert(1)"],
    ["data:text/html,<script>alert(1)</script>"],
    ["vbscript:msgbox(1)"],
    ["blob:https://page.test/1234"],
    ["https://other.test/x"],
    ["http://page.test/x"],
    ["//other.test/x"],
    ["ftp://page.test/x"],
  ])("refuses %j in an href", (value) => {
    expect(attributeProblem("a", "href", value, BASE)).toEqual(expect.stringContaining("href"));
  });

  it("reads the same attributes in any case, on every element that has them", () => {
    for (const name of ["SRC", "Action", "FORMACTION", "poster", "xlink:href"]) {
      expect(attributeProblem("x", name, "data:text/plain,1", BASE), name).toBeDefined();
    }
  });

  it("reads data only on an object, and refuses srcdoc and a handler whatever they hold", () => {
    expect(attributeProblem("object", "data", "data:text/html,x", BASE)).toBeDefined();
    expect(attributeProblem("div", "data", "data:text/html,x", BASE)).toBeUndefined();
    expect(attributeProblem("iframe", "srcdoc", "", BASE)).toEqual(
      expect.stringContaining("srcdoc"),
    );
    expect(attributeProblem("div", "onclick", "", BASE)).toEqual(
      expect.stringContaining("onclick"),
    );
    expect(attributeProblem("p", "STYLE", "", BASE)).toEqual(expect.stringContaining("style"));
  });

  it("refuses a value that cannot be a URL at all", () => {
    expect(attributeProblem("a", "href", "http://[", BASE)).toBeDefined();
  });
});

describe("inlineCodeProblems, with the allowlist", () => {
  it("refuses data:, vbscript: and blob: URLs and other origins in a page", async () => {
    for (const markup of [
      '<a href="data:text/html,<b>x</b>">x</a>',
      '<a href="vbscript:x">x</a>',
      '<form action="blob:https://page.test/1"></form>',
      '<img src="https://other.test/a.png">',
      '<object data="data:text/html,x"></object>',
      '<iframe srcdoc="<b>x</b>"></iframe>',
    ]) {
      expect(await inlineCodeProblems(page(markup)), markup).toHaveLength(1);
    }
  });

  it("accepts relative URLs and fragments in a page", async () => {
    expect(await inlineCodeProblems(page('<a href="#a">x</a><a href="b/c">y</a>'))).toEqual([]);
  });
});

describe("snapshotProblems, which the browser's document is read through", () => {
  it("applies the same rules to what a browser reports", () => {
    expect(
      snapshotProblems(
        {
          scripts: [{ hasSrc: true, text: "" }],
          elements: [{ tag: "a", attributes: [{ name: "href", value: "data:text/html,x" }] }],
        },
        BASE,
      ),
    ).toHaveLength(1);
    expect(
      snapshotProblems({ scripts: [{ hasSrc: false, text: "" }], elements: [] }, BASE),
    ).toEqual(["an inline script"]);
  });
});
