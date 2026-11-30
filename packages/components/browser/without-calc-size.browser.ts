import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { hydrated } from "./reflow";
import { withoutCalcSize } from "./without-calc-size";

// The page's components load lazily, and a component drawn inside another's shadow root (the button
// in the consent form) is not asked for until the one around it has drawn. Taking calc-size() out of
// the page is only the whole of it once every component, those in shadow roots too, has hydrated and
// adopted its rules: a slow connection must not leave the button's rules in.
test("waits for the components inside other components' shadow roots, however slowly they load", async ({
  page,
}) => {
  // Only the bundle that holds the button's rules is slow, so the components around the button have
  // drawn, and hydrated, when it has not yet.
  await page.route("**/build/*.entry.js", async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    if (body.includes("calc-size(")) await new Promise((resolve) => setTimeout(resolve, 600));
    await route.fulfill({ response, body });
  });
  await page.setViewportSize({ width: 480, height: 800 });
  await page.goto("/fixtures/consent.html");
  await hydrated(page);
  const waiting = await unhydrated(page);
  expect(waiting, "components not yet hydrated").toEqual([]);
  expect(await withoutCalcSize(page), "calc-size() taken out").toBeGreaterThan(0);
});

// A page may wire its components after they have hydrated (the consent fixture hands them their
// consent object from a script that awaits their definition), and a component draws nothing until it is
// wired: the buttons inside it are not there to wait for until then, so the page's own signal that
// it has wired them is what is waited for.
test("waits for a page that wires its components after they have hydrated", async ({ page }) => {
  // The page's script hands the components their consent object some time after the page has loaded.
  await page.route("**/fixtures/consent.js", async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(
      "await Promise.all(TAGS.map",
      "await new Promise((resolve) => setTimeout(resolve, 800));\nawait Promise.all(TAGS.map",
    );
    await route.fulfill({ response, body });
  });
  await page.setViewportSize({ width: 480, height: 800 });
  await page.goto("/fixtures/consent.html");
  await hydrated(page);
  expect(
    await page.evaluate(() => document.documentElement.dataset.consentReady),
    "the page has wired them",
  ).toBe("true");
  expect(await unhydrated(page), "components not yet hydrated").toEqual([]);
  expect(await withoutCalcSize(page), "calc-size() taken out").toBeGreaterThan(0);
});

/** The `idg-` elements of the page, those in shadow roots too, that have not hydrated. */
function unhydrated(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = [];
    const visit = (root: Document | ShadowRoot) => {
      for (const element of root.querySelectorAll("*")) {
        if (element.localName.startsWith("idg-") && !element.classList.contains("hydrated")) {
          found.push(element.localName);
        }
        if (element.shadowRoot) visit(element.shadowRoot);
      }
    };
    visit(document);
    return found;
  });
}
