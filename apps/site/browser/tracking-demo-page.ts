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
