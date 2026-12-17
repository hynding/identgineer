import { readFileSync } from "node:fs";
import {
  emitBrandThemeCss,
  generateBrandTheme,
  parseBrandKit,
  type BrandTheme,
} from "@identgineer/brand";
import { emitBrandGuide, type BrandGuideOptions } from "@identgineer/brand/guide";
import {
  BRAND_GUIDE_FILE_LABELS,
  BRAND_GUIDELINES_LABELS,
  BRAND_SWATCHES_LABELS,
} from "@identgineer/brand/guide-model";
import { describe, expect, it } from "vitest";

// The guide file a person downloads from idg-brand-export, read back with an HTML parser (the test
// environment's, which follows the HTML parsing rules) and compared as a tree: whatever the words
// it is given, it has exactly the elements and attributes the guide has with the default words,
// and each text that differs holds the words given, exactly.

const FIXTURES = new URL("../../../../brand/src/__fixtures__/", import.meta.url);

function theme(name: string): BrandTheme {
  const result = parseBrandKit(
    JSON.parse(readFileSync(new URL(`${name}.kit.json`, FIXTURES), "utf8")),
  );
  if (!result.ok) throw new Error(`the fixture kit ${name} is not a kit`);
  return generateBrandTheme(result.kit);
}

const HOSTILE = [
  "</style><script>alert(1)</script>",
  "</title><script>alert(1)</script>",
  "<script>alert(1)</script>",
  "<img src=x onerror=alert(1)>",
  `"'&<>`,
  "--><!--<!-- -->",
  "]]><![CDATA[x]]>",
  "line separator paragraph",
  "null\u0000byte",
  "bidi ‮evil‬ ⁦isolate⁩ ‏",
  "javascript:alert(1)",
  "JaVaScRiPt&colon;alert(1)",
  "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==",
  "\\3c script\\3e",
  "expression(alert(1))",
  "url(https://example.com/x)",
  "@import 'https://example.com/x.css';",
  ";} body { background: red } {",
  "&amp; &lt; &#x3c; &#60 &notin",
  "carriage\rreturn\r\nand line\nfeed",
  "vertical\u000btab, form\u000cfeed, escape\u001b, delete\u007f, c1\u0085, nonchar\ufdd0\uffff",
  "lone \ud800 surrogate \udc00",
  "<base href=https://example.com/><link rel=stylesheet href=//example.com/x.css>",
  "<meta http-equiv=refresh content=0;url=https://example.com/>",
  "<svg onload=alert(1)><foreignObject><iframe src=//example.com/>",
  "x".repeat(10_000),
];

const ALLOWED: Readonly<Record<string, readonly string[]>> = {
  html: ["lang", "dir"],
  head: [],
  meta: ["charset", "name", "content", "http-equiv"],
  title: [],
  style: [],
  body: [],
  img: ["src", "alt", "width", "height", "class"],
  th: ["class", "id", "data-theme", "data-scheme", "aria-hidden", "scope", "colspan"],
  td: ["class", "colspan"],
  code: ["class", "id", "data-theme", "data-scheme", "aria-hidden", "aria-labelledby", "dir"],
};
const BODY = ["class", "id", "data-theme", "data-scheme", "aria-hidden", "aria-labelledby"];
const BODY_TAGS = [
  "header",
  "main",
  "section",
  "h1",
  "h2",
  "h3",
  "p",
  "ul",
  "li",
  "div",
  "span",
  "code",
  "figure",
  "figcaption",
  "table",
  "caption",
  "thead",
  "tbody",
  "tr",
];

function allowedAttributes(tag: string): readonly string[] | undefined {
  return ALLOWED[tag] ?? (BODY_TAGS.includes(tag) ? BODY : undefined);
}

/** Every label of every kind set to `value`. */
function everyLabel(value: string): BrandGuideOptions {
  const all = <T extends object>(labels: T): T =>
    Object.fromEntries(Object.keys(labels).map((key) => [key, value])) as T;
  return {
    labels: all(BRAND_GUIDELINES_LABELS),
    swatchLabels: all(BRAND_SWATCHES_LABELS),
    fileLabels: all(BRAND_GUIDE_FILE_LABELS),
  };
}

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

/**
 * What a text is once written to the file: a carriage return, alone or before a line feed, is one
 * line feed, and every other control but tab and line feed, a noncharacter or a lone surrogate is
 * U+FFFD.
 */
