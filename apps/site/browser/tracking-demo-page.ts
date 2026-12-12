import type { Locator, Page } from "@playwright/test";
import { expect } from "./fixtures";
import { hydrated } from "./pages";

export const DEMO_PATH = "/sandbox/tracking/";

/** Where the page's clock starts, and stands until a test moves it. */
const START = new Date("2026-01-01T12:00:00Z");

/**
 * Opens the demo and waits until its consent question is drawn, which is when the tracker is made.
 * With `frozen` (the default) the page's clock then stands still, so that the tracker's flush
 * interval and the endpoint's delay pass only when a test moves it (`advance`) and no assertion
 * depends on how long the browser took.
 */
export async function openDemo(
  page: Page,
  options: { frozen?: boolean; query?: string } = {},
): Promise<void> {
  const frozen = options.frozen ?? true;
  if (frozen) await page.clock.install({ time: START });
  await page.goto(`${DEMO_PATH}${options.query ?? ""}`);
  await hydrated(page, "site-tracking-demo-page");
  await expect(demoBanner(page)).toBeVisible({ timeout: 10_000 });
  if (frozen) await page.clock.pauseAt(new Date(START.getTime() + 60_000));
}

/** Lets the page draw what has changed: a frozen clock fires no animation frame by itself. */
export async function settle(page: Page): Promise<void> {
  await page.clock.runFor(100);
}

/** Moves the page's clock by `ms`, firing the timers that fall due, and lets the page draw. */
export async function advance(page: Page, ms: number): Promise<void> {
  await page.clock.fastForward(ms);
  await settle(page);
}

/** Clicks and lets the page draw what the click changed. */
export async function click(page: Page, target: Locator): Promise<void> {
  await target.click();
  await settle(page);
}

/** The demo's own consent question, and not the site's, which a build with a backend draws as well. */
export function demoBanner(page: Page): Locator {
  return page.locator(".tracking-consent idg-consent-banner");
}

/** The demo's own preferences, and not the site's, which a build with a backend draws as well. */
export function demoPreferences(page: Page): Locator {
  return page.locator("idg-consent-preferences#tracking-preferences");
}

/** Opens the demo's preferences, a dialog, with the button the demo draws for it. */
export async function openPreferences(page: Page): Promise<void> {
  await click(page, page.getByRole("button", { name: "Demo analytics choices", exact: true }));
  await expect(demoPreferences(page).getByRole("dialog")).toBeVisible();
}

/** The section the heading names, which is where a test looks for what the page lists. */
export function section(page: Page, heading: string): Locator {
  return page.locator("section.demo-section").filter({
    has: page.getByRole("heading", { level: 2, name: heading, exact: true }),
  });
}

/** A list the page draws under an `h3` of one of its sections, by the start of that heading. */
export function listed(page: Page, heading: string): Locator {
  return page.locator(".tracking-list").filter({
    has: page.getByRole("heading", { level: 3, name: new RegExp(`^${heading}`) }),
  });
}

/** The text of each item of a list, with its white space folded. */
export function itemsOf(list: Locator): Promise<string[]> {
  return list
    .locator("li")
    .evaluateAll((items) => items.map((item) => item.textContent.replace(/\s+/g, " ").trim()));
}

/** The words of a status region of the page, folded. */
export async function said(region: Locator): Promise<string> {
  return (await region.innerText()).replace(/\s+/g, " ").trim();
}

/** A button of the consent question, by its name. Throws, by Playwright's strictness, when there is none. */
export function consentButton(page: Page, name: string): Locator {
  return demoBanner(page).getByRole("button", { name, exact: true });
}

/** A button of the page, by its name, in a section. */
export function press(page: Page, heading: string, name: string): Locator {
  return section(page, heading).getByRole("button", { name, exact: true });
}

