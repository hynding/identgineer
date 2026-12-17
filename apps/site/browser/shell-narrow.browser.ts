import type { Page } from "@playwright/test";
import { REGISTRY } from "@identgineer/variations";
import { expect, test } from "./fixtures";
import { settled } from "./misfits";
import { hydrated } from "./pages";

const DESIGNS = REGISTRY.design.variations.map((variation) => variation.id);
const UX_MODES = REGISTRY.ux.variations.map((variation) => variation.id);

/** The smallest phone in common use and a phone. */
const NARROW = [320, 390] as const;

const PAGES = [
  { path: "/", component: "site-home" },
  { path: "/features/", component: "site-content-page" },
] as const;

/**
 * In magazine, how far below the masthead's last row the hero's content starts, and the layout's
 * gap between sections, in pixels.
 */
function heroDistance(page: Page) {
  return page.evaluate(() => {
    const layout = document.querySelector("idg-layout");
    const shadow = layout?.shadowRoot;
    const hero = document.querySelector('idg-layout > [slot="hero"]');
    if (!layout || !shadow || !hero) throw new Error("no shell or hero");
    const rows = [...shadow.querySelectorAll(".header > *, .header .start > *")].filter(
      (row) => row.getBoundingClientRect().height > 0,
    );
    const masthead = Math.max(...rows.map((row) => row.getBoundingClientRect().bottom));
    const probe = document.createElement("div");
    probe.style.blockSize = "var(--idg-layout-section-gap)";
    layout.append(probe);
    const gap = probe.getBoundingClientRect().height;
    probe.remove();
    return { distance: hero.getBoundingClientRect().top - masthead, gap };
  });
}

// Issue 77. A reading page in magazine starts its title one gap under the masthead on a phone, not
// under a tall empty band.
for (const { path, component } of PAGES) {
  for (const width of NARROW) {
    test(`${path} in magazine at ${String(width)}px starts the hero within one section gap of the masthead`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${path}?idg-layout=magazine`);
      await hydrated(page, component);
      const { distance, gap } = await heroDistance(page);
      expect(gap).toBeGreaterThan(0);
      expect(distance).toBeGreaterThanOrEqual(0);
      expect(distance).toBeLessThanOrEqual(gap);
    });
  }
}

// Issue 77. Bento's header tile on a phone gives the site's name room to be at least as large as the
// text of the page, in every design and UX mode.
for (const design of DESIGNS) {
  test(`the brand in bento in ${design} is at least the size of the body text at 320 and 390px in every UX mode`, async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const problems: string[] = [];
    for (const ux of UX_MODES) {
      await page.setViewportSize({ width: 320, height: 900 });
      await page.goto(`/features/?idg-layout=bento&idg-design=${design}&idg-ux=${ux}`);
      await hydrated(page, "site-content-page");
      for (const width of NARROW) {
        await page.setViewportSize({ width, height: 900 });
        await settled(page);
        const { name, body } = await page.evaluate(() => {
          const size = (selector: string) => {
            const element = document.querySelector(selector);
            if (!element) throw new Error(`no ${selector}`);
            return Number.parseFloat(getComputedStyle(element).fontSize);
          };
          return { name: size(".brand-name"), body: size("idg-layout") };
        });
        if (name < body - 0.01) {
          problems.push(
            `${ux} at ${String(width)}px: ${name.toFixed(1)}px under ${body.toFixed(1)}px`,
          );
        }
      }
    }
    expect(problems).toEqual([]);
  });
}
