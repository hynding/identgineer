import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { hydrated } from "./pages";

// A top bar that wraps its navigation is taller than the one row the layout's token names, and
// what Tab and a link to a section scroll into view stay clear of it as tall as it is drawn. What the
// site pins under the bar keeps to the token's size, which the page has before a script runs as after.

const WINDOW = { width: 1280, height: 800 } as const;
const EXTRA_LINKS = 6;

async function wrappedBar(page: Page): Promise<void> {
  await page.setViewportSize(WINDOW);
  await page.goto("/docs/theming/");
  await hydrated(page, "site-content-page");
  await page.evaluate((extra) => {
    document.documentElement.setAttribute("data-layout", "top-bar");
    document.documentElement.setAttribute("data-ux", "focus");
    // Enough links that the bar wraps in whichever font the machine draws.
    const host = document.querySelector("idg-layout");
    for (let index = 0; index < extra; index += 1) {
      const link = document.createElement("a");
      link.slot = "navigation";
      link.href = `#extra-${String(index)}`;
      link.textContent = `More ${String(index)}`;
      host?.append(link);
    }
  }, EXTRA_LINKS);
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            resolve();
          }),
        ),
      ),
  );
}

function barBottom(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      document
        .querySelector("idg-layout")
        ?.shadowRoot?.querySelector('[part="header"]')
        ?.getBoundingClientRect().bottom ?? Number.NaN,
  );
}

test("a section a link in the page scrolls to lands below a wrapped bar", async ({ page }) => {
  await wrappedBar(page);
  const bottom = await barBottom(page);
  expect(bottom, "the bar wraps").toBeGreaterThan(100);
  const ids = await page.evaluate(() =>
    [...document.querySelectorAll(".prose h2[id]")].slice(1, 4).map((heading) => heading.id),
  );
  expect(ids.length, "the page has sections").toBeGreaterThan(1);
  const tops: number[] = [];
  for (const id of ids) {
    await page.evaluate((target) => {
      window.location.hash = `#${target}`;
    }, id);
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => {
            resolve();
          }),
        ),
    );
    tops.push(
      await page.evaluate(
        (target) => document.getElementById(target)?.getBoundingClientRect().top ?? Number.NaN,
        id,
      ),
    );
  }
  expect(
    tops.every((top) => top >= bottom - 1),
    `${tops.join(", ")} below ${String(bottom)}`,
  ).toBe(true);
});

test("Tab and Shift+Tab never leave a link of the page wholly under a wrapped bar", async ({
  page,
}) => {
  await wrappedBar(page);
  const bottom = await barBottom(page);
  await page.evaluate(() => {
    window.scrollTo(0, 700);
    (document.activeElement as HTMLElement | null)?.blur();
  });
  const hidden: string[] = [];
  for (const key of ["Tab", "Shift+Tab"]) {
    for (let step = 0; step < 14; step += 1) {
      await page.keyboard.press(key);
      const found = await page.evaluate(() => {
        const element = document.activeElement;
        const region = element?.closest("idg-layout > :not([slot])");
        if (!element || !region) return undefined;
        const box = element.getBoundingClientRect();
        return {
          top: box.top,
          bottom: box.bottom,
          label: element.textContent.trim().slice(0, 30),
        };
      });
      if (found && found.bottom > 0 && found.top < bottom - 0.5) {
        hidden.push(
          `${key} ${String(step)}: "${found.label}" is at ${String(Math.round(found.top))} to ${String(Math.round(found.bottom))}, the bar ends at ${String(Math.round(bottom))}`,
        );
      }
    }
  }
  expect(hidden).toEqual([]);
});
