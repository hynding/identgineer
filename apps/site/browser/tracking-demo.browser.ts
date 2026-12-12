import type { Locator, Page } from "@playwright/test";
import { THROTTLE_RETRY_AFTER_SECONDS } from "../src/sandbox/mock-collector/limits";
import { BACKEND_SITE, fakeBackend } from "./backend";
import { expect, test } from "./fixtures";
import { TRACKING_DEMO_TAG } from "./parts";
import {
  advance,
  click,
  consentButton,
  demoBanner,
  demoPreferences,
  openPreferences,
  itemsOf,
  listed,
  openDemo,
  press,
  said,
  section,
  settle,
  wordsOf,
} from "./tracking-demo-page";

const TAG = { tag: TRACKING_DEMO_TAG };

const PLAN = "plan_selected /shop/ plan: pro";
const NEWSLETTER = "newsletter_joined /shop/";
const CONSENT_KEY = "idg.tracking.consent.v1";

/** The tracker's flush interval and the endpoint's delay before it answers, which the page states. */
const FLUSH_MS = 3000;
const ANSWER_MS = 600;

/** The interval passes and the request is sent, then the endpoint answers: two moves, since the answer's timer is set by the first. */
async function deliver(page: Page): Promise<void> {
  await advance(page, FLUSH_MS);
  await advance(page, ANSWER_MS);
}

