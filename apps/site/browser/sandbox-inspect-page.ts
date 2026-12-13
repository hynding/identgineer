import type { Locator, Page } from "@playwright/test";
import { expect } from "./fixtures";
import { hydrated } from "./pages";
import { TOKEN_MANIFEST } from "@identgineer/tokens/manifest";
import { expectedTokens, type Look } from "./token-expectations";

// What the token inspector's browser suites share: opening the page with the inspector open or
// closed, and reading what it shows.

/** The sandbox's address with the inspector open, in the first component's start. */
export const INSPECTING = "/sandbox/#v=1&component=idg-button&inspect=1";
/** The same with the inspector closed, which is the default. */
export const CLOSED = "/sandbox/#v=1&component=idg-button";

export const disclosure = (page: Page): Locator => page.locator("details.sandbox-inspect-body");
export const box = (page: Page): Locator => page.locator(".sandbox-inspect-box");
export const rows = (page: Page): Locator => box(page).locator(".inspect-row");

/** Opens the sandbox at an address and waits until the page has hydrated, without waiting for the frame. */
export async function openPage(page: Page, address: string): Promise<void> {
  await page.goto(address);
  await hydrated(page, "site-sandbox-page");
}

/** Opens the sandbox with the inspector open and waits until its tokens are drawn. */
export async function openInspector(page: Page, address = INSPECTING): Promise<void> {
  await openPage(page, address);
  await expect(rows(page).first()).toBeVisible();
}

/** The address of the sandbox with the preview in a look, and the inspector open. */
export function inspectingIn(look: Look): string {
  const axes = (Object.keys(look) as (keyof Look)[])
    .map((axis) => `preview.${axis}=${look[axis]}`)
    .join("&");
  return `/sandbox/#v=1&component=idg-button&${axes}&inspect=1`;
}

/** The value each token is shown with, by its name. */
export function shownValues(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll(".sandbox-inspect-box .inspect-row")].map((row) => [
        row.querySelector("dt")?.textContent ?? "",
        row.querySelector(".inspect-value code")?.textContent ?? "",
      ]),
    ),
  );
}

/** The tokens the manifest says are a colour, a shadow or a gradient, with the property that resolves each. */
const RESOLVED_PROPERTY = { colour: "color", shadow: "box-shadow", gradient: "background-image" };
export const RESOLVABLE: { name: string; property: string }[] = [];
for (const group of TOKEN_MANIFEST) {
  for (const token of group.tokens) {
    if ("kind" in token) {
      RESOLVABLE.push({ name: token.name, property: RESOLVED_PROPERTY[token.kind] });
    }
  }
}

/**
 * What each token's look writes for it, by name, as the panel shows it: the "written as" form where
 * a row has one, a plain hex or a value shown as written as it is, and, for a colour, shadow or
 * gradient shown as the browser resolves it with nothing beside it (the same thing in another
 * notation), what the look writes where the browser draws that and the shown value alike, and the
 * shown value where it does not.
 */
export function writtenValues(page: Page, look: Look): Promise<Record<string, string>> {
  const expected = Object.fromEntries(expectedTokens(look));
  return page.evaluate(
    ({ expected: wanted, resolvable }) => {
      const properties = new Map(resolvable.map(({ name, property }) => [name, property]));
      const drawn = (property: string, value: string) => {
        const probe = document.createElement("div");
        probe.setAttribute("hidden", "");
        document.body.append(probe);
        probe.style.setProperty(property, value);
        const computed = getComputedStyle(probe).getPropertyValue(property);
        probe.remove();
        return computed;
      };
      return Object.fromEntries(
        [...document.querySelectorAll(".sandbox-inspect-box .inspect-row")].map((row) => {
          const name = row.querySelector("dt")?.textContent ?? "";
          const shown = row.querySelector(".inspect-value code")?.textContent ?? "";
          const note = row.querySelector(".inspect-written code")?.textContent;
          const property = properties.get(name);
          const hoped = wanted[name] ?? "";
          if (note !== undefined) return [name, note];
          if (
            property !== undefined &&
            shown !== hoped &&
            drawn(property, shown) === drawn(property, hoped)
          ) {
            return [name, hoped];
          }
          return [name, shown];
        }),
      );
    },
    { expected, resolvable: RESOLVABLE },
  );
}

/** The groups shown, each with its heading and the names under it. */
export function shownGroups(page: Page): Promise<{ label: string; names: string[] }[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll(".sandbox-inspect-box .inspect-group")].map((group) => ({
      label: group.querySelector("h3")?.textContent ?? "",
      names: [...group.querySelectorAll("dt")].map((name) => name.textContent),
    })),
  );
}

/** The look in words the inspector says its values are those of. */
export const saidLook = (page: Page): Promise<string> => page.locator(".inspect-look").innerText();

/** The scripts of the site's build the page asks for, by file, with what each holds, as they arrive. */
export function watchBuildScripts(page: Page): Map<string, string> {
  const found = new Map<string, string>();
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (!url.pathname.startsWith("/build/") || !url.pathname.endsWith(".js")) return;
    void response.text().then((text) => found.set(url.pathname, text));
  });
  return found;
}

/** The files of the site's build whose text has the mark in it. */
export const holding = (scripts: Map<string, string>, mark: string): string[] =>
  [...scripts].filter(([, text]) => text.includes(mark)).map(([name]) => name);

/**
 * What only the inspector's own script holds: the end of the line that counts the tokens shown,
 * which no other script of the site has.
 */
export const INSPECTOR_SCRIPT_MARK = "tokens shown";

/** The inspector's stylesheet, which the page does not link: the inspector fetches it as it is opened. */
export const INSPECTOR_STYLESHEET = "/assets/sandbox-inspect.css";

/** The address's fragment, as the page has written it. */
export const fragment = (page: Page): string => new URL(page.url()).hash;

/** The summary that opens the inspector. */
export const toggle = (page: Page): Locator => disclosure(page).locator("summary");

/** Where an element is in the document and how large, whatever the page is scrolled to. */
export function documentBox(locator: Locator) {
  return locator.evaluate((element) => {
    const { left, top, width, height } = element.getBoundingClientRect();
    return { x: left + window.scrollX, y: top + window.scrollY, width, height };
  });
}
