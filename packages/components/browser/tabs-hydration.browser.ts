import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { hydrated } from "./reflow";

// A page drawn on the server writes each tab's state on its host. When the page chooses another
// tab before the components load (a saved preference), the tabs it draws must say which one is
// selected, whatever the server wrote: the selected tab is the one tab stop, the only one with
// `aria-selected="true"`, and its panel is the one shown.
const PAGE = "/fixtures/tabs-prerendered.html";

interface TabState {
  value: string;
  ariaSelected: string | null;
  tabindex: string | null;
  ariaDisabled: string | null;
}

function tabStates(page: Page, list: string): Promise<TabState[]> {
  return page.locator(`#${list} idg-tab`).evaluateAll((tabs) =>
    tabs.map((tab) => ({
      value: tab.getAttribute("value") ?? "",
      ariaSelected: tab.getAttribute("aria-selected"),
      tabindex: tab.getAttribute("tabindex"),
      ariaDisabled: tab.getAttribute("aria-disabled"),
    })),
  );
}

function shownPanels(page: Page, list: string): Promise<string[]> {
  return page
    .locator(`#${list} idg-tab-panel`)
    .evaluateAll((panels) =>
      panels
        .filter((panel) => !(panel as HTMLElement).hidden)
        .map((panel) => panel.getAttribute("value") ?? ""),
    );
}

test.describe("idg-tabs drawn on the server", () => {
  test("selects the tab the page chose, not the one the server wrote, on every tab and panel", async ({
    page,
  }) => {
    await page.goto(PAGE);
    await hydrated(page);
    expect(await tabStates(page, "chosen")).toEqual([
      { value: "html", ariaSelected: "false", tabindex: "-1", ariaDisabled: null },
      { value: "react", ariaSelected: "true", tabindex: "0", ariaDisabled: null },
      { value: "vue", ariaSelected: "false", tabindex: "-1", ariaDisabled: null },
    ]);
    expect(await shownPanels(page, "chosen")).toEqual(["react"]);
    await page.locator("#chosen idg-tab[value=react]").focus();
    await expect(page.getByRole("tab", { name: "React", selected: true })).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("tab", { name: "Vue", selected: true })).toBeFocused();
    expect(await shownPanels(page, "chosen")).toEqual(["vue"]);
  });

  test("drops a disabled state the server wrote on a tab the page has enabled", async ({
    page,
  }) => {
    await page.goto(PAGE);
    await hydrated(page);
    expect(await tabStates(page, "enabled")).toEqual([
      { value: "free", ariaSelected: "true", tabindex: "0", ariaDisabled: null },
      { value: "team", ariaSelected: "false", tabindex: "-1", ariaDisabled: null },
    ]);
    await page.locator("#enabled idg-tab[value=free]").focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("tab", { name: "Team", selected: true })).toBeFocused();
  });
});
