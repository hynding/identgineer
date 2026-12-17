import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { contrastBetween } from "./contrast.ts";
import {
  emitBrandGuide,
  GUIDE_CHROME,
  GUIDE_STYLE,
  type BrandGuideOptions,
} from "./emit-brand-guide.ts";
import { emitBrandThemeCss } from "./emit-brand-theme.ts";
import { readEmittedCss } from "./emitted-css-grammar.ts";
import { generateBrandTheme, type BrandTheme } from "./generate-brand-theme.ts";
import type { BrandGuideFileLabels } from "./guide-file-labels.ts";
import { SWATCH_GROUPS } from "./guide-swatches.ts";
import { logoImage } from "./logo-image.ts";
import { parseBrandKit } from "./parse-brand-kit.ts";
import { sanitiseSvgLogo } from "./sanitise-svg-logo.ts";
import { sha256Base64 } from "./sha256.ts";
import { parseHexColor } from "./srgb.ts";
import { kitFrom } from "./test-support.ts";

function read(relative: string): string {
  return readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8");
}

function themeFromFixture(name: string): BrandTheme {
  const result = parseBrandKit(JSON.parse(read(`./__fixtures__/${name}.kit.json`)));
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return generateBrandTheme(result.kit);
}

/** The text between the one `<style>` and its end tag. */
function styleOf(html: string): string {
  const start = html.indexOf("<style>") + "<style>".length;
  return html.slice(start, html.indexOf("</style>", start));
}

function rgb(hex: string): readonly [number, number, number] {
  const parsed = parseHexColor(hex);
  if (parsed === undefined) throw new Error(`not a colour: ${hex}`);
  return parsed;
}

const GOLDEN = ["acme", "harbour-lights"] as const;

describe.each(GOLDEN)("the golden brand guide of %s", (name) => {
  it("is written byte for byte as the golden file", () => {
    expect(emitBrandGuide(themeFromFixture(name))).toBe(read(`./__golden__/${name}.guide.html`));
  });

  it("is the same when the kit is generated and written again", () => {
    expect(emitBrandGuide(themeFromFixture(name))).toBe(emitBrandGuide(themeFromFixture(name)));
  });
});

describe("the head of a brand guide", () => {
  const theme = themeFromFixture("harbour-lights");
  const html = emitBrandGuide(theme);
  const head = html.slice(0, html.indexOf("</head>"));

  it("states the encoding first, then a policy that allows the one style block by its hash and images only as data", () => {
    const hash = sha256Base64(styleOf(html));
    const metas = [
      '<meta charset="utf-8">',
      `<meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; style-src &#39;sha256-${hash}&#39;; img-src data:; base-uri &#39;none&#39;; form-action &#39;none&#39;">`,
      '<meta name="referrer" content="no-referrer">',
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
      '<meta name="color-scheme" content="light dark">',
    ];
    let at = head.indexOf("<head>");
    for (const meta of metas) {
      const next = head.indexOf(meta);
      expect(next, meta).toBeGreaterThan(at);
      at = next;
    }
    expect(head.indexOf(metas[0] ?? "")).toBeLessThan(head.indexOf("<title>"));
    expect(head.indexOf(metas[1] ?? "")).toBeLessThan(head.indexOf("<style>"));
  });

  it("has a language and a title made from the brand's name", () => {
    expect(html).toContain('<html lang="en" dir="ltr">');
    expect(head).toContain("<title>Harbour Lights brand guide</title>");
  });

  it("holds no script, link, base, frame, object, form, inline style or handler of any kind", () => {
    // The logo's data address holds the SVG namespace's name, which is no address it loads.
    const images = [logoImage(theme.kit.logo)?.url ?? "", logoImage(theme.kit.mark)?.url ?? ""];
    const lower = images.reduce((rest, url) => rest.replaceAll(url, ""), html).toLowerCase();
    for (const forbidden of [
      "<script",
      "<link",
      "<base",
      "<iframe",
      "<frame",
      "<object",
      "<embed",
      "<form",
      "<svg",
      "<a ",
      "javascript:",
      "http:",
      "https:",
      "@import",
      "url(",
      "@font-face",
    ]) {
      expect(lower.includes(forbidden), forbidden).toBe(false);
    }
  });

  it("has no tag with a style attribute or an event handler", () => {
    // Every `<` of text is written as a reference, so each `<` left starts a tag.
    const tags = html
      .split("<")
      .slice(1)
      .map((part) => part.slice(0, part.indexOf(">")));
    for (const tag of tags) {
      const names = tag
        .split(" ")
        .slice(1)
        .map((attribute) => attribute.split("=")[0] ?? "");
      for (const name of names) expect(name.startsWith("on") || name === "style", tag).toBe(false);
    }
    expect(tags.length).toBeGreaterThan(100);
  });

  it("has one style element and one title", () => {
    expect(html.split("<style>").length - 1).toBe(1);
    expect(html.split("<title>").length - 1).toBe(1);
  });
});

