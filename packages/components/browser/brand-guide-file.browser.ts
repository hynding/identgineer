import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  BRAND_GUIDE_FILE_LABELS,
  BRAND_GUIDELINES_LABELS,
  BRAND_SWATCHES_LABELS,
} from "@identgineer/brand/guide-model";
import { emitBrandGuide, type BrandGuideOptions } from "@identgineer/brand/guide";
import { generateBrandTheme, parseBrandKit, sanitiseSvgLogo } from "@identgineer/brand";
import type { Page } from "@playwright/test";
import { expectNoAxeViolations } from "./accessibility";
import { ACME_THEME, HARBOUR_THEME } from "./brand-page";
import { contrastRatio } from "./contrast";
import { expect, test } from "./fixtures";
import { setBrowserTextSize } from "./text-size";

// The guide file is opened the way its reader opens it: from disk, with nothing served around it.
// Each test watches everything the page could do beyond drawing itself: every request but the file
// and its own data URLs is recorded and refused, a dialog or a policy violation is recorded, and
// (through the fixtures) any console error or warning fails the test.

/** Texts a page could hand the export as its labels, each of which must stay text in the file. */
const HOSTILE = [
  "</style><script>alert(1)</script>",
  "</title><script>alert(1)</script>",
  "<script>alert(1)</script>",
  "<img src=x onerror=alert(1)>",
  `"'&<>`,
  "--><!--<!-- -->",
  "]]><![CDATA[x]]>",
  "line separator paragraph",
  "null\u0000byte",
  "bidi ‮evil‬ ⁦isolate⁩ ‏",
  "javascript:alert(1)",
  "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==",
  "\\3c script\\3e",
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

const HARBOUR_GUIDE = emitBrandGuide(HARBOUR_THEME);
const ACME_GUIDE = emitBrandGuide(ACME_THEME);
const GUIDES = [
  ["a kit with a logo and a mark", HARBOUR_GUIDE],
  ["a kit with neither", ACME_GUIDE],
] as const;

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

interface Watch {
  readonly requests: string[];
  readonly dialogs: string[];
  violations(): Promise<string[]>;
}

/** Watches what the page does from the start: requests, dialogs and policy violations. */
async function watch(page: Page): Promise<Watch> {
  const requests: string[] = [];
  const dialogs: string[] = [];
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.message());
    void dialog.dismiss();
  });
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    const protocol = new URL(url).protocol;
    if (protocol === "file:" || protocol === "data:") {
      if (protocol === "file:" && route.request().resourceType() !== "document") requests.push(url);
      await route.continue();
      return;
    }
    requests.push(url);
    await route.abort();
  });
  page.on("request", (request) => {
    const url = request.url();
    const protocol = new URL(url).protocol;
    if (protocol !== "file:" && protocol !== "data:" && !requests.includes(url)) requests.push(url);
  });
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __violations: string[] }).__violations = seen;
    document.addEventListener("securitypolicyviolation", (event) => {
      seen.push(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });
  return {
    requests,
    dialogs,
    violations: () =>
      page.evaluate(() => (window as unknown as { __violations: string[] }).__violations),
  };
}

/** The harbour kit as its owner wrote it, to be given each logo of the corpus in turn. */
const HARBOUR_FIELDS = JSON.parse(
  readFileSync(
    new URL("../../brand/src/__fixtures__/harbour-lights.kit.json", import.meta.url),
    "utf8",
  ),
) as Record<string, unknown>;

let written = 0;

/** Writes the guide to a file of the test's own and opens it from disk. */
async function openGuide(page: Page, html: string): Promise<void> {
  written += 1;
  const path = test.info().outputPath(`guide-${String(written)}.html`);
  writeFileSync(path, html, "utf8");
  await page.goto(pathToFileURL(path).href);
}

/** Whether the page holds a script, by element or by handler attribute, or ran one. */
function scripted(page: Page) {
  return page.evaluate(() => ({
    scripts: document.querySelectorAll("script").length,
    handlers: [...document.querySelectorAll("*")].flatMap((element) =>
      element.getAttributeNames().filter((name) => name.toLowerCase().startsWith("on")),
    ),
    ran: (window as unknown as { __pwned?: unknown }).__pwned !== undefined,
  }));
}

/** The elements of the page in order, each with its attributes, with no text. */
function skeleton(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll("*")].map(
      (element) =>
        `${element.localName} ${element
          .getAttributeNames()
          .map((name) => `${name}=${JSON.stringify(element.getAttribute(name))}`)
          .join(" ")}`,
    ),
  );
}