function asWritten(value: string): string {
  return Array.from(value.replaceAll("\r\n", "\n").replaceAll("\r", "\n"), (character) => {
    const code = character.codePointAt(0) ?? 0;
    const replaced =
      (code < 0x20 && code !== 0x09 && code !== 0x0a) ||
      (code >= 0x7f && code <= 0x9f) ||
      (code >= 0xfdd0 && code <= 0xfdef) ||
      (code & 0xfffe) === 0xfffe ||
      (code >= 0xd800 && code <= 0xdfff);
    return replaced ? "\uFFFD" : character;
  }).join("");
}

interface Difference {
  readonly expected: string;
  readonly actual: string;
}

/**
 * Walks both trees together: every element must be the same, with the same attributes in the same
 * order and the same values, and every text the same or, where it differs, returned to be checked.
 */
function compare(expected: Node, actual: Node, differences: Difference[]): void {
  expect(actual.nodeType).toBe(expected.nodeType);
  if (expected.nodeType === Node.TEXT_NODE) {
    if (actual.textContent !== expected.textContent) {
      differences.push({ expected: expected.textContent ?? "", actual: actual.textContent ?? "" });
    }
    return;
  }
  if (expected instanceof Element && actual instanceof Element) {
    expect(actual.localName).toBe(expected.localName);
    const attributes = (element: Element) =>
      [...element.attributes].map((attribute) => [attribute.name, attribute.value]);
    expect(attributes(actual)).toEqual(attributes(expected));
  }
  const expectedChildren = [...expected.childNodes];
  const actualChildren = [...actual.childNodes];
  expect(actualChildren.map((node) => node.nodeName)).toEqual(
    expectedChildren.map((node) => node.nodeName),
  );
  expectedChildren.forEach((child, index) => {
    const other = actualChildren[index];
    if (other !== undefined) compare(child, other, differences);
  });
}

