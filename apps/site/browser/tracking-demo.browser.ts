import type { BrowserContext, Locator, Page } from "@playwright/test";
import { THROTTLE_RETRY_AFTER_SECONDS } from "../src/sandbox/mock-collector/limits";
import { BACKEND_SITE, fakeBackend } from "./backend";
import { BACKEND_ORIGIN } from "./port";
import { expect, test } from "./fixtures";
import { hydrated } from "./pages";
import { TRACKING_DEMO_TAG } from "./parts";
import {
  DEMO_PATH,
  advance,
  click,
  consentButton,
  demoBanner,
  key,
  demoPreferences,
  openPreferences,
  itemsOf,
  listed,
  openDemo,
  press,
  said,
  section,
  settle,
  touchesOf,
  visitEverything,
  watchTouches,
  wordsOf,
} from "./tracking-demo-page";

const TAG = { tag: TRACKING_DEMO_TAG };

const PLAN = "plan_selected /shop/ plan: pro";
const NEWSLETTER = "newsletter_joined /shop/";
const CONSENT_KEY = "idg.tracking.consent.v1";

/** The page becomes hidden, as it does when the visitor leaves it: the tracker sends what it holds by beacon. */
async function hideThePage(page: Page): Promise<void> {
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("pagehide"));
    Reflect.deleteProperty(document, "visibilityState");
  });
}

/** The tracker's flush interval and the endpoint's delay before it answers, which the page states. */
const FLUSH_MS = 3000;
const ANSWER_MS = 600;

/** The interval passes and the request is sent, then the endpoint answers: two moves, since the answer's timer is set by the first. */
async function deliver(page: Page): Promise<void> {
  await advance(page, FLUSH_MS);
  await advance(page, ANSWER_MS);
}

/** Reads of what the browser says of the visitor's wishes: the one global read the tracker is meant to make. */
const SIGNAL_READS =
  /^get (navigator\.(doNotTrack|globalPrivacyControl|msDoNotTrack)|window\.doNotTrack)$/;

/** A request for a file of the site's own: its page, its stylesheets and scripts, and its icon. */
const OWN_FILE =
  /^GET http:\/\/127\.0\.0\.1:\d+(\/sandbox\/tracking\/|\/assets\/[\w.-]+|\/build\/[\w.-]+\.js)$/;

/** What the site's own tracker, consent and sign-in use on a page of the build that tracks itself. */
const SITE_TRACKER_USES = [
  "get localStorage",
  "get sessionStorage",
  "get navigator.onLine",
  "get navigator.locks",
  "Storage.getItem(idg:variations:v1)",
  "Storage.getItem(idg.tracking.consent.v1)",
  "Storage.getItem(idg.tracking.session.v1)",
  "Storage.getItem(idg.tracking.queue.v1)",
  "Storage.getItem(idg.tracking.delivered.v1)",
  "new BroadcastChannel(identgineer-tracking)",
  "new BroadcastChannel(identgineer-identity)",
  "window.fetch",
];

/** A use that leaves a trace or sends something. */
const WRITES = /setItem|removeItem|clear|cookie|history|console|sendBeacon|XMLHttpRequest/;

/** Every request the browser makes from now on, as `METHOD origin+path`, for the whole of a test. */
function recordRequests(context: BrowserContext): string[] {
  const sent: string[] = [];
  context.on("request", (request) => {
    const { origin, pathname } = new URL(request.url());
    sent.push(`${request.method()} ${origin}${pathname}`);
  });
  return sent;
}

