import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SCROLL_PADDING_RULES,
  pinInset,
  releaseScrollPadding,
  reserveScrollPadding,
} from "./scroll-padding";

class FakeSheet {
  text = "";
  replaceSync(text: string): void {
    this.text = text;
  }
}

function fakeDocument() {
  return { adoptedStyleSheets: [] as FakeSheet[] };
}

const asDocument = (fake: ReturnType<typeof fakeDocument>) => fake as unknown as Document;

beforeEach(() => {
  vi.stubGlobal("CSSStyleSheet", FakeSheet);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("reserveScrollPadding", () => {
  it("pads the top of what the page scrolls by the layout's pinned chrome", () => {
    const document = fakeDocument();
    reserveScrollPadding(asDocument(document));
    expect(document.adoptedStyleSheets).toHaveLength(1);
    expect(document.adoptedStyleSheets[0]?.text).toBe(SCROLL_PADDING_RULES);
    expect(SCROLL_PADDING_RULES).toContain(
      ":root { scroll-padding-block-start: var(--idg-layout-pinned-inset, var(--idg-layout-sticky-inset)); }",
    );
    expect(SCROLL_PADDING_RULES.split("\n")[0]).not.toContain(":has(");
    // The bar's own controls opt out through a property that components carry into their shadow roots.
    expect(SCROLL_PADDING_RULES).toContain(
      "--_idg-chrome-scroll-margin: calc(-1 * var(--idg-layout-pinned-inset, var(--idg-layout-sticky-inset)))",
    );
    expect(SCROLL_PADDING_RULES).toContain(
      "scroll-margin-block-start: var(--_idg-chrome-scroll-margin, 0px)",
    );
    releaseScrollPadding(asDocument(document));
    expect(document.adoptedStyleSheets).toHaveLength(0);
  });

  it("drops the root padding only while text entry in the bar has focus", () => {
    // Chrome's reveal of an editable element ignores scroll-margin and uses the root padding.
    const rule = SCROLL_PADDING_RULES.split("\n").find((line) => line.includes(":focus"));
    expect(rule).toBeDefined();
    expect(rule).toMatch(/^:root:has\(/);
    expect(rule).toContain("idg-layout:not([embedded]) > :is([slot=");
    expect(rule).toContain("input:not([type=checkbox]");
    expect(rule).toContain("textarea");
    expect(rule).toContain("[contenteditable]:not([contenteditable=false])");
    expect(rule).toContain("idg-input");
    expect(rule).toContain("idg-textarea");
    expect(rule).toContain(":focus-within");
    expect(rule).toContain("{ scroll-padding-block-start: 0; }");
  });

  it("adopts one sheet however many shells hold it, and drops it with the last", () => {
    const document = fakeDocument();
    reserveScrollPadding(asDocument(document));
    reserveScrollPadding(asDocument(document));
    expect(document.adoptedStyleSheets).toHaveLength(1);
    releaseScrollPadding(asDocument(document));
    expect(document.adoptedStyleSheets).toHaveLength(1);
    releaseScrollPadding(asDocument(document));
    expect(document.adoptedStyleSheets).toHaveLength(0);
  });

  it("keeps the sheets the page already adopted", () => {
    const document = fakeDocument();
    const other = new FakeSheet();
    document.adoptedStyleSheets.push(other);
    reserveScrollPadding(asDocument(document));
    releaseScrollPadding(asDocument(document));
    expect(document.adoptedStyleSheets).toEqual([other]);
  });

  it("ignores a release that was never reserved", () => {
    const document = fakeDocument();
    releaseScrollPadding(asDocument(document));
    expect(document.adoptedStyleSheets).toHaveLength(0);
  });

  it("does nothing where constructable stylesheets do not exist", () => {
    vi.unstubAllGlobals();
    vi.stubGlobal("CSSStyleSheet", undefined);
    const document = fakeDocument();
    reserveScrollPadding(asDocument(document));
    expect(document.adoptedStyleSheets).toHaveLength(0);
    releaseScrollPadding(asDocument(document));
  });
});

describe("pinInset", () => {
  const publishedBy = (document: ReturnType<typeof fakeDocument>) =>
    document.adoptedStyleSheets
      .map((sheet) => sheet.text)
      .filter((text) => text.includes("pinned"));

  it("publishes the measured size of the pinned bar, and takes it back when nothing is pinned", () => {
    const document = fakeDocument();
    const shell = {};
    pinInset(asDocument(document), shell, 242.125);
    expect(publishedBy(document)).toEqual([":root { --idg-layout-pinned-inset: 242.13px; }"]);
    pinInset(asDocument(document), shell, 65);
    expect(publishedBy(document)).toEqual([":root { --idg-layout-pinned-inset: 65px; }"]);
    pinInset(asDocument(document), shell, undefined);
    expect(document.adoptedStyleSheets).toHaveLength(0);
  });

  it("keeps the tallest of the bars of the shells on the page", () => {
    const document = fakeDocument();
    const first = {};
    const second = {};
    pinInset(asDocument(document), first, 65);
    pinInset(asDocument(document), second, 120);
    expect(publishedBy(document)).toEqual([":root { --idg-layout-pinned-inset: 120px; }"]);
    pinInset(asDocument(document), second, undefined);
    expect(publishedBy(document)).toEqual([":root { --idg-layout-pinned-inset: 65px; }"]);
    pinInset(asDocument(document), first, undefined);
    expect(document.adoptedStyleSheets).toHaveLength(0);
  });

  it("does nothing where constructable stylesheets do not exist", () => {
    vi.unstubAllGlobals();
    vi.stubGlobal("CSSStyleSheet", undefined);
    const document = fakeDocument();
    pinInset(asDocument(document), {}, 65);
    expect(document.adoptedStyleSheets).toHaveLength(0);
  });
});
