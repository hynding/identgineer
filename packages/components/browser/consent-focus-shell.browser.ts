import type { Page } from "@playwright/test";
import { LAYOUTS } from "./axes";
import { expect, test } from "./fixtures";
import { hydrated } from "./reflow";
import { openShell } from "./layout-shell-page";

// After a consent choice, focus goes back to what had it, else to the page's main landmark. In a
// page housed by idg-layout that landmark is drawn in the shell's shadow tree, and focus must reach
// it there and not fall to the page's body, in every layout.

/**
 * Puts a consent banner (inline, at the start of the shell's content) and a modal preferences panel
 * on the shell page, both on a consent object of the page's own that stores nothing.
 */
async function addConsent(page: Page): Promise<void> {
  await page.evaluate(() => {
    let status: { state: "unknown" | "granted" | "denied"; decidedAt: number | null } = {
      state: "unknown",
      decidedAt: null,
    };
    const listeners = new Set<(next: typeof status) => void>();
    const set = (state: typeof status.state): boolean => {
      status = { state, decidedAt: state === "unknown" ? null : Date.now() };
      for (const listener of listeners) listener(status);
      return true;
    };
    const consent = {
      get: () => status,
      grant: () => set("granted"),
      deny: () => set("denied"),
      reset: () => set("unknown"),
      onChange: (listener: (next: typeof status) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    const banner = document.createElement("idg-consent-banner");
    banner.id = "banner";
    banner.setAttribute("placement", "inline");
    const preferences = document.createElement("idg-consent-preferences");
    preferences.id = "preferences";
    preferences.modal = true;
    const content = document.getElementById("layouts");
    if (!content) throw new Error("the shell has no content section");
    content.before(banner, preferences);
    banner.consent = consent;
    preferences.consent = consent;
  });
  await hydrated(page);
}

/** Where focus is, as the chain of hosts and the element in the last shadow root. */
function focusChain(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const chain: string[] = [];
    let element: Element | null = document.activeElement;
    while (element) {
      chain.push(element.localName);
      element = element.shadowRoot?.activeElement ?? null;
    }
    return chain;
  });
}

for (const layout of LAYOUTS) {
  test.describe(`in the ${layout} layout`, () => {
    test("a choice in the banner leaves focus on the shell's main landmark, not the body", async ({
      page,
    }) => {
      await openShell(page, { layout });
      await addConsent(page);
      // Focus that came from nowhere the banner can give it back to.
      await page.locator("#banner").getByRole("button", { name: "Decline" }).focus();
      await page.keyboard.press("Enter");
      await expect(page.locator("#banner").locator('[part="banner"]')).toHaveCount(0);
      await expect.poll(() => focusChain(page)).toEqual(["idg-layout", "main"]);
    });

    test("saving in a modal preferences panel whose opener is gone leaves focus on the shell's main landmark", async ({
      page,
    }) => {
      await openShell(page, { layout });
      await addConsent(page);
      await page.evaluate(async () => {
        const opener = document.createElement("button");
        opener.textContent = "Privacy choices";
        document.getElementById("layouts")?.before(opener);
        opener.focus();
        await (document.getElementById("preferences") as HTMLIdgConsentPreferencesElement).open();
        opener.remove();
      });
      const save = page.locator("#preferences").getByRole("button", { name: "Save preferences" });
      await expect(save).toBeVisible();
      await save.focus();
      await page.keyboard.press("Enter");
      await expect(page.locator("#preferences").getByRole("dialog")).toBeHidden();
      await expect.poll(() => focusChain(page)).toEqual(["idg-layout", "main"]);
    });
  });
}
