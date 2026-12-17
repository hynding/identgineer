import { REGISTRY } from "@identgineer/variations";
import { expectNoAxeViolations } from "./accessibility";
import { expect, test } from "./fixtures";
import { LAYOUTS } from "./pages";
import { TRACKING_DEMO_TAG } from "./parts";
import {
  advance,
  click,
  consentButton,
  demoPreferences,
  isFocused,
  openPreferences,
  openDemo,
  press,
  section,
  settle,
  visitEverything,
} from "./tracking-demo-page";

const TAG = { tag: TRACKING_DEMO_TAG };

const DESIGNS = REGISTRY.design.variations.map((variation) => variation.id);
const THEMES = REGISTRY.theme.variations.map((variation) => variation.id);
const UX_MODES = REGISTRY.ux.variations.map((variation) => variation.id);

// The demo in each layout, in a light and a dark scheme, passes axe before the visitor has chosen
// and after a visit that fills every list. The design, theme and UX mode turn with the layout.
LAYOUTS.forEach((layout, layoutIndex) => {
  test(
    `the tracking demo with ${layout} passes axe in light and dark, before a choice and after a visit`,
    TAG,
    async ({ page }) => {
      test.setTimeout(90_000);
      for (const [schemeIndex, scheme] of (["light", "dark"] as const).entries()) {
        const turn = layoutIndex + schemeIndex;
        const design = DESIGNS[turn % DESIGNS.length] ?? "flat";
        const theme = THEMES[(turn + 3) % THEMES.length] ?? "aurora";
        const ux = UX_MODES[(turn + 5) % UX_MODES.length] ?? "comfortable";
        // Axe runs timers and animation frames in the page, which a frozen clock would never fire.
        await openDemo(page, {
          frozen: false,
          query: `?idg-design=${design}&idg-theme=${theme}&idg-layout=${layout}&idg-ux=${ux}&idg-scheme=${scheme}`,
        });
        await expectNoAxeViolations(page);
        await visitEverything(page);
        await expectNoAxeViolations(page);
      }
    },
  );
});

test.describe("what the tracking demo tells a screen reader", () => {
  test(
    "keeps each status region in the accessibility tree while it is empty",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      for (const heading of ["What to try", "Network", "Events", "Requests"]) {
        const region = section(page, heading).getByRole("status");
        await expect(region).toHaveCount(1);
        await expect(region).toBeEmpty();
        expect(await region.evaluate((node) => getComputedStyle(node).display)).not.toBe("none");
      }
    },
  );

  test(
    "says what a press did exactly once, and says it again when the same press is made again",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      await click(page, consentButton(page, "Accept demo analytics"));
      const region = section(page, "Events").getByRole("status");
      await region.evaluate((node) => {
        const heard: string[] = [];
        Object.assign(window, { heard });
        new MutationObserver((records) => {
          for (const record of records) {
            for (const added of record.addedNodes) heard.push(added.textContent ?? "");
          }
        }).observe(node, { childList: true, subtree: true });
      });
      const button = press(page, "Events", "Choose the Pro plan");
      await click(page, button);
      await click(page, button);
      await click(page, press(page, "Events", "Join the newsletter"));
      expect(await page.evaluate(() => (window as unknown as { heard: string[] }).heard)).toEqual([
        "Recorded plan_selected. It is waiting in the queue.",
        "Recorded plan_selected. It is waiting in the queue.",
        "Recorded newsletter_joined. It is waiting in the queue.",
      ]);
    },
  );

  test(
    "says what the endpoint answered to a call by hand exactly once, and that a call failed while the network is down",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      const region = section(page, "Requests").getByRole("status");
      await region.evaluate((node) => {
        const heard: string[] = [];
        Object.assign(window, { heard });
        new MutationObserver((records) => {
          for (const record of records) {
            for (const added of record.addedNodes) heard.push(added.textContent ?? "");
          }
        }).observe(node, { childList: true, subtree: true });
      });
      const malformed = press(page, "Requests", "Send text that is not JSON");
      await click(page, malformed);
      // The answer is not given before the endpoint has answered.
      await expect(region).toBeEmpty();
      await advance(page, 600);
      await click(page, malformed);
      await advance(page, 600);
      await click(page, press(page, "Requests", "Send a batch over the size limit"));
      await advance(page, 600);
      await click(page, press(page, "Network", "Offline"));
      await click(page, malformed);
      await advance(page, 600);
      expect(await page.evaluate(() => (window as unknown as { heard: string[] }).heard)).toEqual([
        "Answered 400 (body: is not JSON).",
        "Answered 400 (body: is not JSON).",
        "Answered 413 (body: over the cap of 65536 bytes).",
        "The network is down: the call failed.",
      ]);
    },
  );

  test(
    "keeps focus on what was pressed, and never lets it fall to the page",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      const focused = () =>
        page.evaluate(() => {
          // The element of the page that has focus, or holds the one that has it in its shadow tree.
          const active = document.activeElement;
          return active === document.body ? "body" : (active?.textContent.trim() ?? "none");
        });
      await consentButton(page, "Accept demo analytics").focus();
      await click(page, consentButton(page, "Accept demo analytics"));
      // The question goes away with the choice: focus is on the page's main landmark, which the
      // layout draws in its shadow tree, not on the body.
      await expect.poll(() => isFocused(page.locator("idg-layout main"))).toBe(true);
      for (const [heading, name] of [
        ["Events", "Choose the Pro plan"],
        ["Events", "Send now"],
        ["Network", "Offline"],
        ["Network", "Online"],
        ["Requests", "Send text that is not JSON"],
      ] as const) {
        await click(page, press(page, heading, name));
        expect(await focused(), name).toContain(name.slice(0, 8));
      }
      await openPreferences(page);
      await click(
        page,
        demoPreferences(page).getByRole("button", { name: "Withdraw and erase demo data" }),
      );
      await click(
        page,
        demoPreferences(page).getByRole("button", { name: "Yes, withdraw and erase demo data" }),
      );
      expect(await focused()).not.toBe("body");
      await click(page, section(page, "What to try").getByRole("button", { name: "Start again" }));
      await settle(page);
      expect(await focused()).toContain("Start again");
    },
  );
});