describe("the stylesheet of a brand guide", () => {
  it.each(GOLDEN)(
    "is the theme exactly as the package emits it, then the guide's own fixed rules (%s)",
    (name) => {
      const theme = themeFromFixture(name);
      const style = styleOf(emitBrandGuide(theme));
      const css = emitBrandThemeCss(theme);
      expect(style).toBe(`${css}${GUIDE_STYLE}`);
      const themed = `[data-theme="${theme.id}"]`;
      expect(() =>
        readEmittedCss(css, [
          themed,
          `${themed}[data-scheme="dark"]`,
          `${themed}:not([data-scheme="light"])`,
        ]),
      ).not.toThrow();
    },
  );

  it("draws brand colours, fonts, the gradient and the radii only through the theme's custom properties", () => {
    const theme = themeFromFixture("acme");
    const css = emitBrandThemeCss(theme);
    const defined = new Set([...css.matchAll(/(--idg-[a-z0-9-]+):/g)].map((match) => match[1]));
    const used = new Set([...GUIDE_STYLE.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((m) => m[1]));
    for (const property of used) {
      if (property?.startsWith("--idg-")) expect(defined.has(property), property).toBe(true);
      else expect(property).toMatch(/^--guide-(page|ink|muted|line)$/);
    }
    expect(GUIDE_STYLE).not.toMatch(/url\(|@import|expression\(|\\|<|@font-face/i);
  });

  it("is the same for every kit, but for the theme it starts with", () => {
    const one = styleOf(emitBrandGuide(themeFromFixture("acme")));
    const other = styleOf(emitBrandGuide(themeFromFixture("harbour-lights")));
    expect(one.endsWith(GUIDE_STYLE)).toBe(true);
    expect(other.endsWith(GUIDE_STYLE)).toBe(true);
  });
});

describe("the guide's own colours", () => {
  it.each(["light", "dark", "print"] as const)(
    "meet WCAG AA in the %s scheme: text and quiet text 4.5:1, lines 3:1",
    (scheme) => {
      const chrome = GUIDE_CHROME[scheme];
      expect(contrastBetween(rgb(chrome.ink), rgb(chrome.page))).toBeGreaterThanOrEqual(4.5);
      expect(contrastBetween(rgb(chrome.muted), rgb(chrome.page))).toBeGreaterThanOrEqual(4.5);
      expect(contrastBetween(rgb(chrome.line), rgb(chrome.page))).toBeGreaterThanOrEqual(3);
    },
  );

  it.each([
    ["the example kit", kitFrom()],
    ["a white primary", kitFrom({ colors: { primary: "#ffffff" } })],
    ["a black primary", kitFrom({ colors: { primary: "#000000" } })],
    ["a yellow primary", kitFrom({ colors: { primary: "#ffff00", neutralTint: "#ffff00" } })],
    ["a vivid red", kitFrom({ colors: { primary: "#ff0000" }, tone: "vivid" })],
  ])("put the brand's text on its own page at AA in both schemes in %s", (_, kit) => {
    const theme = generateBrandTheme(kit);
    for (const scheme of ["light", "dark"] as const) {
      const colour = (role: string): readonly [number, number, number] => {
        const token = theme.document[scheme].color[role];
        if (typeof token !== "object") throw new Error(role);
        return rgb(token.$value);
      };
      expect(contrastBetween(colour("text"), colour("bg"))).toBeGreaterThanOrEqual(4.5);
      expect(contrastBetween(colour("text-muted"), colour("bg"))).toBeGreaterThanOrEqual(4.5);
      expect(contrastBetween(colour("border-strong"), colour("bg"))).toBeGreaterThanOrEqual(3);
    }
  });

  it("are written in the stylesheet as given, for the page, the system's dark scheme and print", () => {
    for (const scheme of ["light", "dark", "print"] as const) {
      for (const value of Object.values(GUIDE_CHROME[scheme])) {
        expect(GUIDE_STYLE).toContain(value);
      }
    }
    expect(GUIDE_STYLE).toContain("@media (prefers-color-scheme: dark)");
    expect(GUIDE_STYLE).toContain("@media print {");
    expect(GUIDE_STYLE.indexOf("@media print {")).toBeGreaterThan(
      GUIDE_STYLE.indexOf("@media (prefers-color-scheme: dark)"),
    );
  });
});

describe("the logo and the mark in a brand guide", () => {
  it("are images of the sanitised SVG as a data address, on a light and a dark backing, never inlined", () => {
    const theme = themeFromFixture("harbour-lights");
    const html = emitBrandGuide(theme);
    const logo = logoImage(theme.kit.logo);
    const mark = logoImage(theme.kit.mark);
    if (logo === undefined || mark === undefined) throw new Error("expected both");
    expect(html.split(`<img src="${logo.url}"`).length - 1).toBe(2);
    expect(html.split(`<img src="${mark.url}"`).length - 1).toBe(2);
    expect(html.split("<img ").length - 1).toBe(4);
    expect(html).not.toContain("<svg");
  });

  it("are left out of a kit without them, whose name stands in for the logo", () => {
    const html = emitBrandGuide(themeFromFixture("acme"));
    expect(html).not.toContain("<img");
    expect(html.split('<span class="wordmark">Acme Rockets</span>').length - 1).toBe(2);
    expect(html).toContain("This kit has no logo");
    expect(html).toContain("This kit has no mark.");
  });

  it("draws every logo of the hostile corpus that the sanitiser cleans as an image, and none inline", () => {
    const corpus = new URL("./__fixtures__/hostile-svg/", import.meta.url);
    let drawn = 0;
    for (const file of readdirSync(corpus).filter((name) => name.endsWith(".svg"))) {
      const result = sanitiseSvgLogo(readFileSync(new URL(file, corpus), "utf8"));
      if (!result.ok) continue;
      const html = emitBrandGuide(generateBrandTheme(kitFrom({ logo: result.svg })));
      expect(html, file).toContain(`<img src="${logoImage(result.svg)?.url ?? "?"}"`);
      expect(html.toLowerCase(), file).not.toMatch(/<svg|<script|<foreignobject|<iframe/);
      drawn += 1;
    }
    expect(drawn).toBeGreaterThan(100);
  }, 120_000);
});

describe("the content of a brand guide", () => {
  const html = emitBrandGuide(themeFromFixture("acme"));

  it("has one h1, the brand's name, and its tagline", () => {
    expect(html.split("<h1").length - 1).toBe(1);
    expect(html).toContain('<h1 class="name">Acme Rockets</h1>');
    expect(html).toContain('<p class="tagline">Up, up &amp; away!</p>');
  });

  it("has a section for each part of the guide, in order", () => {
    const order = [
      "Logo and mark",
      "Colours",
      "Gradient",
      "Typography",
      "Corners",
      "Tone",
      "Do and do not",
      "Notes and adjustments",
    ].map((title) => html.indexOf(`>${title}</h2>`));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("lists every colour role in both schemes, with its value as text and each contrast pair", () => {
    const theme = themeFromFixture("acme");
    for (const scheme of ["light", "dark"] as const) {
      const token = theme.document[scheme].color.accent;
      if (typeof token !== "object") throw new Error("accent");
      expect(html).toContain(`<code dir="ltr">${token.$value}</code>`);
    }
    for (const scheme of ["light", "dark"] as const) {
      const panel = html.indexOf(`<div class="panel" data-theme="acme" data-scheme="${scheme}">`);
      const table = html.slice(panel, html.indexOf("</table>", panel));
      const values = [...table.matchAll(/<code dir="ltr">(#[0-9a-f]{6})<\/code>/g)].map(
        (match) => match[1],
      );
      const expected = SWATCH_GROUPS.flatMap((group) => group.roles).map((role) => {
        const token = theme.document[scheme].color[role];
        return typeof token === "object" ? token.$value : undefined;
      });
      expect(panel).toBeGreaterThan(0);
      expect(values).toEqual(expected);
    }
    expect(html).toContain("<caption>Light scheme colours</caption>");
    expect(html).toContain("<caption>Dark scheme colours</caption>");
    expect(html.split('<th scope="row">on-accent</th>').length - 1).toBe(2);
    expect(html).toMatch(/\d+(\.\d+)?:1 on accent <span class="verdict">passes 4\.5:1<\/span>/);
  });

  it("names the font pairing and each face's families as text", () => {
    expect(html).toContain("Geometric sans over system sans");
    expect(html).toContain(
      `<code dir="ltr">Avenir Next, Avenir, Century Gothic, Futura, Segoe UI, system-ui, sans-serif</code>`,
    );
  });

  it("writes every label given in place of the default, and a default for every other", () => {
    const translated = emitBrandGuide(themeFromFixture("acme"), {
      lang: "fr",
      labels: { logoHeading: "Logo et symbole" },
      swatchLabels: { groupPage: "Page web" },
      fileLabels: { title: "Charte de {name}" },
    });
    expect(translated).toContain('<html lang="fr" dir="ltr">');
    expect(translated).toContain(">Logo et symbole</h2>");
    expect(translated).toContain("Page web");
    expect(translated).toContain("<title>Charte de Acme Rockets</title>");
    expect(translated).toContain(">Colours</h2>");
  });

  it("ignores a label that is not a string, and an option that is not an object", () => {
    const odd = emitBrandGuide(themeFromFixture("acme"), {
      labels: { logoHeading: 42 as unknown as string },
      swatchLabels: null as never,
    });
    expect(odd).toBe(html);
  });
});

describe("the direction of a brand guide", () => {
  it.each([
    ["ar", "rtl"],
    ["he", "rtl"],
    ["fa-IR", "rtl"],
    ["en", "ltr"],
    ["ar-Latn", "ltr"],
  ])("writes a guide in %s with the direction %s", (lang, dir) => {
    expect(emitBrandGuide(themeFromFixture("acme"), { lang })).toContain(
      `<html lang="${lang}" dir="${dir}">`,
    );
  });

  it("keeps every colour value and font family left to right, whatever the guide's direction", () => {
    const html = emitBrandGuide(themeFromFixture("harbour-lights"), { lang: "ar" });
    expect(html.split("<code").length - 1).toBeGreaterThan(50);
    expect(html.split("<code").length).toBe(html.split('<code dir="ltr">').length);
  });

  it("sets its rules in logical directions, so a right-to-left guide mirrors them", () => {
    const style = styleOf(emitBrandGuide(themeFromFixture("acme")));
    expect(style).not.toMatch(/\b(?:left|right)\b|-(?:left|right)\b/);
    // A shorthand with more than one value of padding or margin names sides.
    expect(style).not.toMatch(/\b(?:padding|margin):\s*\S+\s+\S+\s+\S+\s+\S+\s*;/);
  });
});

describe("how a brand guide reads its options", () => {
  const theme = themeFromFixture("acme");
  const plain = emitBrandGuide(theme);

  it("fills only the placeholders a label has values for, never one an object inherits", () => {
    const filled = emitBrandGuide(theme, {
      fileLabels: { title: "{constructor} {toString} {__proto__} {name}" },
    });
    expect(filled).toContain("<title>{constructor} {toString} {__proto__} Acme Rockets</title>");
  });

  it("reads no option and no label an object inherits", () => {
    const inherited = Object.create({
      lang: "fr",
      fileLabels: { about: "inherited option" },
    }) as BrandGuideOptions;
    expect(emitBrandGuide(theme, inherited)).toBe(plain);
    const labels = Object.create({ about: "inherited label" }) as Partial<BrandGuideFileLabels>;
    expect(emitBrandGuide(theme, { fileLabels: labels })).toBe(plain);
  });

  it("reads each option and each label once", () => {
    const reads: string[] = [];
    const fileLabels = {
      get about() {
        reads.push("about");
        return "The guide";
      },
    };
    const options = {
      get lang() {
        reads.push("lang");
        return "en";
      },
      get fileLabels() {
        reads.push("fileLabels");
        return fileLabels;
      },
    };
    const html = emitBrandGuide(theme, options);
    expect(reads.sort()).toEqual(["about", "fileLabels", "lang"]);
    expect(html).toContain('<p class="about">The guide</p>');
  });

  it.each(["labels", "swatchLabels", "fileLabels"] as const)(
    "takes a %s word of up to 10,000 characters, and refuses a longer one by its name",
    (kind) => {
      const key = {
        labels: "logoHeading",
        swatchLabels: "groupPage",
        fileLabels: "about",
      }[kind];
      expect(() => emitBrandGuide(theme, { [kind]: { [key]: "x".repeat(10_000) } })).not.toThrow();
      expect(() => emitBrandGuide(theme, { [kind]: { [key]: "x".repeat(10_001) } })).toThrow(
        new RangeError(`the guide's ${kind}.${key} is longer than 10,000 characters`),
      );
    },
  );
});

describe("what a brand guide refuses", () => {
  it("refuses a theme altered after it was generated, as the emitters do", () => {
    const theme = themeFromFixture("acme");
    const renamed = { ...theme, kit: { ...theme.kit, name: "</style><script>alert(1)</script>" } };
    expect(() => emitBrandGuide(renamed)).toThrow();
    const recoloured = {
      ...theme,
      document: { ...theme.document, light: theme.document.dark },
    };
    expect(() => emitBrandGuide(recoloured)).toThrow(/altered/);
  });

  it("refuses a kit with a font or colour that is not one of the kit's own", () => {
    const theme = themeFromFixture("acme");
    for (const kit of [
      { ...theme.kit, typography: "Comic Sans; } body { background: url(x)" },
      { ...theme.kit, colors: { primary: "red;}" } },
      { ...theme.kit, colors: { primary: [300, 0, 0] } },
      {
        ...theme.kit,
        logo: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      },
    ]) {
      expect(() => emitBrandGuide({ ...theme, kit } as unknown as BrandTheme)).toThrow();
    }
  });

  it("writes a language tag in its canonical form", () => {
    expect(emitBrandGuide(themeFromFixture("acme"), { lang: "EN-gb" })).toContain(
      '<html lang="en-GB" dir="ltr">',
    );
  });

  it("refuses a language that is not a language tag", () => {
    const theme = themeFromFixture("acme");
    for (const lang of ['en" onload="x', "", "en_GB", "x".repeat(40), "<script>", 42]) {
      expect(() => emitBrandGuide(theme, { lang: lang as string })).toThrow(/language/);
    }
  });
});
