import type { Page } from "@playwright/test";
import { DESIGNS, LAYOUTS, UX_MODES, applyAxes } from "./axes";
import { expect, test } from "./fixtures";
import { clippedText, sidewaysScroll } from "./reflow";
import { setBrowserTextSize } from "./text-size";

// The profile is drawn only to a signed-in visitor, which the fixture page's visitor is not when it
// opens, so the sweep of every page at 200% (`reflow-200.browser.ts`) never sees it. Here it is
// signed in, its change of address both asked for and waiting, at the smallest phone with the
// browser's text at 200%, in every layout and UX mode, a design turning with each pair.

const NEW_EMAIL = "ada.lovelace.countess-of-lovelace@analytical-engine.example.com";

interface FixtureClient {
  signIn(input: { identifier: string; password: string }): Promise<unknown>;
  requestEmailChange(input: { email: string; password: string }): Promise<unknown>;
}

interface FixtureApi {
  readonly requests: readonly { readonly method: string; readonly path: string }[];
  holdNext(method: string, path: string): () => void;
}

interface Fixture {
  readonly api: FixtureApi;
  readonly client: FixtureClient;
  readonly makeClient: () => FixtureClient;
  readonly password: string;
}

/**
 * Signs the page's client in, after another client of the account has asked for a change of
 * address when `waiting`, so the profile finds it as it is drawn.
 */
async function signedIn(page: Page, waiting: string | undefined): Promise<void> {
  await page.goto("/fixtures/identity.html");
  await expect(page.locator("html[data-identity-ready]")).toHaveCount(1);
  await page.evaluate(async (email) => {
    const fixture = (window as unknown as { identityFixture: Fixture }).identityFixture;
    const credentials = { identifier: "ada", password: fixture.password };
    if (email !== undefined) {
      const other = fixture.makeClient();
      // The change is answered only once the page's own client has looked for one, as a slow
      // server answers it, should that client look before it signs in.
      const answer = fixture.api.holdNext("POST", "/api/account/email-change");
      await other.signIn(credentials);
      const asked = other.requestEmailChange({ email, password: fixture.password });
      const lookedUp = () =>
        fixture.api.requests.some(
          (request) => request.method === "GET" && request.path === "/api/email-changes",
        );
      for (let wait = 0; wait < 100 && !lookedUp(); wait += 1) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      answer();
      await asked;
    }
    await fixture.client.signIn(credentials);
  }, waiting);
  const profile = page.locator("#profile");
  await expect(
    profile.locator(waiting === undefined ? 'form[part="email"]' : '[part="email-pending"]'),
  ).toBeVisible();
}

/** The two boxes of the waiting change's buttons, which must not cover each other. */
function buttonsOverlap(page: Page): Promise<boolean> {
  return page.locator("#profile").evaluate((host) => {
    const [first, second] = Array.from(
      host.shadowRoot?.querySelectorAll('[part="email-resend"], [part="email-cancel"]') ?? [],
      (button) => button.getBoundingClientRect(),
    );
    if (first === undefined || second === undefined) return false;
    return (
      first.left < second.right &&
      second.left < first.right &&
      first.top < second.bottom &&
      second.top < first.bottom
    );
  });
}

for (const state of ["asked for", "waiting"] as const) {
  test(`idg-profile's change of address, ${state}, keeps its text whole and in the window at 320px with the browser's text at 200%, in every layout and UX mode`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 320, height: 800 });
    await signedIn(page, state === "waiting" ? NEW_EMAIL : undefined);
    await setBrowserTextSize(page, 200);
    const failures: string[] = [];
    let pair = 0;
    for (const layout of LAYOUTS) {
      for (const ux of UX_MODES) {
        const design = DESIGNS[pair % DESIGNS.length] ?? "classic";
        pair += 1;
        await applyAxes(page, { design, layout, ux });
        const where = `${design}/${layout}/${ux}`;
        const clipped = await clippedText(page);
        if (clipped.length > 0) failures.push(`${where}: ${clipped.join(", ")}`);
        const sideways = await sidewaysScroll(page);
        if (sideways > 0) failures.push(`${where}: scrolls sideways by ${String(sideways)}px`);
        if (await buttonsOverlap(page)) failures.push(`${where}: the buttons cover each other`);
      }
    }
    expect(failures).toEqual([]);
  });
}
