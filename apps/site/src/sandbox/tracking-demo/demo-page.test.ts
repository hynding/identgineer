import { afterEach, describe, expect, it, vi } from "vitest";
import { DEMO_PAGE_URL, browserHidden, browserSignals, createDemoPage } from "./demo-page.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const hiddenNever = () => () => undefined;

describe("the demo's page environment", () => {
  it("is a page of a shop of its own, with no referrer, and not the address the visitor is at", () => {
    const page = createDemoPage({ signals: () => ({}), hidden: hiddenNever });
    expect([page.location(), page.referrer()]).toEqual([DEMO_PAGE_URL, ""]);
    expect(new URL(DEMO_PAGE_URL).pathname).toBe("/shop/");
  });

  it("says what the browser says of the visitor's wishes, and what the demo says of its network", () => {
    const page = createDemoPage({
      signals: () => ({ globalPrivacyControl: true, doNotTrack: "1" }),
      hidden: hiddenNever,
    });
    expect(page.signals()).toEqual({ globalPrivacyControl: true, doNotTrack: "1", onLine: true });
    page.setOnline(false);
    expect(page.signals()).toEqual({ globalPrivacyControl: true, doNotTrack: "1", onLine: false });
  });

  it("reads the browser's signals afresh at each use, so a change of setting is seen", () => {
    const setting: { gpc: boolean | undefined } = { gpc: undefined };
    const page = createDemoPage({
      signals: () => ({ globalPrivacyControl: setting.gpc }),
      hidden: hiddenNever,
    });
    expect(page.signals().globalPrivacyControl).toBeUndefined();
    setting.gpc = true;
    expect(page.signals().globalPrivacyControl).toBe(true);
  });

  it("tells its listeners when the network returns, and only then, once for each return", () => {
    const page = createDemoPage({ signals: () => ({}), hidden: hiddenNever });
    let returns = 0;
    const stop = page.onOnline(() => {
      returns += 1;
    });
    page.setOnline(true);
    page.setOnline(false);
    page.setOnline(false);
    expect(returns).toBe(0);
    page.setOnline(true);
    page.setOnline(true);
    expect(returns).toBe(1);
    stop();
    page.setOnline(false);
    page.setOnline(true);
    expect(returns).toBe(1);
  });

  it("is online until it is told otherwise", () => {
    expect(createDemoPage({ signals: () => ({}), hidden: hiddenNever }).isOnline()).toBe(true);
  });

  it("hands the browser's hiding of the page to the tracker, and the unsubscribe back", () => {
    const listeners = new Set<() => void>();
    const page = createDemoPage({
      signals: () => ({}),
      hidden: (listener) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    });
    let hidden = 0;
    const stop = page.onHidden(() => {
      hidden += 1;
    });
    for (const listener of listeners) listener();
    expect(hidden).toBe(1);
    stop();
    expect(listeners.size).toBe(0);
  });

  it("has no navigation and no storage of other tabs to follow, and says so by never calling", () => {
    const page = createDemoPage({ signals: () => ({}), hidden: hiddenNever });
    let called = 0;
    const stops = [
      page.onNavigate(() => {
        called += 1;
      }),
      page.onStorage("any", () => {
        called += 1;
      }),
    ];
    page.setOnline(false);
    page.setOnline(true);
    for (const stop of stops) stop();
    expect(called).toBe(0);
  });
});

describe("the browser's signals", () => {
  it("are the Global Privacy Control and Do Not Track of the navigator, and nothing it does not have", () => {
    const navigatorLike = { globalPrivacyControl: true, doNotTrack: "1", onLine: false };
    expect(browserSignals(navigatorLike)).toEqual({
      globalPrivacyControl: true,
      doNotTrack: "1",
    });
    expect(browserSignals({})).toEqual({});
    expect(browserSignals(undefined)).toEqual({});
  });

  it.each([
    ["the navigator's msDoNotTrack", { doNotTrack: "0", msDoNotTrack: "1" }, {}],
    ["the window's doNotTrack", { doNotTrack: "unspecified" }, { doNotTrack: "1" }],
    ["the window's doNotTrack, with none on the navigator", {}, { doNotTrack: "1" }],
  ])("count %s, as the tracker's own page does", (_where, navigatorLike, windowLike) => {
    expect(browserSignals(navigatorLike, windowLike)).toEqual({ doNotTrack: "1" });
  });

  it('keep the navigator\'s Do Not Track when no other place says "1"', () => {
    expect(browserSignals({ doNotTrack: "0", msDoNotTrack: "0" }, { doNotTrack: "0" })).toEqual({
      doNotTrack: "0",
    });
    vi.stubGlobal("navigator", undefined);
    expect(browserSignals(undefined, { doNotTrack: "1" })).toEqual({});
  });

  it("survive a window that throws when it is read", () => {
    const windowLike = {
      get doNotTrack(): string {
        throw new Error("blocked");
      },
    };
    expect(browserSignals({ globalPrivacyControl: true }, windowLike)).toEqual({
      globalPrivacyControl: true,
    });
  });

  it("are read from the navigator of the page, when none is given", () => {
    vi.stubGlobal("navigator", { globalPrivacyControl: true });
    expect(browserSignals()).toEqual({ globalPrivacyControl: true });
  });

  it("survive a navigator that throws when it is read", () => {
    const navigator = {
      get globalPrivacyControl(): boolean {
        throw new Error("blocked");
      },
    };
    expect(browserSignals(navigator)).toEqual({});
  });
});

describe("the browser's hiding of the page", () => {
  const target = () => {
    const listeners = new Map<string, Set<() => void>>();
    return {
      listeners,
      addEventListener: (type: string, listener: () => void) => {
        listeners.set(type, (listeners.get(type) ?? new Set()).add(listener));
      },
      removeEventListener: (type: string, listener: () => void) => {
        listeners.get(type)?.delete(listener);
      },
      emit: (type: string) => {
        for (const listener of listeners.get(type) ?? []) listener();
      },
    };
  };

  it("is the page's pagehide, and a visibility change only when it made the page hidden", () => {
    const win = target();
    const documentEvents = target();
    const doc = {
      addEventListener: documentEvents.addEventListener,
      removeEventListener: documentEvents.removeEventListener,
      visibilityState: "visible",
    };
    let hidden = 0;
    const stop = browserHidden(
      win,
      doc,
    )(() => {
      hidden += 1;
    });
    documentEvents.emit("visibilitychange");
    expect(hidden).toBe(0);
    doc.visibilityState = "hidden";
    documentEvents.emit("visibilitychange");
    win.emit("pagehide");
    expect(hidden).toBe(2);
    stop();
    documentEvents.emit("visibilitychange");
    win.emit("pagehide");
    expect(hidden).toBe(2);
    expect(
      [win, documentEvents].flatMap((events) =>
        [...events.listeners.values()].map((set) => set.size),
      ),
    ).toEqual([0, 0]);
  });
});