/** What is cut off or sticks out of the window: the page's own width and any element beyond it. */
function overflow(page: Page) {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const outside: string[] = [];
    const clipped: string[] = [];
    // What is hidden to the eye and kept for assistive technology is cut off on purpose.
    const hidden = (element: Element) => {
      for (let node: Element | null = element; node !== null; node = node.parentElement) {
        if (getComputedStyle(node).clipPath === "inset(50%)") return true;
      }
      return false;
    };
    for (const element of document.body.querySelectorAll("*")) {
      if (hidden(element)) continue;
      const box = element.getBoundingClientRect();
      if (box.width === 0 && box.height === 0) continue;
      const name = `${element.localName}.${element.getAttribute("class") ?? ""}`;
      if (box.left < -0.5 || box.right > width + 0.5) outside.push(`${name} ${String(box.right)}`);
      const style = getComputedStyle(element);
      const hides = style.overflowX !== "visible" || style.overflowY !== "visible";
      if (hides && element.scrollWidth > element.clientWidth + 1) clipped.push(name);
    }
    return {
      scrollWidth: document.documentElement.scrollWidth,
      width,
      outside: outside.slice(0, 5),
      clipped: clipped.slice(0, 5),
    };
  });
}

/**
 * The words of the headings, the colour tables' roles and the values that are split across two
 * lines. A narrow window stacks the colour tables' cells, so a role or a value has the width of its
 * panel and not a third of it, and the headings are small enough to hold a word of a brand's name.
 * A word here runs to a space or a hyphen, the places a line may break without splitting it.
 */
function brokenWords(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const broken: string[] = [];
    for (const element of document.querySelectorAll("h1, h2, h3, caption, tbody th, code")) {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        for (const match of (node.textContent ?? "").matchAll(/[^\s-]+-?/g)) {
          const range = document.createRange();
          range.setStart(node, match.index);
          range.setEnd(node, match.index + match[0].length);
          const lines = new Set(
            [...range.getClientRects()]
              .filter((rect) => rect.width > 0)
              .map((rect) => Math.round(rect.top)),
          );
          if (lines.size > 1) broken.push(`${element.localName}: ${match[0]}`);
        }
      }
    }
    return [...new Set(broken)];
  });
}

const expectNoOverflow = async (page: Page) => {
  const found = await overflow(page);
  expect(found.outside).toEqual([]);
  expect(found.clipped).toEqual([]);
  expect(found.scrollWidth).toBeLessThanOrEqual(found.width);
};

/** The computed colours of the guide's own page, heading and quiet text. */
function chromeColours(page: Page) {
  return page.evaluate(() => {
    const colour = (selector: string, property: "color" | "backgroundColor") => {
      const element = document.querySelector(selector);
      return element === null ? "" : getComputedStyle(element)[property];
    };
    return {
      page: colour("html", "backgroundColor"),
      heading: colour("h1", "color"),
      quiet: colour(".about", "color"),
      panel: colour('.panel[data-scheme="dark"]', "backgroundColor"),
    };
  });
}

