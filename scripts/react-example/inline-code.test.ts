import { describe, expect, it } from "vitest";
import { inlineCodeProblems } from "./inline-code.ts";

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
        expect.stringContaining("javascript:"),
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