/** What a visitor does to fill every part of the page: accept, record, send, fail, throttle and call by hand. */
export async function visitEverything(page: Page): Promise<void> {
  await click(page, consentButton(page, "Accept demo analytics"));
  for (const label of [
    "Choose the Pro plan",
    "Join the newsletter",
    "Start checkout",
    "View the pricing page",
    "Record an event that was never declared",
    "Record a plan with an email address",
  ]) {
    await click(page, press(page, "Events", label));
  }
  await advance(page, 3000);
  await advance(page, 600);
  await click(page, press(page, "Network", "Asked to wait"));
  await click(page, press(page, "Events", "Choose the Pro plan"));
  await advance(page, 3000);
  await advance(page, 600);
  await click(page, press(page, "Network", "Offline"));
  await click(page, press(page, "Events", "Join the newsletter"));
  await click(page, press(page, "Requests", "Send text that is not JSON"));
}

/** Every word an element and the shadow trees below it hold, announcements and accessible names included. */
export function wordsOf(target: Locator): Promise<string> {
  return target.evaluate((root) => {
    const words: string[] = [];
    const visit = (node: Node): void => {
      if (node instanceof Text) words.push(node.data);
      if (node instanceof Element) {
        for (const name of ["aria-label", "title", "label"]) {
          const value = node.getAttribute(name);
          if (value !== null) words.push(value);
        }
        if (node.shadowRoot !== null) visit(node.shadowRoot);
      }
      for (const child of node.childNodes) visit(child);
    };
    visit(root);
    return words.join(" ").replace(/\s+/g, " ");
  });
}

/**
 * Wraps, before any script of the page runs, everything a tracker could use to leave a trace or
 * reach the network, so that each use is listed in `window.touched` in the order it happened. What
 * is wrapped still works, so the page behaves as it would unwatched. Nothing is excluded here: the
 * test says which uses it expects.
 */
export async function watchTouches(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const touched: string[] = [];
    Object.assign(window, { touched });
    const note = (what: string) => touched.push(what);

    type Getter = (this: unknown) => unknown;
    type Setter = (this: unknown, value: unknown) => void;
    type Method = (this: unknown, ...args: unknown[]) => unknown;
    const accessors = (target: object, name: string) => {
      const descriptor = Object.getOwnPropertyDescriptor(target, name);
      if (descriptor === undefined) return undefined;
      return {
        descriptor,
        get: Reflect.get(descriptor, "get") as Getter | undefined,
        set: Reflect.get(descriptor, "set") as Setter | undefined,
      };
    };
    const wrapMethod = (
      target: object,
      name: string,
      label: string,
      detail?: (a: unknown[]) => string,
    ) => {
      const original = Reflect.get(target, name) as Method;
      Object.defineProperty(target, name, {
        configurable: true,
        writable: true,
        value: function (this: unknown, ...args: unknown[]) {
          note(`${label}.${name}${detail === undefined ? "" : `(${detail(args)})`}`);
          return original.apply(this, args);
        },
      });
    };
    const wrapGetter = (target: object, name: string, label: string) => {
      const found = accessors(target, name);
      if (found?.get === undefined) return;
      const original = found.get;
      Object.defineProperty(target, name, {
        ...found.descriptor,
        get(this: unknown) {
          note(`get ${label}`);
          return original.call(this);
        },
      });
    };

    for (const name of ["getItem", "setItem", "removeItem", "clear", "key"]) {
      wrapMethod(Storage.prototype, name, "Storage", (args) =>
        typeof args[0] === "string" ? args[0] : "",
      );
    }
    wrapGetter(Storage.prototype, "length", "Storage.length");
    wrapGetter(window, "localStorage", "localStorage");
    wrapGetter(window, "sessionStorage", "sessionStorage");
    const cookie = accessors(Document.prototype, "cookie");
    if (cookie?.get !== undefined && cookie.set !== undefined) {
      const { get, set } = cookie;
      Object.defineProperty(Document.prototype, "cookie", {
        ...cookie.descriptor,
        get(this: unknown) {
          note("get document.cookie");
          return get.call(this);
        },
        set(this: unknown, value: unknown) {
          note("set document.cookie");
          set.call(this, value);
        },
      });
    }
    wrapGetter(Navigator.prototype, "locks", "navigator.locks");
    for (const name of ["doNotTrack", "globalPrivacyControl", "msDoNotTrack", "onLine"]) {
      wrapGetter(Navigator.prototype, name, `navigator.${name}`);
    }
    wrapGetter(window, "doNotTrack", "window.doNotTrack");
    wrapMethod(History.prototype, "pushState", "history");
    wrapMethod(History.prototype, "replaceState", "history");
    for (const name of ["log", "info", "warn", "error", "debug", "trace"] as const) {
      wrapMethod(console, name, "console");
    }
    wrapMethod(window, "fetch", "window");
    wrapMethod(Navigator.prototype, "sendBeacon", "navigator");
    wrapMethod(XMLHttpRequest.prototype, "open", "XMLHttpRequest");
    wrapMethod(XMLHttpRequest.prototype, "send", "XMLHttpRequest");
    const Channel = window.BroadcastChannel;
    window.BroadcastChannel = class extends Channel {
      constructor(name: string) {
        note(`new BroadcastChannel(${name})`);
        super(name);
      }
    };
  });
}