/** Everything a visitor does in the demo, from the first accept to starting again, with the page hidden twice. */
async function wholeVisit(page: Page): Promise<void> {
  await openDemo(page);
  await visitEverything(page);
  await click(page, press(page, "Network", "Online"));
  // What waited out the throttle and the network that was down leaves, and one more event is left waiting.
  await advance(page, THROTTLE_RETRY_AFTER_SECONDS * 1000);
  await deliver(page);
  await click(page, press(page, "Events", "Join the newsletter"));
  await hideThePage(page);
  await settle(page);
  await expect(
    section(page, "Requests").locator(".tracking-requests > li").filter({ hasText: "beacon" }),
  ).not.toHaveCount(0);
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
  await hideThePage(page);
  await settle(page);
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
      const preferences = demoPreferences(page);
      await click(page, preferences.getByRole("switch"));
      await click(page, preferences.getByRole("button", { name: "Save demo preferences" }));
      await record("saved with analytics off");
      await openPreferences(page);
      await click(page, preferences.getByRole("switch"));
      await click(page, preferences.getByRole("button", { name: "Save demo preferences" }));
      await record("saved with analytics on");
      await openPreferences(page);
      await click(page, preferences.getByRole("switch"));
      await page.keyboard.press("Escape");
      await settle(page);
      await record("a change dropped");
      await openPreferences(page);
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
      expect(seen["saved with analytics off"]).toContain(
        "Demo preferences saved. Analytics are off.",
      );
      expect(seen["saved with analytics on"]).toContain(
        "Demo preferences saved. Analytics are on.",
      );
      expect(seen["a change dropped"]).toContain("Changes were not saved.");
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

  for (const [signal, property, value] of [
    ["Global Privacy Control", "globalPrivacyControl", true],
    ["Do Not Track", "doNotTrack", "1"],
  ] as const) {
    test(
      `words what both consent components say of the ${signal} signal for the demo`,
      TAG,
      async ({ page }) => {
        await page.addInitScript(
          ([name, answer]) => {
            Object.defineProperty(Navigator.prototype, name, {
              configurable: true,
              get: () => answer,
            });
          },
          [property, value] as const,
        );
        await openDemo(page);
        await openPreferences(page);
        const words = `${await wordsOf(demoBanner(page))} ${await wordsOf(demoPreferences(page))}`;
        expect(words).not.toMatch(/this site|your browser|this browser/i);
        expect(words).toContain(
          `The browser's ${signal} signal is on, so analytics in this demo are off.`,
        );
        expect(words).toContain(
          `Analytics in this demo are off because the browser's ${signal} signal is on.`,
        );
      },
    );
  }

  test(
    "touches nothing of the page's, from the first script to the last: no request but its own files, and no use of fetch, beacon, storage, cookies, channels, locks, history or console",
    TAG,
    async ({ page, context }) => {
      await watchTouches(page);
      const sent = recordRequests(context);
      await wholeVisit(page);

      const touched = await touchesOf(page);
      // The one read of the page's storage is the variations bootstrap's, before the demo exists.
      expect(touched.filter((use) => !SIGNAL_READS.test(use))).toEqual([
        "get localStorage",
        "Storage.getItem(idg:variations:v1)",
      ]);
      // The privacy signals are read, as the tracker must, and read only.
      expect(touched.some((use) => SIGNAL_READS.test(use))).toBe(true);
      expect(sent.filter((request) => !OWN_FILE.test(request))).toEqual([]);
    },
  );

  test(
    "touches nothing of the page's under Global Privacy Control either, from the first script to the last: the held consent block, an event, a probe, the network, the preferences and starting again",
    TAG,
    async ({ page, context }) => {
      await page.addInitScript(() => {
        Object.defineProperty(Navigator.prototype, "globalPrivacyControl", {
          configurable: true,
          get: () => true,
        });
      });
      await watchTouches(page);
      const sent = recordRequests(context);
      await openDemo(page);
      await expect(demoBanner(page).locator('[part="signal-note"]')).toBeVisible();
      await click(page, press(page, "Events", "Choose the Pro plan"));
      await click(page, press(page, "Network", "Offline"));
      await click(page, press(page, "Network", "Online"));
      await openPreferences(page);
      await key(page, "Escape");
      await click(page, section(page, "What to try").getByRole("button", { name: "Start again" }));
      await hideThePage(page);
      await settle(page);
      const touched = await touchesOf(page);
      expect(touched.filter((use) => !SIGNAL_READS.test(use))).toEqual([
        "get localStorage",
        "Storage.getItem(idg:variations:v1)",
      ]);
      expect(sent.filter((request) => !OWN_FILE.test(request))).toEqual([]);
    },
  );

  test.describe("in the build that tracks itself", () => {
    test.use({ baseURL: BACKEND_SITE });

    test(
      "touches only what the site's own tracker does, from the first script to the last, and sends nothing of its own",
      TAG,
      async ({ page, context }) => {
        await fakeBackend(context);
        await watchTouches(page);
        const sent = recordRequests(context);
        await wholeVisit(page);
        const touched = await touchesOf(page);
        const own = touched.filter((use) => !SIGNAL_READS.test(use));
        // What the site's own tracker, consent and sign-in do on any page of this build, listed by name.
        expect([...new Set(own)].sort()).toEqual([...SITE_TRACKER_USES].sort());
        // Nothing is written or sent by the page's own means, by the demo or by the site: it is the
        // site's one refresh of its session, which a request below accounts for, and no more.
        expect(own.filter((use) => WRITES.test(use))).toEqual([]);
        expect(sent.filter((request) => !OWN_FILE.test(request))).toEqual([
          `POST ${BACKEND_ORIGIN}/api/auth/refresh`,
        ]);
        expect(own.filter((use) => use === "window.fetch")).toHaveLength(1);
      },
    );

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

  // The page's own scripts are held back until the page has been painted and scrolled to the place
  // being watched, so that what the script draws is drawn where a visitor could be looking at it.
  /**
   * Opens the page with its script held back, scrolls to `target`, lets the script run, and returns
   * every layout shift of the whole page, whatever its source, and how far the page was scrolled.
   * With a `signal`, the browser says it is on, as a visitor with that setting is told by it.
   */
  async function shiftsWhenScriptRuns(
    page: Page,
    target: string,
    signal?: { readonly property: string; readonly value: unknown },
  ): Promise<{ shifts: unknown[]; before: number; scrolled: number }> {
    if (signal !== undefined) {
      await page.addInitScript(
        ([name, answer]) => {
          Object.defineProperty(Navigator.prototype, name, {
            configurable: true,
            get: () => answer,
          });
        },
        [signal.property, signal.value] as const,
      );
    }
    // Every shift of the whole page counts, whatever its source, from the moment the script is let go:
    // the entries are kept as they come, with the time of each. What the shell moves while it loads, before
    // that, is not what is claimed (issue 112).
    await page.addInitScript(() => {
      const shifts: { at: number; value: number; sources: string[] }[] = [];
      Object.assign(window, { shifts });
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const shift = entry as PerformanceEntry & {
            value: number;
            hadRecentInput: boolean;
            sources: { node: Node | null }[];
          };
          if (shift.hadRecentInput) continue;
          shifts.push({
            at: entry.startTime,
            value: shift.value,
            sources: shift.sources.map((source) =>
              source.node instanceof Element
                ? source.node.localName + (source.node.id === "" ? "" : `#${source.node.id}`)
                : "none",
            ),
          });
        }
      }).observe({ type: "layout-shift", buffered: true });
    });
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/build/**", async (route) => {
      await held;
      await route.continue();
    });
    await page.goto(DEMO_PATH, { waitUntil: "commit" });
    await page.waitForFunction(
      () => performance.getEntriesByName("first-contentful-paint").length > 0,
    );
    await expect(page.locator("idg-consent-banner")).toBeVisible();
    await page.evaluate((place) => {
      if (place === "top") return;
      if (place === "bottom") window.scrollTo(0, document.documentElement.scrollHeight);
      else document.querySelector(place)?.scrollIntoView({ block: "start" });
    }, target);
    const before = await page.evaluate(() => scrollY);
    // The scroll happened, wherever the place is: a place that stays at the top watches nothing.
    if (target === "top") expect(before).toBe(0);
    else expect(before, `the page scrolled to ${target}`).toBeGreaterThan(0);
    await page.evaluate(() => {
      Object.assign(window, { released: performance.now() });
    });
    release();
    await hydrated(page, "site-tracking-demo-page");
    await expect(page.locator("idg-event-table")).toHaveClass(/hydrated/);
    // What the script drew in the question's place: its buttons, or under a signal the line saying it is honoured.
    if (signal === undefined) {
      await expect(demoBanner(page).getByRole("button").first()).toBeEnabled();
    } else {
      await expect(demoBanner(page).locator('[part="signal-note"]')).toBeVisible();
    }
    const after = await page.evaluate(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return {
        shifts: (window as unknown as { shifts: { at: number }[]; released: number }).shifts.filter(
          (shift) => shift.at >= (window as unknown as { released: number }).released,
        ),
        scrolled: scrollY,
      };
    });
    return { shifts: after.shifts, before, scrolled: after.scrolled };
  }

  const VIEWPORTS = [
    [390, 844],
    [1024, 768],
    [1440, 900],
  ] as const;

  for (const [width, height] of VIEWPORTS) {
    for (const target of ["top", "#tracking-consent", "#tracking-dashboard", "bottom"] as const) {
      test(
        `moves nothing when its script runs, at ${String(width)}x${String(height)} with ${target === "top" ? "the top" : target === "bottom" ? "the bottom" : target} in view: not a block, not the footer`,
        TAG,
        async ({ page }) => {
          await page.setViewportSize({ width, height });
          const { shifts, before, scrolled } = await shiftsWhenScriptRuns(page, target);
          expect(shifts).toEqual([]);
          expect(scrolled).toBe(before);
        },
      );
    }
  }

  // Under a browser privacy signal the script replaces the consent question with the line saying the
  // signal is honoured. What is below, and in view, must not move for it.
  for (const [signal, property, value] of [
    ["Global Privacy Control", "globalPrivacyControl", true],
    ["Do Not Track", "doNotTrack", "1"],
  ] as const) {
    for (const [width, height] of VIEWPORTS) {
      for (const place of ["#tracking-network", "#tracking-consent"] as const) {
        test(
          `moves nothing when its script runs under ${signal}, at ${String(width)}x${String(height)} with ${place} in view`,
          TAG,
          async ({ page }) => {
            await page.setViewportSize({ width, height });
            const { shifts, before, scrolled } = await shiftsWhenScriptRuns(page, place, {
              property,
              value,
            });
            expect(shifts).toEqual([]);
            expect(scrolled).toBe(before);
          },
        );
      }
    }
  }

  // The consent block's height is held under a signal (the question was taller than the line that
  // replaces it). A window that changes in height only, as a phone's does when its address bar hides,
  // moves nothing; one that changes in width lays the page out again and lets the hold go; and
  // starting again keeps it, so that nothing jumps there either.
  test.describe("under Global Privacy Control, with the consent block held", () => {
    const BLOCK = { width: 390, height: 844 } as const;

    async function openUnderSignal(page: Page): Promise<void> {
      await page.addInitScript(() => {
        Object.defineProperty(Navigator.prototype, "globalPrivacyControl", {
          configurable: true,
          get: () => true,
        });
      });
      await page.setViewportSize(BLOCK);
      await openDemo(page, { frozen: false });
      await expect(demoBanner(page).locator('[part="signal-note"]')).toBeVisible();
    }

    /** Where the block's boxes are, from the consent heading, which a line said above it (the restart's) may move. */
    function boxes(page: Page): Promise<{
      bannerHeight: number;
      choicesButton: number;
      network: number;
      dashboard: number;
    }> {
      return page.evaluate(() => {
        const top = (selector: string): number => {
          const element = document.querySelector(selector);
          if (!element) throw new Error(`${selector} is not drawn`);
          const heading = document.querySelector("#tracking-consent");
          if (!heading) throw new Error("the consent heading is not drawn");
          return Math.round(
            element.getBoundingClientRect().top - heading.getBoundingClientRect().top,
          );
        };
        const banner = document.querySelector(".tracking-consent idg-consent-banner");
        if (!banner) throw new Error("the demo's banner is not drawn");
        return {
          bannerHeight: Math.round(banner.getBoundingClientRect().height),
          choicesButton: top(".tracking-consent > idg-button"),
          network: top("#tracking-network"),
          dashboard: top("#tracking-dashboard"),
        };
      });
    }

    test(
      "keeps every box where it was when the window changes in height only",
      TAG,
      async ({ page }) => {
        await openUnderSignal(page);
        const drawn = await boxes(page);
        for (const height of [790, 900]) {
          await page.setViewportSize({ width: BLOCK.width, height });
          await page.evaluate(
            () =>
              new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
          );
          expect(await boxes(page), `at a height of ${String(height)}`).toEqual(drawn);
        }
      },
    );

    test("lets the hold go when the window changes in width", TAG, async ({ page }) => {
      await openUnderSignal(page);
      const drawn = await boxes(page);
      await page.setViewportSize({ width: BLOCK.width + 10, height: BLOCK.height });
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      expect((await boxes(page)).bannerHeight).toBeLessThan(drawn.bannerHeight - 50);
    });

    test("keeps every box where it was when it is started again", TAG, async ({ page }) => {
      await openUnderSignal(page);
      const drawn = await boxes(page);
      await page.getByRole("button", { name: "Start again", exact: true }).click();
      await expect(page.locator(".demo-restarted span")).toBeVisible();
      await expect(demoBanner(page).locator('[part="signal-note"]')).toBeVisible();
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      expect(await boxes(page)).toEqual(drawn);
    });
  });
});
