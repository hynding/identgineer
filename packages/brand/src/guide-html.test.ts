import { describe, expect, it } from "vitest";
import {
  element,
  escapeHtml,
  GUIDE_ATTRIBUTES,
  GUIDE_TAGS,
  logoImg,
  serialiseDocument,
  styleSheet,
  text,
} from "./guide-html.ts";

const HOSTILE = [
  "</style><script>alert(1)</script>",
  "</title><script>alert(1)</script>",
  "<script>alert(1)</script>",
  `"'&<>`,
  "--><!--",
  "]]><![CDATA[",
  "line separator paragraph",
  "null\u0000byte",
  "bidi‮evil‬⁦isolate⁩",
  "javascript:alert(1)",
  "data:text/html,<b>x</b>",
  "\\3c script\\3e",
  "expression(alert(1))",
  "url(https://example.com/x)",
  "@import 'https://example.com/x.css';",
  ";}body{background:red}",
  "&amp; &lt; &#x3c; &#60",
  "carriage\rreturn\r\nand line\nfeed",
  "vertical\u000btab, form\u000cfeed, escape\u001b, delete\u007f, c1\u0085, nonchar\ufdd0\uffff",
  "lone \ud800 surrogate \udc00",
  "x".repeat(10_000),
];

/**
 * What HTML's parser reports as an error in its input stream: a control other than ASCII white
 * space, a noncharacter, or a surrogate, by code point.
 */
function inputErrors(value: string): string[] {
  return Array.from(value)
    .map((character) => character.codePointAt(0) ?? 0)
    .filter(
      (code) =>
        (code < 0x20 && ![0x09, 0x0a, 0x0c, 0x0d].includes(code)) ||
        (code >= 0x7f && code <= 0x9f) ||
        (code >= 0xfdd0 && code <= 0xfdef) ||
        (code & 0xfffe) === 0xfffe ||
        (code >= 0xd800 && code <= 0xdfff),
    )
    .map((code) => code.toString(16));
}