const rgb = (hex: string) => {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgb(${String(value >> 16)}, ${String((value >> 8) & 255)}, ${String(value & 255)})`;
};

test.describe("the brand guide file, opened from disk", () => {
  for (const [kind, html] of GUIDES) {
    test(`makes no request and runs nothing, for ${kind}`, async ({ page }) => {
      const watched = await watch(page);
      await openGuide(page, html);
      await page.waitForLoadState("load");
      expect(watched.requests).toEqual([]);
      expect(watched.dialogs).toEqual([]);
      expect(await watched.violations()).toEqual([]);
      expect(await scripted(page)).toEqual({ scripts: 0, handlers: [], ran: false });
    });

    for (const scheme of ["light", "dark"] as const) {
      test(`reads in the ${scheme} scheme, its own colours at AA and axe content, for ${kind}`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await openGuide(page, html);
        const colours = await chromeColours(page);
        expect(colours.page).toBe(rgb(scheme === "dark" ? "#141416" : "#ffffff"));
        expect(contrastRatio(colours.heading, colours.page)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(colours.quiet, colours.page)).toBeGreaterThanOrEqual(4.5);
        await expectNoAxeViolations(page);
      });
    }

    test(`draws each scheme's panel in that scheme's colours, whatever the reader's, for ${kind}`, async ({
      page,
    }) => {
      const panels: string[] = [];
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await openGuide(page, html);
        panels.push((await chromeColours(page)).panel);
      }
      expect(panels[0]).toBe(panels[1]);
      expect(panels[0]).not.toBe("rgba(0, 0, 0, 0)");
    });

    for (const [paper, width] of [
      // The width inside the guide's page margins of 14 mm a side, in CSS pixels.
      ["A4", Math.floor(((210 - 28) * 96) / 25.4)],
      ["Letter", Math.floor(8.5 * 96 - (28 * 96) / 25.4)],
    ] as const) {
      test(`prints on white within the width of ${paper} paper, for ${kind}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 1000 });
        await page.emulateMedia({ media: "print", colorScheme: "dark" });
        await openGuide(page, html);
        const colours = await chromeColours(page);
        expect(colours.page).toBe(rgb("#ffffff"));
        expect(colours.heading).toBe(rgb("#000000"));
        await expectNoOverflow(page);
        // On paper each scheme's colour table takes the full width, so its columns are not halved.
        const widths = await page.evaluate(() => ({
          main: document.querySelector("main")?.getBoundingClientRect().width ?? 0,
          panels: [...document.querySelectorAll("#colours .panel")].map(
            (panel) => panel.getBoundingClientRect().width,
          ),
        }));
        expect(widths.panels).toHaveLength(2);
        // A table's caption and head, and a group's heading, stay on the page of their first rows.
        const breaks = await page.evaluate(() =>
          [...document.querySelectorAll("#colours caption, #colours thead, #colours .group")].map(
            (element) => getComputedStyle(element).breakAfter,
          ),
        );
        expect(new Set(breaks)).toEqual(new Set(["avoid"]));
        for (const panel of widths.panels) expect(panel).toBeCloseTo(widths.main, 0);
        const pdf = await page.pdf({ format: paper, printBackground: true });
        const pages = pdf.toString("latin1").match(/\/Type\s*\/Page\b/g) ?? [];
        expect(pages.length).toBeGreaterThan(0);
        expect(pages.length).toBeLessThanOrEqual(12);
      });
    }

    test(`cuts nothing off at 320 CSS pixels with the browser's text at 200%, for ${kind}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      await openGuide(page, html);
      await setBrowserTextSize(page, 200);
      await expect
        .poll(() =>
          page.evaluate(() =>
            Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
          ),
        )
        .toBe(32);
      await expectNoOverflow(page);
      expect(await brokenWords(page)).toEqual([]);
    });
  }

  test("draws the logo and the mark from their data URLs", async ({ page }) => {
    await openGuide(page, HARBOUR_GUIDE);
    const images = await page.evaluate(() =>
      [...document.images].map((image) => ({
        drawn: image.complete && image.naturalWidth > 0,
        scheme: image.closest("[data-scheme]")?.getAttribute("data-scheme") ?? "",
      })),
    );
    expect(images).toHaveLength(4);
    expect(images.every((image) => image.drawn)).toBe(true);
  });
});

/** How a right-to-left guide lays out its parts: by the side each starts on and its direction. */
function layoutOf(page: Page) {
  return page.evaluate(() => {
    const startsRight = (selector: string) =>
      [...document.querySelectorAll(selector)].map((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const text = range.getBoundingClientRect();
        const box = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        const end = box.right - Number.parseFloat(style.paddingRight);
        return Math.abs(text.right - end) <= 1;
      });
    return {
      dir: document.documentElement.dir,
      headings: startsRight("h1, h2, h3"),
      items: startsRight(".rules li, #notes li"),
      codes: [...document.querySelectorAll("code")].map((element) => {
        const style = getComputedStyle(element);
        return `${style.direction} ${style.unicodeBidi}`;
      }),
    };
  });
}

test.describe("the brand guide file in a right-to-left language", () => {
  for (const lang of ["ar", "he"] as const) {
    test(`starts its headings and lists on the right in ${lang}, with its values left to right and isolated`, async ({
      page,
    }) => {
      await openGuide(page, emitBrandGuide(HARBOUR_THEME, { lang }));
      const layout = await layoutOf(page);
      expect(layout.dir).toBe("rtl");
      expect(layout.headings.length).toBeGreaterThan(8);
      expect(layout.headings.every(Boolean)).toBe(true);
      expect(layout.items.length).toBeGreaterThan(5);
      expect(layout.items.every(Boolean)).toBe(true);
      expect(new Set(layout.codes)).toEqual(new Set(["ltr isolate"]));
      await expectNoAxeViolations(page);
    });
  }

  test("cuts nothing off at 320 CSS pixels with the browser's text at 200%, in Arabic", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await openGuide(page, emitBrandGuide(HARBOUR_THEME, { lang: "ar" }));
    await setBrowserTextSize(page, 200);
    await expectNoOverflow(page);
  });
});

