import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SCROLL_PADDING_RULES,
  pinInset,
  releaseScrollPadding,
  reserveScrollPadding,
  revealAddressTarget,
} from "./scroll-padding";

class FakeSheet {
  text = "";
  replaceSync(text: string): void {
    this.text = text;
  }
}

interface FakeTarget {
  top: number;
  margin: number;
  scrollIntoView: ReturnType<typeof vi.fn>;
  getBoundingClientRect: () => { top: number };
}

function fakeTarget(top: number, margin: number): FakeTarget {
  return { top, margin, scrollIntoView: vi.fn(), getBoundingClientRect: () => ({ top }) };
}

function fakeDocument(hash = "", target?: FakeTarget) {
  return {
    adoptedStyleSheets: [] as FakeSheet[],
    location: { hash },
    documentElement: { padding: 64 },
    querySelector: (selector: string) => (selector === ":target" ? (target ?? null) : null),
  };
}

const asDocument = (fake: ReturnType<typeof fakeDocument>) => fake as unknown as Document;

beforeEach(() => {
  vi.stubGlobal("CSSStyleSheet", FakeSheet);
  vi.stubGlobal("getComputedStyle", (element: FakeTarget | { padding: number }) =>
    "margin" in element
      ? { scrollMarginTop: `${String(element.margin)}px` }
      : { scrollPaddingTop: `${String(element.padding)}px` },
  );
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

describe("pinInset and the section the address names", () => {
  // What is published is module state, so each test takes back what it published.
  const owners: { document: Document; owner: object }[] = [];
  const pin = (document: ReturnType<typeof fakeDocument>, owner: object, size: number) => {
    owners.push({ document: asDocument(document), owner });
    pinInset(asDocument(document), owner, size);
  };
  afterEach(() => {
    for (const { document, owner } of owners.splice(0)) pinInset(document, owner, undefined);
  });

  it("brings the section back into view when the first bar is measured and the page is where the address left it", () => {
    const target = fakeTarget(91, 91);
    const document = fakeDocument("#section", target);
    const shell = {};
    pin(document, shell, 125);
    expect(target.scrollIntoView).toHaveBeenCalledExactlyOnceWith({
      block: "start",
      behavior: "instant",
    });
    pin(document, shell, 140);
    expect(target.scrollIntoView, "only for the first bar").toHaveBeenCalledOnce();
  });

  it("also takes the room the token's padding gave as where the address left it", () => {
    const target = fakeTarget(64 + 20, 20);
    pin(fakeDocument("#section", target), {}, 125);
    expect(target.scrollIntoView).toHaveBeenCalledOnce();
  });

  it("leaves a section that a bar of one row, measured a pixel or so off the token, does not cover", () => {
    // The token gave 64px of room and the bar of one row is drawn 65px tall: scrolling again
    // would move the page by that pixel as the page hydrates, with the section in view all along.
    const target = fakeTarget(64 + 27, 27);
    pin(fakeDocument("#section", target), {}, 65);
    expect(target.scrollIntoView).not.toHaveBeenCalled();
  });

  it("leaves a visitor who has scrolled since where they are", () => {
    const target = fakeTarget(300, 91);
    pin(fakeDocument("#section", target), {}, 125);
    expect(target.scrollIntoView).not.toHaveBeenCalled();
  });

  it("does nothing for an address that names no section", () => {
    const target = fakeTarget(91, 91);
    pin(fakeDocument("", target), {}, 125);
    expect(target.scrollIntoView).not.toHaveBeenCalled();
  });

  it("does nothing when the address names nothing on the page", () => {
    expect(() => {
      pin(fakeDocument("#missing"), {}, 125);
    }).not.toThrow();
  });
});

describe("revealAddressTarget", () => {
  function opened(options: { hash?: string; scrollY?: number; type?: string; held?: boolean }) {
    const target = fakeTarget(2400, 0);
    const document = {
      ...fakeDocument(options.hash ?? "#section", target),
      defaultView: {
        scrollY: options.scrollY ?? 0,
        performance: {
          getEntriesByType: (kind: string) =>
            kind === "navigation" ? [{ type: options.type ?? "navigate" }] : [],
        },
      },
    };
    const host = { contains: (node: unknown) => (options.held ?? true) && node === target };
    revealAddressTarget(asDocument(document), host as unknown as Element);
    return target.scrollIntoView;
  }

  it("brings the section a shell holds into view when the page is still at the top it opened at", () => {
    expect(opened({})).toHaveBeenCalledWith({ block: "start", behavior: "instant" });
  });

  it("leaves a page the browser has placed, or the visitor has scrolled", () => {
    expect(opened({ scrollY: 300 })).not.toHaveBeenCalled();
  });

  it("leaves a page reloaded or returned to where the browser put it back", () => {
    expect(opened({ type: "reload" })).not.toHaveBeenCalled();
    expect(opened({ type: "back_forward" })).not.toHaveBeenCalled();
  });

  it("leaves a section another shell holds to that shell", () => {
    expect(opened({ held: false })).not.toHaveBeenCalled();
  });

  it("does nothing for an address that names no section", () => {
    expect(opened({ hash: "" })).not.toHaveBeenCalled();
  });
});