describe("the brand guide file, read back with an HTML parser", () => {
  const plain = parse(emitBrandGuide(theme("harbour-lights")));

  it("has only allowed elements, each with only its allowed attributes", () => {
    const elements = [...plain.querySelectorAll("*")];
    expect(elements.length).toBeGreaterThan(300);
    for (const element of elements) {
      const allowed = allowedAttributes(element.localName);
      expect(allowed, element.localName).toBeDefined();
      for (const attribute of element.attributes) {
        expect(allowed, `${element.localName} ${attribute.name}`).toContain(attribute.name);
      }
    }
    expect(
      plain.querySelectorAll("script, link, base, iframe, object, embed, form, svg, a"),
    ).toHaveLength(0);
  });

  it("has a language, one title, one style element and one h1, and headings that go down one level at a time", () => {
    expect(plain.documentElement.getAttribute("lang")).toBe("en");
    expect(plain.querySelectorAll("title")).toHaveLength(1);
    expect(plain.querySelectorAll("style")).toHaveLength(1);
    expect(plain.querySelectorAll("h1")).toHaveLength(1);
    const levels = [...plain.querySelectorAll("h1, h2, h3, h4, h5, h6")].map((heading) =>
      Number(heading.localName.slice(1)),
    );
    expect(levels[0]).toBe(1);
    levels.forEach((level, index) => {
      if (index > 0) expect(level).toBeLessThanOrEqual((levels[index - 1] ?? 0) + 1);
    });
  });

  it("states its policy, its referrer rule and its encoding in the head", () => {
    const policy = plain
      .querySelector('meta[http-equiv="Content-Security-Policy"]')
      ?.getAttribute("content");
    expect(policy).toMatch(
      /^default-src 'none'; style-src 'sha256-[A-Za-z0-9+/]{43}='; img-src data:; base-uri 'none'; form-action 'none'$/,
    );
    expect(plain.querySelector('meta[name="referrer"]')?.getAttribute("content")).toBe(
      "no-referrer",
    );
    expect(plain.querySelector("meta[charset]")?.getAttribute("charset")).toBe("utf-8");
  });

  it("draws each image from a data address alone", () => {
    const images = [...plain.querySelectorAll("img")];
    expect(images).toHaveLength(4);
    for (const image of images) {
      expect(image.getAttribute("src")).toMatch(/^data:image\/svg\+xml;charset=utf-8,%3Csvg%20/);
      expect(image.getAttribute("alt")).toBe("Harbour Lights");
    }
  });

  it("puts every colour table's cells under headers", () => {
    const tables = [...plain.querySelectorAll("table")];
    expect(tables).toHaveLength(2);
    for (const table of tables) {
      expect(table.querySelector("caption")?.textContent).toMatch(/scheme colours$/);
      expect(table.querySelectorAll('thead th[scope="col"]')).toHaveLength(3);
      for (const row of table.querySelectorAll("tbody tr:not(.group)")) {
        expect(row.firstElementChild?.matches('th[scope="row"]')).toBe(true);
      }
    }
  });

  it("holds the stylesheet the theme's emitter writes, unchanged", () => {
    const style = plain.querySelector("style")?.textContent ?? "";
    expect(style.startsWith(emitBrandThemeCss(theme("harbour-lights")))).toBe(true);
  });

  describe.each(HOSTILE.map((value) => [JSON.stringify(value).slice(0, 60), value] as const))(
    "with every label set to %s",
    (_, value) => {
      const html = emitBrandGuide(theme("harbour-lights"), everyLabel(value));
      const hostile = parse(html);

      it("has exactly the elements and attributes of the guide with the default words", () => {
        compare(plain.documentElement, hostile.documentElement, []);
      });

      it("holds the words given, exactly, in every text that differs, and as its title", () => {
        const differences: Difference[] = [];
        compare(plain.documentElement, hostile.documentElement, differences);
        expect(differences.length).toBeGreaterThan(50);
        for (const difference of differences) {
          expect(difference.actual.includes(asWritten(value)), difference.actual.slice(0, 80)).toBe(
            true,
          );
        }
        expect(hostile.title).toBe(asWritten(value));
      });

      it("keeps the stylesheet and the policy of the guide with the default words", () => {
        expect(hostile.querySelector("style")?.textContent).toBe(
          plain.querySelector("style")?.textContent,
        );
        expect(
          hostile
            .querySelector('meta[http-equiv="Content-Security-Policy"]')
            ?.getAttribute("content"),
        ).toBe(
          plain
            .querySelector('meta[http-equiv="Content-Security-Policy"]')
            ?.getAttribute("content"),
        );
      });
    },
  );

  it("fills a placeholder a label names with text, and leaves one it does not know as it is", () => {
    const document = parse(
      emitBrandGuide(theme("harbour-lights"), {
        fileLabels: { title: "{name} <{unknown}>" },
        labels: { logoHeading: "{name}</h2><script>" },
      }),
    );
    expect(document.title).toBe("Harbour Lights <{unknown}>");
    expect(document.querySelector("#title-logo")?.textContent).toBe("{name}</h2><script>");
    expect(document.querySelectorAll("script")).toHaveLength(0);
  });

  it("keeps a brand name with the punctuation a kit allows as text", () => {
    const result = parseBrandKit({
      id: "tom-and-jerry",
      name: "Tom & Jerry’s",
      tagline: "Cats & mice, it’s always on!",
      colors: { primary: "#4f46e5" },
      typography: "system",
      corners: "soft",
      tone: "calm",
    });
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    const document = parse(emitBrandGuide(generateBrandTheme(result.kit)));
    expect(document.querySelector("h1")?.textContent).toBe("Tom & Jerry’s");
    expect(document.title).toBe("Tom & Jerry’s brand guide");
    expect(document.querySelector(".tagline")?.textContent).toBe("Cats & mice, it’s always on!");
  });

  it("is never written for a kit whose name, font or colour is not one a kit may have", () => {
    const base = {
      id: "acme",
      name: "Acme",
      colors: { primary: "#4f46e5" },
      typography: "system",
      corners: "soft",
      tone: "calm",
    };
    for (const change of [
      { name: "</style><script>alert(1)</script>" },
      { name: "Acme</title>" },
      { tagline: "x‮y" },
      { name: "a\u0000b" },
      { typography: "Comic Sans MS" },
      { typography: "system; } body { background: url(//example.com)" },
      { colors: { primary: "red" } },
      { colors: { primary: "#4f46e5; background: url(x)" } },
      { colors: { primary: "expression(alert(1))" } },
    ]) {
      expect(parseBrandKit({ ...base, ...change }).ok, JSON.stringify(change)).toBe(false);
    }
  });
});