test.describe("the tracking demo", () => {
  test(
    "records nothing before the visitor accepts, and says so at each press",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      await click(page, press(page, "Events", "Choose the Pro plan"));
      await expect(section(page, "Events").getByRole("status")).toHaveText(
        "Nothing was recorded for plan_selected: you have not chosen yet.",
      );
      await expect(listed(page, "Stored by the tracker")).toContainText("Nothing is stored.");
      await advance(page, 60_000);
      await expect(section(page, "Requests")).toContainText("No request yet.");
    },
  );

  test("keeps only the record of a refusal, and still records nothing", TAG, async ({ page }) => {
    await openDemo(page);
    await click(page, consentButton(page, "Decline demo analytics"));
    await expect(listed(page, "Stored by the tracker")).toContainText(CONSENT_KEY);
    await click(page, press(page, "Events", "Start checkout"));
    await expect(section(page, "Events").getByRole("status")).toHaveText(
      "Nothing was recorded for checkout_started: you declined.",
    );
    await expect(listed(page, "Waiting")).toContainText("No event is waiting.");
    await advance(page, 60_000);
    await expect(section(page, "Requests")).toContainText("No request yet.");
    expect(await itemsOf(listed(page, "Stored by the tracker"))).toHaveLength(1);
  });

  test(
    "holds an event, sends it in a batch after the interval, and the dashboard reads it",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      await click(page, consentButton(page, "Accept demo analytics"));
      await click(page, press(page, "Events", "Choose the Pro plan"));
      await click(page, press(page, "Events", "Join the newsletter"));
      await expect(section(page, "Events").getByRole("status")).toHaveText(
        "Recorded newsletter_joined. It is waiting in the queue.",
      );
      await expect.poll(() => itemsOf(listed(page, "Waiting"))).toEqual([PLAN, NEWSLETTER]);
      await expect(listed(page, "Stored by the tracker")).toContainText("idg.tracking.queue.v1");

      await advance(page, FLUSH_MS);
      await expect.poll(() => itemsOf(listed(page, "In flight"))).toEqual([PLAN, NEWSLETTER]);
      await expect(listed(page, "Waiting")).toContainText("No event is waiting.");
      await expect(section(page, "Dashboard").locator(".dashboard-figures > li")).toHaveText([
        /Visitors\s*0/,
        /Page views\s*0/,
        /Events\s*0/,
      ]);

      await advance(page, ANSWER_MS);
      await expect
        .poll(() => itemsOf(listed(page, "Held by the endpoint")))
        .toEqual([PLAN, NEWSLETTER]);
      await expect(listed(page, "In flight")).toContainText("No request is waiting for an answer.");
      const request = section(page, "Requests").locator(".tracking-requests > li");
      await expect(request).toHaveCount(1);
      await expect(request).toContainText("fetch");
      await expect(request).toContainText("202");
      await expect(request).toContainText("2 events, 2 stored, 0 repeated, 0 skipped");

      const figures = section(page, "Dashboard").locator(".dashboard-figures > li");
      await expect(figures).toHaveCount(3);
      await expect(figures.nth(0)).toContainText("Visitors");
      await expect(figures.nth(0)).toContainText("1");
      await expect(figures.nth(2)).toContainText("Events");
      await expect(figures.nth(2)).toContainText("2");
      await expect(section(page, "Dashboard").getByRole("row")).toHaveCount(3);
    },
  );

  test(
    "drops what was never declared and what is not allowed, and says why",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      await click(page, consentButton(page, "Accept demo analytics"));
      await click(page, press(page, "Events", "Record an event that was never declared"));
      await expect(section(page, "Events").getByRole("status")).toContainText(
        "Not recorded gift_card_viewed",
      );
      await click(page, press(page, "Events", "Record a plan with an email address"));
      await expect(section(page, "Events").getByRole("status")).toContainText(
        "Recorded plan_selected, and dropped",
      );
      const dropped = listed(page, "Dropped");
      await expect(dropped.getByRole("heading", { level: 3 })).toHaveText("Dropped (2)");
      await expect(listed(page, "Waiting").getByRole("heading", { level: 3 })).toHaveText(
        "Waiting (1)",
      );
      await expect(listed(page, "Waiting")).not.toContainText("visitor@example.test");
    },
  );

  test(
    "holds events while the network is down, then sends them once when it returns",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      await click(page, consentButton(page, "Accept demo analytics"));
      await click(page, press(page, "Network", "Offline"));
      await expect(section(page, "Network").getByRole("status")).toHaveText(
        "The network is down. Events are held and not sent.",
      );
      await click(page, press(page, "Events", "Choose the Pro plan"));
      await advance(page, 60_000);
      await expect.poll(() => itemsOf(listed(page, "Waiting"))).toEqual([PLAN]);
      await expect(section(page, "Requests")).toContainText("No request yet.");

      await click(page, press(page, "Network", "Online"));
      await deliver(page);
      await expect.poll(() => itemsOf(listed(page, "Held by the endpoint"))).toEqual([PLAN]);
      await expect(section(page, "Requests").locator(".tracking-requests > li")).toHaveCount(1);
    },
  );

  test(
    "waits as long as the endpoint asked when it is throttled, then delivers each event once",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      await click(page, consentButton(page, "Accept demo analytics"));
      await click(page, press(page, "Network", "Asked to wait"));
      await expect(section(page, "Network").getByRole("status")).toHaveText(
        `The endpoint answers 429 and asks the tracker to wait ${String(THROTTLE_RETRY_AFTER_SECONDS)} seconds.`,
      );
      await click(page, press(page, "Events", "Choose the Pro plan"));
      await deliver(page);
      const requests = section(page, "Requests").locator(".tracking-requests > li");
      await expect(requests).toHaveCount(1);
      await expect(requests.first()).toContainText("429 throttled");
      await expect(listed(page, "Held by the endpoint")).toContainText(
        "The endpoint holds no event.",
      );

      // Lifting the throttle does not shorten the wait the tracker was told.
      await click(page, press(page, "Network", "Online"));
      await advance(page, THROTTLE_RETRY_AFTER_SECONDS * 1000 - 1000);
      await expect(requests).toHaveCount(1);
      await advance(page, 1000);
      await advance(page, ANSWER_MS);
      await expect.poll(() => itemsOf(listed(page, "Held by the endpoint"))).toEqual([PLAN]);
      await expect(requests).toHaveCount(2);
    },
  );

  test(
    "withdraws consent: what was waiting and what the tracker stored are gone, and is never sent",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      await click(page, consentButton(page, "Accept demo analytics"));
      await click(page, press(page, "Events", "Choose the Pro plan"));
      await expect.poll(() => itemsOf(listed(page, "Waiting"))).toEqual([PLAN]);
      await openPreferences(page);
      await click(
        page,
        demoPreferences(page).getByRole("button", { name: "Withdraw and erase demo data" }),
      );
      await click(
        page,
        demoPreferences(page).getByRole("button", { name: "Yes, withdraw and erase demo data" }),
      );
      await expect(consentButton(page, "Accept demo analytics")).toBeVisible();
      await expect(listed(page, "Waiting")).toContainText("No event is waiting.");
      await expect(listed(page, "Stored by the tracker")).toContainText("Nothing is stored.");
      await advance(page, 60_000);
      await expect(section(page, "Requests")).toContainText("No request yet.");
    },
  );

  test("starts again with nothing held, and announces it each time", TAG, async ({ page }) => {
    await openDemo(page);
    await click(page, consentButton(page, "Accept demo analytics"));
    await click(page, press(page, "Events", "Choose the Pro plan"));
    await deliver(page);
    await expect.poll(() => itemsOf(listed(page, "Held by the endpoint"))).toEqual([PLAN]);
    const status = section(page, "What to try").getByRole("status");
    await click(page, section(page, "What to try").getByRole("button", { name: "Start again" }));
    await expect(status).toHaveText(
      "Started again. The tracker, its storage and the endpoint hold nothing.",
    );
    await expect(consentButton(page, "Accept demo analytics")).toBeVisible();
    await expect(listed(page, "Held by the endpoint")).toContainText(
      "The endpoint holds no event.",
    );
    await expect(section(page, "Requests")).toContainText("No request yet.");
    await expect(listed(page, "Stored by the tracker")).toContainText("Nothing is stored.");
    expect(await said(status)).toContain("Started again");
  });

  test("answers calls no tracker would make as the real endpoint does", TAG, async ({ page }) => {
    await openDemo(page);
    for (const label of [
      "Send text that is not JSON",
      "Send a batch over the size limit",
      "Send a batch with a write key the property does not have",
    ]) {
      await click(page, press(page, "Requests", label));
      await advance(page, ANSWER_MS);
    }
    const lines = section(page, "Requests").locator(".tracking-requests > li");
    await expect(lines).toHaveCount(3);
    await expect(lines.nth(0)).toContainText("400 body: is not JSON");
    await expect(lines.nth(1)).toContainText("413 body: over the cap of 65536 bytes");
    await expect(lines.nth(2)).toContainText("404 write key: unknown");
  });

  test(
    "words both consent components for the demo, in every state they take",
    TAG,
    async ({ page }) => {
      // Refuses the demo's write of its own consent record while the flag is set: a full or blocked store.
      await page.addInitScript(() => {
        const set = Reflect.get<Map<unknown, unknown>, "set">(Map.prototype, "set");
        Map.prototype.set = function (key, value) {
          if (key === "idg.tracking.consent.v1" && Reflect.get(window, "refuseConsent") === true) {
            throw new DOMException("refused", "QuotaExceededError");
          }
          return set.call(this, key, value);
        };
      });
      await openDemo(page);
      const seen: Record<string, string> = {};
      const record = async (state: string) => {
        seen[state] = `${await wordsOf(demoBanner(page))} ${await wordsOf(demoPreferences(page))}`;
      };

      await record("asking");
      await page.evaluate(() => Reflect.set(window, "refuseConsent", true));
      await click(page, consentButton(page, "Accept demo analytics"));
      await record("the banner could not save");
      await page.evaluate(() => Reflect.set(window, "refuseConsent", false));
      await click(page, consentButton(page, "Accept demo analytics"));
      await record("accepted");
      await openPreferences(page);
      await record("showing the preferences");
      await click(
        page,
        demoPreferences(page).getByRole("button", { name: "Withdraw and erase demo data" }),
      );
      await record("asked to confirm the withdrawal");
      await click(
        page,
        demoPreferences(page).getByRole("button", { name: "Yes, withdraw and erase demo data" }),
      );
      await record("erased");
      await page.evaluate(() => Reflect.set(window, "refuseConsent", true));
      await openPreferences(page);
      await click(page, demoPreferences(page).getByRole("switch"));
      await click(
        page,
        demoPreferences(page).getByRole("button", { name: "Save demo preferences" }),
      );
      await record("the preferences could not save");

      for (const [state, words] of Object.entries(seen)) {
        expect(words, state).not.toMatch(/this site|your browser|this browser/i);
      }
      expect(seen["showing the preferences"]).toContain("what this demo may record");
      expect(seen["the banner could not save"]).toContain(
        "could not be saved in the demo's memory",
      );
      expect(seen["asked to confirm the withdrawal"]).toContain(
        "erase what analytics stored in this demo's memory",
      );
      expect(seen.erased).toContain("what analytics stored in this demo's memory is erased");
      expect(seen["the preferences could not save"]).toContain(
        "could not be saved in the demo's memory",
      );
    },
  );

  test(
    "touches nothing of the page's: no request but its own scripts, and no use of fetch, beacon or storage",
    TAG,
    async ({ page, context }) => {
      // Wraps what a tracker would use, from before any script runs; what is wrapped still works.
      await page.addInitScript(() => {
        const touched: string[] = [];
        Object.assign(window, { touched, armed: false });
        const note = (name: string) => {
          if ((window as unknown as { armed: boolean }).armed) touched.push(name);
        };
        const wrapped = window.fetch.bind(window);
        window.fetch = (...args) => {
          note("fetch");
          return wrapped(...args);
        };
        const beacon = navigator.sendBeacon.bind(navigator);
        navigator.sendBeacon = (...args) => {
          note("sendBeacon");
          return beacon(...args);
        };
        for (const storage of [localStorage, sessionStorage]) {
          for (const method of ["getItem", "setItem", "removeItem", "clear", "key"] as const) {
            const original = storage[method].bind(storage) as (...args: string[]) => unknown;
            Object.defineProperty(storage, method, {
              value: (...args: string[]) => {
                note(`${storage === localStorage ? "local" : "session"}Storage.${method}`);
                return original(...args);
              },
            });
          }
        }
        const channel = window.BroadcastChannel;
        window.BroadcastChannel = class extends channel {
          constructor(name: string) {
            note("BroadcastChannel");
            super(name);
          }
        };
      });
      const sent: string[] = [];
      await openDemo(page);
      context.on("request", (request) =>
        sent.push(`${request.method()} ${new URL(request.url()).pathname}`),
      );
      await page.evaluate(() => {
        (window as unknown as { armed: boolean }).armed = true;
      });
      await click(page, consentButton(page, "Accept demo analytics"));
      await click(page, press(page, "Events", "Choose the Pro plan"));
      await click(page, press(page, "Events", "Start checkout"));
      await deliver(page);
      await click(page, press(page, "Events", "Join the newsletter"));
      await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
      await settle(page);
      await expect(
        section(page, "Requests").locator(".tracking-requests > li").filter({ hasText: "beacon" }),
      ).toHaveCount(1);
      await click(page, press(page, "Requests", "Send text that is not JSON"));
      await advance(page, ANSWER_MS);
      await openPreferences(page);
      await click(
        page,
        demoPreferences(page).getByRole("button", { name: "Withdraw and erase demo data" }),
      );
      await click(
        page,
        demoPreferences(page).getByRole("button", { name: "Yes, withdraw and erase demo data" }),
      );
      await click(page, section(page, "What to try").getByRole("button", { name: "Start again" }));

      expect(
        await page.evaluate(() => (window as unknown as { touched: string[] }).touched),
      ).toEqual([]);
      // Only the first drawing of a component asks for anything: its script, from the site's own build.
      expect(sent.filter((request) => !/^GET \/build\/[\w.-]+\.js$/.test(request))).toEqual([]);
    },
  );

  test.describe("in the build that tracks itself", () => {
    test.use({ baseURL: BACKEND_SITE });

    test(
      "leaves the site's own consent, queue and requests alone",
      TAG,
      async ({ page, context }) => {
        await fakeBackend(context);
        const sent: string[] = [];
        context.on("request", (request) => sent.push(`${request.method()} ${request.url()}`));
        await openDemo(page);
        const before = await page.evaluate(() => ({
          local: Object.entries(localStorage),
          session: Object.entries(sessionStorage),
        }));
        sent.length = 0;
        await click(page, consentButton(page, "Accept demo analytics"));
        await click(page, press(page, "Events", "Choose the Pro plan"));
        await deliver(page);
        await expect.poll(() => itemsOf(listed(page, "Held by the endpoint"))).toEqual([PLAN]);
        expect(
          await page.evaluate(() => ({
            local: Object.entries(localStorage),
            session: Object.entries(sessionStorage),
          })),
        ).toEqual(before);
        expect(before.local.map(([key]) => key)).not.toContain(CONSENT_KEY);
        // The site's own banner still asks: the demo's choice is not the visitor's choice here.
        await expect(page.locator("idg-consent-banner.site-consent")).toHaveAttribute("asking", "");
        expect(sent.filter((request) => /\.invalid|\/api\/ingest/.test(request))).toEqual([]);
      },
    );
  });

  test.describe("beside the site's own banner", () => {
    test.use({ baseURL: BACKEND_SITE });

    test(
      "names the demo's banner and its buttons so that they tell the two apart",
      TAG,
      async ({ page, context }) => {
        await fakeBackend(context);
        await openDemo(page);
        const site = page.locator("idg-consent-banner.site-consent");
        const names = async (banner: Locator) => {
          const tree = await banner.ariaSnapshot();
          return {
            region: /region "([^"]+)"/.exec(tree)?.[1],
            buttons: [...tree.matchAll(/button "([^"]+)"/g)].map((match) => match[1]),
          };
        };
        const [own, theirs] = [await names(demoBanner(page)), await names(site)];
        expect(own.region).toBe("Analytics in this demo");
        expect(theirs.region).toBe("Analytics choice");
        expect([...own.buttons].sort()).toEqual([
          "Accept demo analytics",
          "Choose for the demo",
          "Decline demo analytics",
        ]);
        expect([...theirs.buttons].sort()).toEqual(["Accept analytics", "Choose", "Decline"]);
      },
    );
  });

  for (const width of [390, 1440]) {
    test(
      `draws the page at ${String(width)}px without moving anything that was already drawn`,
      TAG,
      async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        // Only the shifts of what the demo draws or sits below: the site's own shell has one of its
        // own at a phone's width in a slow run (a button at the top grows by 4px), on every page alike.
        await page.addInitScript(() => {
          const shifts: number[] = [];
          Object.assign(window, { shifts });
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              const shift = entry as PerformanceEntry & {
                value: number;
                hadRecentInput: boolean;
                sources: { node: Node | null }[];
              };
              const inDemo = shift.sources.some(
                (source) => source.node instanceof Element && source.node.closest(".demo") !== null,
              );
              if (!shift.hadRecentInput && inDemo) shifts.push(shift.value);
            }
          }).observe({ type: "layout-shift", buffered: true });
        });
        await openDemo(page, { frozen: false });
        await expect(page.locator(".dashboard-figures > li")).toHaveCount(3);
        await expect(page.locator("idg-event-table")).toHaveClass(/hydrated/);
        const shifts = await page.evaluate(async () => {
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          );
          return (window as unknown as { shifts: number[] }).shifts;
        });
        expect(shifts).toEqual([]);
      },
    );
  }
});