/** What was listed by `watchTouches`, in order. */
export function touchesOf(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { touched: string[] }).touched);
}

/** The button that opens the demo's preferences from the page, and the one the consent question draws for it. */
export function choicesButton(page: Page): Locator {
  return page.getByRole("button", { name: "Demo analytics choices", exact: true });
}

/** The preferences dialog, found by its name, which says it is the demo's. */
export function preferencesDialog(page: Page): Locator {
  return demoPreferences(page).getByRole("dialog", {
    name: "Demo analytics choices",
    exact: true,
  });
}

/** Presses a key and lets the page draw what it changed. */
export async function key(page: Page, name: string): Promise<void> {
  await page.keyboard.press(name);
  await settle(page);
}

/** Whether the element a locator finds is the one that has focus, through every shadow root. */
export function isFocused(target: Locator): Promise<boolean> {
  return target.evaluate((element) => {
    let active: Element | null = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    return active === element;
  });
}

/** Where focus is, as the chain of elements that hold it from the page down, for a message. */
export function whereIsFocus(page: Page): Promise<string> {
  return page.evaluate(() => {
    const chain: string[] = [];
    let active: Element | null = document.activeElement;
    while (active) {
      const words = active.textContent.replace(/\s+/g, " ").trim().slice(0, 30);
      chain.push(
        `${active.localName}${active.id ? `#${active.id}` : ""}${words ? ` "${words}"` : ""}`,
      );
      active = active.shadowRoot?.activeElement ?? null;
    }
    return chain.join(" > ");
  });
}

/** Whether focus is inside the demo's preferences, shadow trees included. */
export function focusIsInPreferences(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    let active: Element | null = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    for (let node: Node | null = active; node;) {
      if (node instanceof Element && node.id === "tracking-preferences") return true;
      const root: Node = node.getRootNode();
      node = root instanceof ShadowRoot ? root.host : node.parentNode;
    }
    return false;
  });
}

/**
 * Lists, from before any script of the page runs, every text a live region of the page, in any
 * shadow tree, is given, in order: each is what a screen reader is told. Read with `announced`.
 */
export async function watchAnnouncements(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const heard: string[] = [];
    Object.assign(window, { heard });
    const LIVE = "[role='status'], [role='alert'], [aria-live]";
    const regionOf = (node: Node): boolean => {
      for (let current: Node | null = node; current;) {
        if (current instanceof Element && current.matches(LIVE)) return true;
        const root: Node = current.getRootNode();
        current = current.parentNode ?? (root instanceof ShadowRoot ? root.host : null);
      }
      return false;
    };
    const watch = (root: Node) => {
      new MutationObserver((records) => {
        for (const record of records) {
          if (!regionOf(record.target)) continue;
          const added =
            record.type === "characterData"
              ? [record.target.textContent ?? ""]
              : [...record.addedNodes].map((node) => node.textContent ?? "");
          for (const text of added) if (text.trim() !== "") heard.push(text.trim());
        }
      }).observe(root, { childList: true, subtree: true, characterData: true });
    };
    const attach = Reflect.get<Element, "attachShadow">(Element.prototype, "attachShadow");
    Element.prototype.attachShadow = function (init) {
      const root = attach.call(this, init);
      watch(root);
      return root;
    };
    watch(document);
  });
}

/** What was told by `watchAnnouncements`, in order. */
export function announced(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { heard: string[] }).heard);
}
