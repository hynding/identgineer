import { readFileSync } from "node:fs";
import { generateBrandTheme, parseBrandKit } from "@identgineer/brand";
import { h, render } from "@stencil/vitest";
import { describe, expect, it, vi } from "vitest";
import "../button/button";
import "./brand-export";

// The writer of the guide is fetched when it is asked for; here the fetch fails, as it does when
// the network drops or the site was deployed again since the page was loaded.
vi.mock("./brand-export-guide", () => ({
  loadGuideWriter: () =>
    Promise.reject(new TypeError("Failed to fetch dynamically imported module")),
}));

const FIXTURES = new URL("../../../../brand/src/__fixtures__/", import.meta.url);
const result = parseBrandKit(
  JSON.parse(readFileSync(new URL("harbour-lights.kit.json", FIXTURES), "utf8")),
);
if (!result.ok) throw new Error("the fixture kit is not a kit");
const THEME = generateBrandTheme(result.kit);

describe("idg-brand-export when the guide's writer cannot be loaded", () => {
  it("tells the visitor to reload the page, downloads nothing and fires no idgDownload", async () => {
    const created = vi.spyOn(URL, "createObjectURL");
    const { root, waitForChanges } = await render(<idg-brand-export theme={THEME} />);
    const events: unknown[] = [];
    root.addEventListener("idgDownload", (event) => events.push((event as CustomEvent).detail));
    const shadow = root.shadowRoot;
    const button = shadow?.querySelector<HTMLElement>('[data-action="download-guide"]');
    button?.click();
    const said = () =>
      (shadow?.querySelector('[role="status"]')?.textContent ?? "").replaceAll(/\s+/g, " ").trim();
    for (let tries = 0; tries < 100 && said() === ""; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      await waitForChanges();
    }
    expect(said()).toBe("The brand guide could not be prepared. Reload the page to try again.");
    expect(created).not.toHaveBeenCalled();
    expect(events).toHaveLength(0);
  });
});
