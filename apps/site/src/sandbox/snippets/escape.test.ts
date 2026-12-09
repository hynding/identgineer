import { describe, expect, it } from "vitest";
import {
  hasEdgeOrRepeatedSpace,
  htmlAttributeValue,
  htmlText,
  isPlainAngularAttribute,
  isPlainAngularText,
  isPlainJsxString,
  isPlainJsxText,
  jsStringLiteral,
} from "./escape.ts";

describe("escaping for HTML", () => {
  it("escapes an attribute value's ampersand and double quote and leaves the rest", () => {
    expect(htmlAttributeValue(`a "b" & c <d> 'e' {{ f }}`)).toBe(
      `a &quot;b&quot; &amp; c <d> 'e' {{ f }}`,
    );
  });

  it("escapes a text's ampersand, angle brackets and nothing else", () => {
    expect(htmlText(`a "b" & c <d> 'e' {{ f }} \`g\``)).toBe(
      `a "b" &amp; c &lt;d&gt; 'e' {{ f }} \`g\``,
    );
  });

  it("writes the controls a parser would change as character references, in text and attributes", () => {
    const controls = "a\rb\u0001c\u007Fd\te\nf";
    expect(htmlText(controls)).toBe("a&#13;b&#1;c&#127;d\te\nf");
    expect(htmlAttributeValue(controls)).toBe("a&#13;b&#1;c&#127;d\te\nf");
  });

  it("writes every control of the range as a reference: the first, the ends of the gap the tab and line feed leave, and the last", () => {
    const controls = [0x00, 0x08, 0x0b, 0x0c, 0x0e, 0x1f].map((code) => String.fromCharCode(code));
    const written = "&#0;&#8;&#11;&#12;&#14;&#31;";
    expect(htmlText(controls.join(""))).toBe(written);
    expect(htmlAttributeValue(controls.join(""))).toBe(written);
  });

  it("escapes the ampersand first, so an escape it wrote is not escaped again", () => {
    expect(htmlText("&lt;")).toBe("&amp;lt;");
    expect(htmlAttributeValue("&quot;")).toBe("&amp;quot;");
  });
});

describe("string literals of a script", () => {
  it("escapes the quote it is written in, the backslash and the line breaks", () => {
    expect(jsStringLiteral(`a "b" 'c' \\ d\ne\rf\tg`, '"')).toBe(
      `"a \\"b\\" 'c' \\\\ d\\ne\\rf\\tg"`,
    );
    expect(jsStringLiteral(`a "b" 'c'`, "'")).toBe(`'a "b" \\'c\\''`);
  });

  it("escapes the other controls, the line and paragraph separators and a lone surrogate as code units", () => {
    expect(jsStringLiteral("\u0000\u001F\u007F\u2028\u2029\uD800", '"')).toBe(
      '"\\u0000\\u001F\\u007F\\u2028\\u2029\\uD800"',
    );
  });

  it("keeps a character outside the basic plane whole", () => {
    expect(jsStringLiteral("a\u{1F600}b", '"')).toBe('"a\u{1F600}b"');
  });

  it("writes the characters it is told to as code units, for a text a template would read", () => {
    expect(jsStringLiteral("{{ a }} <b> & @c", "'", "{}<>&@")).toBe(
      "'\\u007B\\u007B a \\u007D\\u007D \\u003Cb\\u003E \\u0026 \\u0040c'",
    );
  });
});

describe("the values a syntax takes as they are", () => {
  it("takes plain text as a JSX string and sends the rest to an expression", () => {
    expect(isPlainJsxString("Save changes, 'ok' {x} <y> `z`")).toBe(true);
    for (const value of [`a"b`, "a&b", "a\\b", "a\nb", "a\tb", "a\u2028b", "a\uD800b"]) {
      expect(isPlainJsxString(value)).toBe(false);
    }
    expect(isPlainJsxString("a\u{1F600}b")).toBe(true);
  });

  it("takes plain text as JSX text and sends braces, angle brackets and ampersands to an expression", () => {
    expect(isPlainJsxText(`Save "all" 'now' \`ok\``)).toBe(true);
    for (const value of ["a{b", "a}b", "a<b", "a>b", "a&b", "a\nb", "a\uD800b", "a\u2029b"]) {
      expect(isPlainJsxText(value)).toBe(false);
    }
  });

  it("takes an Angular attribute as it is unless it holds braces, an ampersand, a quote or a backslash", () => {
    expect(isPlainAngularAttribute("Save all, now! (ok) @x")).toBe(true);
    for (const value of ["a{b", "a}b", "a&b", `a"b`, "a'b", "a`b", "a\\b", "a<b", "a>b", "a\nb"]) {
      expect(isPlainAngularAttribute(value)).toBe(false);
    }
  });

  it("takes Angular text as it is unless it holds braces, an ampersand, angle brackets or an at sign", () => {
    expect(isPlainAngularText("Save all, now! (ok) 'x' \"y\"")).toBe(true);
    for (const value of ["a{b", "a}b", "a&b", "a<b", "a>b", "a@b", "a\nb"]) {
      expect(isPlainAngularText(value)).toBe(false);
    }
  });

  it("finds whitespace a template would trim or condense", () => {
    expect(hasEdgeOrRepeatedSpace(" a")).toBe(true);
    expect(hasEdgeOrRepeatedSpace("a ")).toBe(true);
    expect(hasEdgeOrRepeatedSpace("a  b")).toBe(true);
    expect(hasEdgeOrRepeatedSpace("a b")).toBe(false);
  });
});