describe("escapeHtml", () => {
  it("writes the five characters that end text or an attribute as references, and no others", () => {
    expect(escapeHtml(`a&b<c>d"e'f`, "text")).toBe(`a&amp;b&lt;c&gt;d"e'f`);
    expect(escapeHtml(`a&b<c>d"e'f`, "attribute")).toBe("a&amp;b&lt;c&gt;d&quot;e&#39;f");
  });

  it("escapes every occurrence, not only the first", () => {
    expect(escapeHtml("<<&&>>", "text")).toBe("&lt;&lt;&amp;&amp;&gt;&gt;");
    expect(escapeHtml(`""''`, "attribute")).toBe("&quot;&quot;&#39;&#39;");
  });

  it("writes a carriage return, and a carriage return and line feed, as one line feed", () => {
    expect(escapeHtml("a\rb\r\nc\n\rd", "text")).toBe("a\nb\nc\n\nd");
    expect(escapeHtml("a\r\r\nb", "attribute")).toBe("a\n\nb");
  });

  it("writes every control character but tab and line feed, and every noncharacter, as U+FFFD", () => {
    const controls = [
      ...Array.from({ length: 0x20 }, (_, code) => code).filter(
        (code) => ![9, 10, 13].includes(code),
      ),
      ...Array.from({ length: 0x21 }, (_, index) => 0x7f + index),
    ];
    for (const code of controls) {
      expect(escapeHtml(`a${String.fromCodePoint(code)}b`, "text"), code.toString(16)).toBe(
        "a\uFFFDb",
      );
    }
    for (const code of [0xfdd0, 0xfdef, 0xfffe, 0xffff, 0x1fffe, 0x10ffff]) {
      expect(escapeHtml(`a${String.fromCodePoint(code)}b`, "attribute"), code.toString(16)).toBe(
        "a\uFFFDb",
      );
    }
    expect(escapeHtml("a\tb\nc", "text")).toBe("a\tb\nc");
    expect(escapeHtml("\u00a0\ufdcf\ufdf0\ufffd", "text")).toBe("\u00a0\ufdcf\ufdf0\ufffd");
  });

  it("writes the replacement character for a null and for a lone surrogate, as the file's UTF-8 would", () => {
    expect(escapeHtml("a\u0000b", "text")).toBe("a�b");
    expect(escapeHtml("a\ud800b\udc00c", "attribute")).toBe("a�b�c");
    expect(escapeHtml("😀", "text")).toBe("😀");
  });

  it.each(HOSTILE)("leaves no markup character of %j unescaped", (input) => {
    for (const context of ["text", "attribute"] as const) {
      const escaped = escapeHtml(input, context);
      expect(escaped).not.toMatch(/[<>\r]/);
      expect(inputErrors(escaped)).toEqual([]);
      if (context === "attribute") expect(escaped).not.toMatch(/["']/);
      expect(escaped.replaceAll(/&(?:amp|lt|gt|quot|#39);/g, "")).not.toContain("&");
    }
  });
});

describe("the guide's HTML tree", () => {
  it("serialises a document with its doctype, its attributes escaped and its text escaped", () => {
    const html = serialiseDocument(
      element(
        "html",
        [["lang", 'en" onload="x']],
        element("head", [], element("title", [], text("</title><script>"))),
        element("body", [], element("p", [["class", "note"]], text("a & b"))),
      ),
    );
    expect(html).toBe(
      [
        "<!doctype html>",
        '<html lang="en&quot; onload=&quot;x">',
        "  <head>",
        "    <title>&lt;/title&gt;&lt;script&gt;</title>",
        "  </head>",
        "  <body>",
        '    <p class="note">a &amp; b</p>',
        "  </body>",
        "</html>",
        "",
      ].join("\n"),
    );
  });

  it("writes an element with text among its children on one line, so no space is added to the text", () => {
    const html = serialiseDocument(
      element(
        "html",
        [],
        element("body", [], element("p", [], text("a "), element("code", [], text("b")))),
      ),
    );
    expect(html).toContain("<p>a <code>b</code></p>");
  });

  it("refuses a tag outside the allowlist", () => {
    expect(() => element("script" as never, [])).toThrow(/script/);
  });

  it("refuses an attribute outside the allowlist of its element", () => {
    expect(() => element("p", [["onclick", "x"]])).toThrow(/onclick/);
    expect(() => element("p", [["src", "x"]])).toThrow(/src/);
    expect(() => element("div", [["style", "x"]])).toThrow(/style/);
  });

  it("refuses an image built as an element, which only a logo image may be", () => {
    expect(() => element("img", [])).toThrow(/img/);
  });

  it("refuses a child of a void element", () => {
    expect(() => element("meta", [], text("x"))).toThrow(/meta/);
  });

  it("allows no element to carry an event handler, a style, a link or a frame", () => {
    for (const tag of GUIDE_TAGS) {
      for (const attribute of GUIDE_ATTRIBUTES[tag]) {
        expect(attribute).not.toMatch(/^on|^style$|^href$|^src$|^srcset$|^action$|^formaction$/);
      }
    }
    expect(GUIDE_TAGS).not.toContain("script");
    expect(GUIDE_TAGS).not.toContain("a");
    expect(GUIDE_TAGS).not.toContain("link");
    expect(GUIDE_TAGS).not.toContain("base");
    expect(GUIDE_TAGS).not.toContain("iframe");
    expect(GUIDE_TAGS).not.toContain("svg");
    expect(GUIDE_TAGS).not.toContain("form");
  });

  it("writes a stylesheet as it is, and refuses one that could end its element", () => {
    const html = serialiseDocument(
      element(
        "html",
        [],
        element("head", [], element("style", [], styleSheet("a > b { color: red; }"))),
      ),
    );
    expect(html).toContain("<style>a > b { color: red; }</style>");
    expect(() => styleSheet("x { } </style><script>")).toThrow(/style/);
    expect(() => styleSheet("x { } </STYLE ")).toThrow(/style/);
    expect(() => styleSheet("x <!-- y")).toThrow(/style/);
  });

  it("refuses a stylesheet anywhere but in a style element, and text in one", () => {
    expect(() => element("p", [], styleSheet("a {}"))).toThrow(/style/);
    expect(() => element("style", [], text("a {}"))).toThrow(/style/);
  });

  it("draws an image only from a logo image, with its address escaped as an attribute", () => {
    const image = logoImg(
      { url: "data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E", width: 20, height: 10 },
      'Acme "logo"',
      "logo",
    );
    const html = serialiseDocument(element("html", [], element("body", [], image)));
    expect(html).toContain(
      '<img src="data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E" alt="Acme &quot;logo&quot;" width="20" height="10" class="logo">',
    );
  });

  it("refuses an image whose address is not a sanitised logo's data address", () => {
    for (const url of [
      "https://example.com/logo.svg",
      "javascript:alert(1)",
      "data:text/html,<script>",
      "data:image/svg+xml;base64,PHN2Zz4=",
      " data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E",
      'data:image/svg+xml;charset=utf-8,"',
    ]) {
      expect(() => logoImg({ url, width: 1, height: 1 }, "x", "logo")).toThrow(/logo/);
    }
  });

  it("refuses a size that is not a positive finite number", () => {
    const url = "data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E";
    for (const size of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => logoImg({ url, width: size, height: 1 }, "x", "logo")).toThrow(/size/);
    }
  });
});
