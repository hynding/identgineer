import type { NavigatorSignals, PageEnvironment, Unsubscribe } from "@identgineer/tracking";

/**
 * The address the demo's tracker records paths of. It is a page of a shop of the demo's own: the
 * visitor's real address, which may carry anything, is never read.
 */
export const DEMO_PAGE_URL = "https://shop.demo.example/shop/";

const NOTHING: Unsubscribe = () => undefined;

export interface DemoPage extends PageEnvironment {
  /** The demo's own network: false holds delivery until it is true again, which wakes the tracker. */
  readonly setOnline: (online: boolean) => void;
  readonly isOnline: () => boolean;
}

export interface DemoPageOptions {
  /** What the browser says of the visitor's wishes, read at each use. */
  readonly signals: () => NavigatorSignals;
  /** The page being hidden or unloaded, which makes the tracker send what it holds by beacon. */
  readonly hidden: (listener: () => void) => Unsubscribe;
}

/**
 * The page the demo's tracker reads and listens to. It has an address of its own and no referrer,
 * follows no navigation and no other tab's storage (there is none to follow), and reports the
 * network as the visitor has set it in the demo, never the browser's own `online` event. What the
 * browser says of the visitor's wishes (Global Privacy Control, Do Not Track) and the hiding of
 * the page are the real ones, so the demo shows what the tracker does under them.
 */
export const createDemoPage = (options: DemoPageOptions): DemoPage => {
  let online = true;
  const returned = new Set<() => void>();
  return {
    location: () => DEMO_PAGE_URL,
    referrer: () => "",
    signals: () => ({ ...options.signals(), onLine: online }),
    onHidden: options.hidden,
    onOnline: (listener) => {
      returned.add(listener);
      return () => {
        returned.delete(listener);
      };
    },
    onNavigate: () => NOTHING,
    onStorage: () => NOTHING,
    setOnline: (next) => {
      if (next === online) return;
      online = next;
      if (!online) return;
      for (const listener of [...returned]) listener();
    },
    isOnline: () => online,
  };
};

interface NavigatorLike {
  readonly globalPrivacyControl?: unknown;
  readonly doNotTrack?: unknown;
}

/** The signals of the browser's navigator that the tracker honours; none that it does not have. */
export const browserSignals = (
  navigatorLike: NavigatorLike | undefined = (globalThis as { navigator?: NavigatorLike })
    .navigator,
): NavigatorSignals => {
  try {
    const gpc = navigatorLike?.globalPrivacyControl;
    const dnt = navigatorLike?.doNotTrack;
    return {
      ...(gpc === undefined ? {} : { globalPrivacyControl: gpc }),
      ...(dnt === undefined ? {} : { doNotTrack: dnt }),
    };
  } catch {
    return {};
  }
};

interface EventTargetLike {
  readonly addEventListener: (type: string, listener: () => void) => void;
  readonly removeEventListener: (type: string, listener: () => void) => void;
}

/** The page becoming hidden (`visibilitychange` to hidden) or being unloaded (`pagehide`). */
export const browserHidden =
  (
    win: EventTargetLike = globalThis as unknown as EventTargetLike,
    doc: EventTargetLike & { readonly visibilityState: string } = (
      globalThis as unknown as { document: EventTargetLike & { readonly visibilityState: string } }
    ).document,
  ) =>
  (listener: () => void): Unsubscribe => {
    const onVisibility = (): void => {
      if (doc.visibilityState === "hidden") listener();
    };
    doc.addEventListener("visibilitychange", onVisibility);
    win.addEventListener("pagehide", listener);
    return () => {
      doc.removeEventListener("visibilitychange", onVisibility);
      win.removeEventListener("pagehide", listener);
    };
  };
