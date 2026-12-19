import type { Page } from "@playwright/test";
import { REGISTRY } from "@identgineer/variations";
import { drawn } from "./account-page";
import { BACKEND_SITE, fakeBackend } from "./backend";
import { expect, test } from "./fixtures";
import { LAYOUTS, hydrated } from "./pages";
import { BACKEND_ORIGIN } from "./port";
import { withClientBuild, withoutClientBuild } from "./without-client-build";

// The account's forms are drawn once the browser knows nobody is signed in. Until then the page
// says it is checking, and the form's own place is kept, so the footer under it is where it will
// stay: a visitor who started to read the page does not see it jump, and the browser records no
// layout shift. The consent banner comes last in the page, over its end, and moves nothing either.

const DESIGNS = REGISTRY.design.variations.map((variation) => variation.id);
const UX_MODES = REGISTRY.ux.variations.map((variation) => variation.id);

const FORMS = [
  { name: "signing in", path: "/account/sign-in/", form: "idg-sign-in", checks: true },
  { name: "registering", path: "/account/register/", form: "idg-register", checks: true },
  // The reset page asks no one who is signed in, so its form is drawn as soon as the page is.
  {
    name: "asking for a reset link",
    path: "/account/reset/",
    form: 'idg-password-reset[mode="request"]',
    checks: false,
  },
  {
    name: "setting a new password",
    path: "/account/reset/?code=reset1",
    form: 'idg-password-reset[mode="complete"]',
    checks: false,
  },
  {
    name: "asking again from a link that is not a reset link",
    path: "/account/reset/?code=not.a.code",
    form: 'idg-password-reset[mode="request"]',
    checks: false,
  },
  // The confirmation of a new address asks no one who is signed in either, and its prerendered page
  // is drawn as for a link with a code, the link a visitor opens.
  {
    name: "confirming a new address",
    path: `/account/email/?code=${"Q".repeat(43)}`,
    form: ".account-email",
    checks: false,
  },
] as const;

/** The smallest phone in common use, and a desktop window. */
const WIDTHS = [320, 1440] as const;

/** Where the page ends and its footer starts, in the page's own coordinates. */
function places(page: Page): Promise<{ footer: number }> {
  return page.evaluate(() => ({
    footer: Math.round(
      (document.querySelector(".site-footer")?.getBoundingClientRect().top ?? Number.NaN) + scrollY,
    ),
  }));
}

/** Starts recording the layout shifts of the page, from its first paint. */
async function recordShifts(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const shifts: number[] = [];
    Object.assign(window, { shifts });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & { value: number; hadRecentInput: boolean };
        if (!shift.hadRecentInput) shifts.push(shift.value);
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
}

function shiftsOf(page: Page): Promise<number> {
  return page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const shifts = (window as unknown as { shifts: number[] }).shifts;
    return shifts.reduce((sum, value) => sum + value, 0);
  });
}

test.describe("the account's forms keep their place while the session is checked @account-stability", () => {
  test.use({ baseURL: BACKEND_SITE });

  for (const form of FORMS) {
    test(`${form.name}: the footer is where the form will leave it, in every layout, design and UX mode, at 320 and 1440px`, async ({
      page,
      context,
    }) => {
      test.setTimeout(150_000);
      const backend = await fakeBackend(context);
      await recordShifts(page);
      let answer: Promise<void> = Promise.resolve();
      await page.route(`${BACKEND_ORIGIN}/api/auth/refresh`, async (route) => {
        if (route.request().method() === "POST") await answer;
        await route.fallback();
      });
      const problems: string[] = [];
      for (const [index, layout] of LAYOUTS.entries()) {
        const design = DESIGNS[index % DESIGNS.length] ?? "";
        const ux = UX_MODES[index % UX_MODES.length] ?? "";
        const join = form.path.includes("?") ? "&" : "?";
        const address = `${form.path}${join}idg-design=${design}&idg-layout=${layout}&idg-ux=${ux}`;
        for (const width of WIDTHS) {
          const where = `${layout}/${design}/${ux} at ${String(width)}px`;
          await page.setViewportSize({ width, height: 900 });

          // As prerendered, before any script: the page the browser first draws.
          await withoutClientBuild(page);
          await page.goto(address);
          await page.evaluate(() => document.fonts.ready);
          const prerendered = await places(page);
          await withClientBuild(page);

          // Hydrated, with the server's answer held: the page says it is checking.
          const held = backend.gate();
          answer = held.after;
          await page.goto(address);
          await hydrated(page, "site-account-page");
          if (form.checks) {
            await expect(page.getByRole("status").filter({ hasText: "Checking" })).toBeVisible();
            await expect(page.locator(form.form)).toBeHidden();
          }
          const checking = await places(page);
          const before = await shiftsOf(page);

          // The answer comes: the form is drawn where the check was.
          held.release();
          answer = Promise.resolve();
          await expect(page.locator(form.form)).toBeVisible({ timeout: 10_000 });
          await drawn(page);
          const shown = await places(page);
          const shifted = await shiftsOf(page);

          if (checking.footer !== prerendered.footer) {
            problems.push(
              `${where}: the footer moves from ${String(prerendered.footer)} to ${String(checking.footer)} when the page is hydrated`,
            );
          }
          if (shown.footer !== checking.footer) {
            problems.push(
              `${where}: the footer moves from ${String(checking.footer)} to ${String(shown.footer)} when the form is drawn`,
            );
          }
          // What is held to nothing is what the check changes: the shifts from the page being
          // hydrated, with the answer still to come, to the form being drawn. The page's first
          // paint is the hydration suites' (`hydration.browser.ts`), and the footer's place is
          // held to the prerendered page's above.
          const counted = shifted - before;
          if (counted > 0) {
            problems.push(`${where}: the browser recorded a layout shift of ${counted.toFixed(4)}`);
          }
        }
      }
      expect(problems).toEqual([]);
    });
  }
});