test.describe("the brand guide file in forced colours", () => {
  /** The colours of what shows a brand colour, a gradient or a corner. */
  function swatches(page: Page) {
    return page.evaluate(() =>
      [...document.querySelectorAll(".chip, .gradient-bar, .corner-shape")].map((element) => {
        const style = getComputedStyle(element);
        return {
          name: element.getAttribute("class") ?? "",
          background: style.backgroundColor,
          image: style.backgroundImage,
          adjust: style.forcedColorAdjust,
          border: style.borderTopColor,
        };
      }),
    );
  }

  test("keeps every swatch, the gradient and the corner shapes in the brand's colours, outlined in the system's text colour", async ({
    page,
  }) => {
    await openGuide(page, HARBOUR_GUIDE);
    const ordinary = await swatches(page);
    await page.emulateMedia({ forcedColors: "active" });
    const forced = await swatches(page);
    const text = await page.evaluate(() => {
      const probe = document.createElement("span");
      probe.style.color = "CanvasText";
      document.body.append(probe);
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    });
    expect(forced.length).toBeGreaterThan(60);
    expect(forced.map(({ name, background, image }) => ({ name, background, image }))).toEqual(
      ordinary.map(({ name, background, image }) => ({ name, background, image })),
    );
    expect(new Set(forced.map((swatch) => swatch.adjust))).toEqual(new Set(["none"]));
    expect(new Set(forced.map((swatch) => swatch.border))).toEqual(new Set([text]));
    // No axe run here: under emulated forced colours its contrast rule reads the authored text
    // colour against the forced background, which the browser does not draw.
  });
});

test.describe("the brand guide file's tables and exhibits in a narrow window", () => {
  for (const [width, size] of [
    [1000, 100],
    [320, 200],
  ] as const) {
    test(`keeps every column header for assistive technology at ${String(width)} CSS pixels with text at ${String(size)}%`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await openGuide(page, HARBOUR_GUIDE);
      if (size !== 100) await setBrowserTextSize(page, size);
      await expect(page.getByRole("columnheader")).toHaveCount(6);
      await expect(page.getByRole("rowheader").first()).toBeVisible();
      const snapshot = await page.locator("#colours table").first().ariaSnapshot();
      expect(snapshot).toContain('columnheader "Value"');
      expect(snapshot).toMatch(/rowheader "bg"/);
    });
  }

  for (const width of [320, 560, 760, 1000]) {
    test(`gives every logo exhibit the same width at ${String(width)} CSS pixels`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await openGuide(page, HARBOUR_GUIDE);
      const widths = await page.evaluate(() =>
        [...document.querySelectorAll(".exhibit")].map((exhibit) =>
          Math.round(exhibit.getBoundingClientRect().width),
        ),
      );
      expect(widths).toHaveLength(4);
      expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);
    });
  }
});

test.describe("the brand guide file with hostile words", () => {
  test("keeps every hostile label text: the same elements as with the plain words, no request and nothing run", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const watched = await watch(page);
    await openGuide(page, HARBOUR_GUIDE);
    const plain = await skeleton(page);
    for (const value of HOSTILE) {
      await openGuide(page, emitBrandGuide(HARBOUR_THEME, everyLabel(value)));
      const label = JSON.stringify(value).slice(0, 60);
      expect(await skeleton(page), label).toEqual(plain);
      expect(await page.title(), label).toBe(
        // A title's text is read with its white space collapsed.
        asWritten(value)
          .replaceAll(/[\t\n\f\r ]+/g, " ")
          .trim(),
      );
      expect(await scripted(page), label).toEqual({ scripts: 0, handlers: [], ran: false });
      expect(await watched.violations(), label).toEqual([]);
    }
    expect(watched.requests).toEqual([]);
    expect(watched.dialogs).toEqual([]);
  });

  test("cuts nothing off at 320 CSS pixels with 200% text, with the longest hostile label", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await openGuide(page, emitBrandGuide(HARBOUR_THEME, everyLabel("x".repeat(2_000))));
    await setBrowserTextSize(page, 200);
    await expectNoOverflow(page);
  });

  test("draws each logo of the hostile corpus the sanitiser cleans as an image, and makes no request", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const watched = await watch(page);
    const corpus = new URL("../../brand/src/__fixtures__/hostile-svg/", import.meta.url);
    let drawn = 0;
    for (const file of readdirSync(corpus).filter((name) => name.endsWith(".svg"))) {
      const result = sanitiseSvgLogo(readFileSync(new URL(file, corpus), "utf8"));
      if (!result.ok) continue;
      const kit = parseBrandKit({ ...HARBOUR_FIELDS, logo: result.svg, mark: result.svg });
      if (!kit.ok) continue;
      await openGuide(page, emitBrandGuide(generateBrandTheme(kit.kit)));
      expect(await scripted(page), file).toEqual({ scripts: 0, handlers: [], ran: false });
      expect(
        await page.evaluate(() => document.querySelectorAll("svg, iframe, object, embed").length),
        file,
      ).toBe(0);
      expect(await watched.violations(), file).toEqual([]);
      drawn += 1;
    }
    expect(drawn).toBeGreaterThan(100);
    expect(watched.requests).toEqual([]);
    expect(watched.dialogs).toEqual([]);
  });
});
