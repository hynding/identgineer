import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { generateBrandTheme, parseBrandKit } from "@identgineer/brand/edit";
import { emitBrandThemeCss } from "@identgineer/brand/emit";
import { emitBrandGuide } from "@identgineer/brand/guide";
import { contrastRatio, relativeLuminance } from "@identgineer/tokens";
import { REGISTRY } from "@identgineer/variations";
import { expect, test } from "./fixtures";
import { hydrated } from "./pages";
import {
  DEMO_PATH,
  arrived,
  choose,
  editor,
  editorField,
  looks,
  editBrandButton,
  editorHeading,
  openDemo,
  openDemoFirstState,
  region,
  regionProperties,
  saveKit,
  saveWithPrimary,
  startNewKit,
  savedSwatches,
  coloursDisclosure,
  drawnLogos,
  exportDisclosure,
  logoGroup,
  openExport,
  uploadLogo,
} from "./brand-demo-page";
import { test as failureTest } from "./brand-demo-load-failure";
import { EXAMPLE_KIT, EXAMPLE_THEME } from "../src/sandbox/brand-demo/example-kit";
import { BRAND_DEMO_TAG } from "./parts";
import { touchesOf, watchTouches } from "./tracking-demo-page";

const TAG = { tag: BRAND_DEMO_TAG };

/** The id of the last variation of a dimension, which is not the one a new session starts with. */
function otherThanDefault(dimension: "design" | "layout" | "ux"): string {
  const { variations, defaultId } = REGISTRY[dimension];
  const other = variations.map((variation) => variation.id).filter((id) => id !== defaultId);
  return other.at(-1) ?? defaultId;
}

const HARBOUR_ACCENT = "#0f766e";

function uses(page: import("@playwright/test").Page) {
  return touchesOf(page);
}

test.describe("the brand demo", () => {
  test(
    "begins with the example kit: the region wears its theme from the page's stylesheet, the editor holds it, and the page says it is a demonstration",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      await expect(page.getByText("Nothing you do here is sent to any server")).toBeVisible();
      await expect(editorField(page, "Name")).toHaveValue("Harbour Coffee");
      await expect(editorField(page, "Primary colour")).toHaveValue(HARBOUR_ACCENT);
      await expect(page.locator(".brand-kits li")).toHaveCount(1);
      // The editor's form has no width of its own, so without the guidelines beside it the host takes the column.
      const editorBox = await editor(page).boundingBox();
      const stageBox = await page.locator(".demo-stage").boundingBox();
      expect(editorBox?.width).toBe(stageBox?.width);
      const properties = await regionProperties(page);
      expect(properties["--idg-color-accent"]).toBe(HARBOUR_ACCENT);
      expect(await looks(page)).toEqual({
        region: [
          ["data-design", REGISTRY.design.defaultId],
          ["data-layout", REGISTRY.layout.defaultId],
          ["data-scheme", "light"],
          ["data-theme", "harbour-coffee"],
          ["data-ux", REGISTRY.ux.defaultId],
        ],
        root: expect.any(Array) as unknown,
      });
    },
  );

  test(
    "shows the editor's live guidelines on request only, follows what is typed in them, and hides them again when the demo starts again",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      const guidelines = page.getByRole("article", { name: "Brand guidelines" });
      await expect(guidelines).toHaveCount(0);
      await page.getByRole("button", { name: "Show the live guidelines", exact: true }).click();
      await expect(guidelines.getByRole("heading", { name: "Harbour Coffee" })).toBeVisible();
      await editorField(page, "Name").fill("Harbour Tea");
      await expect(guidelines.getByRole("heading", { name: "Harbour Tea" })).toBeVisible();
      await page.getByRole("button", { name: "Hide the live guidelines", exact: true }).click();
      await expect(guidelines).toHaveCount(0);
      await page.getByRole("button", { name: "Show the live guidelines", exact: true }).click();
      await expect(guidelines).toBeVisible();
      await page.getByRole("button", { name: "Start again", exact: true }).click();
      await expect(guidelines).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Show the live guidelines", exact: true }),
      ).toBeVisible();
    },
  );

  test(
    "draws the saved kit's export on request only, and closes it again when the demo starts again",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      await expect(exportDisclosure(page)).not.toHaveAttribute("open", "");
      await expect(page.locator("idg-brand-export")).toHaveCount(0);
      await exportDisclosure(page).locator("summary").click();
      await expect(page.locator("idg-brand-export")).toBeVisible();
      await exportDisclosure(page).locator("summary").click();
      await expect(page.locator("idg-brand-export")).toHaveCount(0);
      await openExport(page);
      await page.getByRole("button", { name: "Start again", exact: true }).click();
      await expect(exportDisclosure(page)).not.toHaveAttribute("open", "");
      await expect(page.locator("idg-brand-export")).toHaveCount(0);
    },
  );

  test(
    "draws the saved kit's colours on request only, across the column, and closes them again when the demo starts again",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      await expect(coloursDisclosure(page)).not.toHaveAttribute("open", "");
      await expect(savedSwatches(page)).toHaveCount(0);
      await coloursDisclosure(page).locator("summary").click();
      await expect(savedSwatches(page)).toBeVisible();
      const swatches = await savedSwatches(page).boundingBox();
      const stage = await page.locator(".demo-stage").boundingBox();
      expect(swatches?.width).toBe(stage?.width);
      await coloursDisclosure(page).locator("summary").click();
      await expect(savedSwatches(page)).toHaveCount(0);
      await coloursDisclosure(page).locator("summary").click();
      await expect(savedSwatches(page)).toBeVisible();
      await page.getByRole("button", { name: "Start again", exact: true }).click();
      await expect(coloursDisclosure(page)).not.toHaveAttribute("open", "");
      await expect(savedSwatches(page)).toHaveCount(0);
    },
  );

  test(
    "follows a save: the primary colour reaches the region as custom properties, the list, the swatches and the export, and starting again brings back the example",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      const before = await regionProperties(page);
      await saveWithPrimary(page, "#7c3aed");
      const after = await regionProperties(page);
      expect(after["--idg-color-accent"]).toBe("#7c3aed");
      expect(after).not.toEqual(before);
      // Every property the page wrote is a design token of the package's theme, and nothing else.
      expect(
        Object.keys(after).every((name) => name.startsWith("--idg-") || name === "color-scheme"),
      ).toBe(true);
      await expect(page.locator(".brand-kits li")).toHaveCount(1);
      await expect(await openExport(page)).toContainText("#7c3aed");
      await coloursDisclosure(page).locator("summary").click();
      await expect(savedSwatches(page)).toContainText("#7c3aed");

      await page.getByRole("button", { name: "Start again", exact: true }).click();
      await expect(page.locator(".demo-restarted")).toHaveText(
        "Started again. Only the example kit is left, and the preview is as it was.",
      );
      expect(await regionProperties(page)).toEqual(before);
      await expect(editorField(page, "Primary colour")).toHaveValue(HARBOUR_ACCENT);
    },
  );

  test(
    "draws the saved kit's logo and mark in that kit's light scheme, on a surface of its own, in either scheme of the page",
    TAG,
    async ({ page }) => {
      const logos = page.locator(".brand-logos");
      const worn = () =>
        logos.evaluate((element) => {
          const style = getComputedStyle(element);
          return {
            accent: style.getPropertyValue("--idg-color-accent").trim(),
            surface: style.getPropertyValue("--idg-color-surface").trim(),
            scheme: style.colorScheme,
            painted: style.backgroundColor !== "rgba(0, 0, 0, 0)",
          };
        });
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        await openDemo(page);
        const example = await worn();
        expect(example, colorScheme).toEqual({
          accent: HARBOUR_ACCENT,
          // The region is in the light scheme until its look is changed.
          surface: (await regionProperties(page))["--idg-color-surface"],
          scheme: "light",
          painted: true,
        });
        await saveWithPrimary(page, "#7c3aed");
        const saved = await worn();
        expect(saved.accent, colorScheme).toBe("#7c3aed");
        expect(saved.scheme, colorScheme).toBe("light");
        expect(saved.surface, colorScheme).toBe(
          (await regionProperties(page))["--idg-color-surface"],
        );
        await page.getByRole("button", { name: "Start again", exact: true }).click();
        await expect.poll(worn).toEqual(example);
      }
    },
  );

  test(
    "starts again with the preview's look as a new session has it: its four controls and the region's attributes",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      const before = await looks(page);
      const initial = {
        "Design of the preview": REGISTRY.design.defaultId,
        "Layout of the preview": REGISTRY.layout.defaultId,
        "UX mode of the preview": REGISTRY.ux.defaultId,
        "Colour scheme of the preview": "light",
      };
      const chosen = {
        "Design of the preview": otherThanDefault("design"),
        "Layout of the preview": otherThanDefault("layout"),
        "UX mode of the preview": otherThanDefault("ux"),
        "Colour scheme of the preview": "dark",
      };
      for (const [control, value] of Object.entries(chosen)) await choose(page, control, value);
      await expect(region(page)).toHaveAttribute("data-scheme", "dark");
      expect((await looks(page)).region).not.toEqual(before.region);
      for (const [control, value] of Object.entries(chosen)) {
        await expect(page.getByRole("combobox", { name: control, exact: true })).toHaveValue(value);
      }

      await page.getByRole("button", { name: "Start again", exact: true }).click();
      await expect(page.locator(".demo-restarted")).toContainText("Started again.");
      expect((await looks(page)).region).toEqual(before.region);
      for (const [control, value] of Object.entries(initial)) {
        await expect(page.getByRole("combobox", { name: control, exact: true })).toHaveValue(value);
      }
    },
  );

  test(
    "keeps what was typed when the kit already being edited is chosen again, and says so; another kit starts the editor over",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      await editorField(page, "Name").fill("Typed but not saved");
      await page.getByRole("button", { name: /^Edit Harbour Coffee/ }).click();
      await expect(page.locator(".brand-said")).toHaveText("Already editing Harbour Coffee.");
      await expect(editorField(page, "Name")).toHaveValue("Typed but not saved");
      await startNewKit(page);
      await editorField(page, "Name").fill("Second");
      await editorField(page, "Theme id").fill("second");
      await editorField(page, "Primary colour").fill("#aa2244");
      await saveKit(page);
      await page.getByRole("button", { name: /^Edit Harbour Coffee/ }).click();
      await expect(page.locator(".brand-said")).toHaveText("Editing Harbour Coffee.");
      await expect(editorField(page, "Name")).toHaveValue("Harbour Coffee");
    },
  );

  test(
    "keeps the last theme it could show, and says so in its status, when the page refuses a theme",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      const before = await regionProperties(page);
      // A guard that refuses the theme of the violet primary colour, and every other it lets be read.
      await page.evaluate(() => {
        const host = document.querySelector("site-brand-demo-page") as unknown as {
          themeGuard: (theme: {
            document: { light: { color: { accent: { $value: string } } } };
          }) => void;
        };
        host.themeGuard = (theme) => {
          if (theme.document.light.color.accent.$value.toLowerCase() === "#7c3aed") {
            throw new Error("a theme the emitter does not write");
          }
        };
      });
      await saveWithPrimary(page, "#7c3aed");
      await expect(page.locator(".brand-said")).toContainText("could not be shown here");
      expect(await regionProperties(page)).toEqual(before);
      await expect(page.locator(".brand-kits li")).toHaveCount(1);
      // A kit it can read is shown again, and the status says nothing of the refusal.
      await saveWithPrimary(page, "#0f766e");
      await expect(page.locator(".brand-said")).not.toContainText("could not be shown here");
      expect((await regionProperties(page))["--idg-color-accent"]).toBe(HARBOUR_ACCENT);
    },
  );

  test(
    "holds at most five kits: the new kit button is disabled when the store is full",
    TAG,
    async ({ page }) => {
      test.setTimeout(60_000);
      await openDemo(page);
      for (let made = 2; made <= 5; made += 1) {
        await startNewKit(page);
        await editorField(page, "Name").fill(`Kit number ${String(made)}`);
        await editorField(page, "Theme id").fill(`kit-number-${String.fromCharCode(96 + made)}`);
        await editorField(page, "Primary colour").fill("#2244aa");
        await saveKit(page);
      }
      await expect(page.locator(".brand-kits li")).toHaveCount(5);
      await expect(page.getByRole("button", { name: "New kit", exact: true })).toBeDisabled();
    },
  );

  test(
    "gives the region a look of its own, and leaves the page's, the address and the browser's storage alone",
    TAG,
    async ({ page }) => {
      await watchTouches(page);
      await openDemo(page);
      const rootBefore = (await looks(page)).root;
      const address = page.url();
      for (const [control, option] of [
        ["Design of the preview", otherThanDefault("design")],
        ["Layout of the preview", otherThanDefault("layout")],
        ["UX mode of the preview", otherThanDefault("ux")],
        ["Colour scheme of the preview", "dark"],
      ] as const) {
        await choose(page, control, option);
      }
      await expect(region(page)).toHaveAttribute("data-scheme", "dark");
      const seen = await looks(page);
      expect(seen.region.map(([name]) => name)).toEqual([
        "data-design",
        "data-layout",
        "data-scheme",
        "data-theme",
        "data-ux",
      ]);
      expect(Object.fromEntries(seen.region)).toMatchObject({
        "data-design": otherThanDefault("design"),
        "data-layout": otherThanDefault("layout"),
        "data-scheme": "dark",
        "data-ux": otherThanDefault("ux"),
      });
      expect(seen.root).toEqual(rootBefore);
      expect(page.url()).toBe(address);
      // The dark scheme is the dark block of the emitted theme: another background, set on the region.
      expect((await regionProperties(page))["--idg-color-bg"]).not.toBe("#f4fcfb");
      expect(await uses(page)).toEqual(["get localStorage", "Storage.getItem(idg:variations:v1)"]);
      await expect(region(page)).toBeVisible();
      await expect(editor(page)).toBeVisible();
    },
  );
});

/** The colours a pair of the package's used pairs are read from, as the region's custom properties give them. */
const TEXT_PAIRS = [
  ["text", "bg"],
  ["text", "bg-subtle"],
  ["text", "surface"],
  ["text-muted", "bg"],
  ["text-muted", "surface"],
  ["link", "bg"],
  ["on-accent", "accent"],
  ["on-accent-subtle", "accent-subtle"],
] as const;
const INDICATOR_PAIRS = [
  ["focus-ring", "bg"],
  ["border-strong", "bg"],
] as const;

// Colours chosen to be the hardest for a generator: the extremes of lightness, a colour as bright as
// text can be, and mid greys, where a text colour needs the most adjustment.
const EXTREME_PRIMARIES = [
  "#ffffff",
  "#000000",
  "#ffff00",
  "#808080",
  "#fefefe",
  "#0000ff",
] as const;

/** A colour as `#rrggbb`, from what the browser computes. */
async function drawnColours(page: import("@playwright/test").Page) {
  const names = [...new Set([...TEXT_PAIRS, ...INDICATOR_PAIRS].flat())];
  return page.evaluate((names) => {
    const hex = (value: string): string => {
      const channels = /\d+(\.\d+)?/g;
      const [red = 0, green = 0, blue = 0] = (value.match(channels) ?? []).map(Number);
      return `#${[red, green, blue].map((n) => Math.round(n).toString(16).padStart(2, "0")).join("")}`;
    };
    const region = document.querySelector(".brand-region");
    const inner = document
      .querySelector(".brand-region idg-button[variant='primary']")
      ?.shadowRoot?.querySelector("button");
    if (region === null || inner === null || inner === undefined) throw new Error("not drawn");
    const read = (element: Element) => getComputedStyle(element);
    return {
      region: { text: hex(read(region).color), background: hex(read(region).backgroundColor) },
      primary: { text: hex(read(inner).color), background: hex(read(inner).backgroundColor) },
      properties: Object.fromEntries(
        names.map((name) => [
          name,
          hex(
            (() => {
              const probe = document.createElement("i");
              probe.style.color = `var(--idg-color-${name})`;
              region.append(probe);
              const colour = getComputedStyle(probe).color;
              probe.remove();
              return colour;
            })(),
          ),
        ]),
      ),
    };
  }, names);
}

/** The scripts of the site's build the page asks for, by file, with what each holds, as they arrive. */
function watchBuildScripts(page: import("@playwright/test").Page): Map<string, string> {
  const found = new Map<string, string>();
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (!url.pathname.startsWith("/build/") || !url.pathname.endsWith(".js")) return;
    void response.text().then((text) => found.set(url.pathname, text));
  });
  return found;
}

/** What only the editor's own script holds: the name of its save button, which no other script of the site has. */
const EDITOR_SCRIPT_MARK = "Save brand kit";
/**
 * What only the brand generator's scripts hold: the header line its emitter writes at the top of the
 * stylesheet of a theme. No script the page loads at the start has it (the example theme is in the
 * page's stylesheet), so one that does is the generator, loaded early.
 */
const GENERATOR_SCRIPT_MARK = "Generated by @identgineer/tokens. Do not edit.";

const holding = (scripts: Map<string, string>, mark: string): string[] =>
  [...scripts].filter(([, text]) => text.includes(mark)).map(([name]) => name);

test.describe("the brand demo's editor, which is drawn on request", () => {
  test(
    "has no editor, and has asked for neither the editor's script nor the generator's, until a press asks for one",
    TAG,
    async ({ page }) => {
      const scripts = watchBuildScripts(page);
      await openDemoFirstState(page);
      await page.waitForLoadState("networkidle");
      await expect(editor(page)).toHaveCount(0);
      await expect(editorHeading(page)).toBeVisible();
      const atLoad = new Set(scripts.keys());
      expect(holding(scripts, EDITOR_SCRIPT_MARK)).toEqual([]);
      expect(holding(scripts, GENERATOR_SCRIPT_MARK)).toEqual([]);

      await editBrandButton(page).click();
      await expect(editor(page).getByRole("button", { name: "Save brand kit" })).toBeVisible();
      const arrivedAfter = [...scripts.keys()].filter((name) => !atLoad.has(name));
      expect(arrivedAfter.length).toBeGreaterThan(0);
      expect(
        holding(scripts, EDITOR_SCRIPT_MARK).every((name) => arrivedAfter.includes(name)),
      ).toBe(true);
      expect(holding(scripts, GENERATOR_SCRIPT_MARK).length).toBeGreaterThan(0);
      expect(
        holding(scripts, GENERATOR_SCRIPT_MARK).every((name) => arrivedAfter.includes(name)),
      ).toBe(true);
    },
  );

  test(
    "asked for by any of its three buttons, draws the editor on the kit that was asked for, says so, and moves focus to the editor's heading",
    TAG,
    async ({ page }) => {
      await openDemoFirstState(page);
      await page.getByRole("button", { name: /^Edit Harbour Coffee/ }).click();
      await expect(editorField(page, "Name")).toHaveValue("Harbour Coffee");
      await expect(page.locator(".brand-said")).toHaveText("Editing Harbour Coffee.");
      await expect(editorHeading(page)).toBeFocused();
      await expect(editBrandButton(page)).toHaveCount(0);

      await openDemoFirstState(page);
      await page.getByRole("button", { name: "New kit", exact: true }).click();
      await expect(editorField(page, "Name")).toHaveValue("");
      await expect(page.locator(".brand-said")).toHaveText("Editing a new kit.");
      await expect(editorHeading(page)).toBeFocused();

      await openDemoFirstState(page);
      await editBrandButton(page).click();
      await expect(editorField(page, "Name")).toHaveValue("Harbour Coffee");
      await expect(editorHeading(page)).toBeFocused();
    },
  );

  test(
    "shows that it is working while the editor loads, and leaves nothing to press twice",
    TAG,
    async ({ page }) => {
      await openDemoFirstState(page);
      await page.route("**/build/**", async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 600));
        await route.continue();
      });
      await editBrandButton(page).click();
      await expect(page.locator(".brand-said")).toHaveText("Loading the editor.");
      await expect(editBrandButton(page)).toHaveAttribute("aria-busy", "true");
      await expect(editor(page).getByRole("button", { name: "Save brand kit" })).toBeVisible();
      await expect(page.locator("idg-brand-editor")).toHaveCount(1);
      await expect(editorHeading(page)).toBeFocused();
    },
  );

  test(
    "starts again from the first state: the preview's look and the disclosures are as a new page has them, and the restart is announced, with no editor and no session",
    TAG,
    async ({ page }) => {
      await openDemoFirstState(page);
      const before = await looks(page);
      // Nothing but the look has changed, so that no session has been made yet: starting again still resets it.
      await choose(page, "Design of the preview", "pixel");
      await choose(page, "Colour scheme of the preview", "dark");
      await expect(region(page)).toHaveAttribute("data-design", "pixel");
      await page.getByRole("button", { name: "Start again", exact: true }).click();
      await expect(region(page)).toHaveAttribute("data-design", REGISTRY.design.defaultId);
      await expect(page.locator(".demo-restarted")).toContainText("Started again.");
      expect((await looks(page)).region).toEqual(before.region);
      await expect(
        page.getByRole("combobox", { name: "Design of the preview", exact: true }),
      ).toHaveValue(REGISTRY.design.defaultId);
      // Then the disclosures, which make the session, and the look once more.
      await choose(page, "Design of the preview", "pixel");
      await coloursDisclosure(page).locator("summary").click();
      await expect(savedSwatches(page)).toBeVisible();
      await exportDisclosure(page).locator("summary").click();
      await expect(page.locator("idg-brand-export")).toBeVisible();
      await expect(region(page)).toHaveAttribute("data-design", "pixel");

      await page.getByRole("button", { name: "Start again", exact: true }).click();
      await expect(region(page)).toHaveAttribute("data-design", REGISTRY.design.defaultId);
      await expect(page.locator(".demo-restarted")).toHaveText(
        "Started again. Only the example kit is left, and the preview is as it was.",
      );
      expect((await looks(page)).region).toEqual(before.region);
      await expect(
        page.getByRole("combobox", { name: "Design of the preview", exact: true }),
      ).toHaveValue(REGISTRY.design.defaultId);
      await expect(
        page.getByRole("combobox", { name: "Colour scheme of the preview", exact: true }),
      ).toHaveValue("light");
      await expect(coloursDisclosure(page)).not.toHaveAttribute("open", "");
      await expect(exportDisclosure(page)).not.toHaveAttribute("open", "");
      await expect(savedSwatches(page)).toHaveCount(0);
      await expect(editor(page)).toHaveCount(0);
    },
  );

  test(
    "does not say the kit is being edited, or draw its button as the current one, until the editor is drawn",
    TAG,
    async ({ page }) => {
      await openDemoFirstState(page);
      const edit = page.locator(".brand-kits idg-button");
      await expect(edit).toHaveAttribute("variant", "ghost");
      await expect(edit).not.toContainText("(editing)");
      await editBrandButton(page).click();
      await expect(editor(page)).toHaveCount(1);
      await expect(edit).toHaveAttribute("variant", "secondary");
      await expect(edit).toContainText("(editing)");
    },
  );

  for (const [width, height] of [
    [390, 844],
    [1024, 768],
  ] as const) {
    test(
      `keeps the button that was pressed where it was, and the other two that ask for the editor, while the status speaks and the editor loads, at ${String(width)}x${String(height)}`,
      TAG,
      async ({ page }) => {
        await page.setViewportSize({ width, height });
        await openDemoFirstState(page);
        const buttons = [
          page.locator("idg-button", { hasText: "Edit this brand" }),
          page.locator(".brand-kits idg-button"),
          page.locator("idg-button", { hasText: /^New kit$/ }),
        ];
        const corner = async (index: number) => {
          const box = await buttons[index]?.boundingBox();
          return box === null || box === undefined ? null : { x: box.x, y: box.y };
        };
        for (const [index, button] of buttons.entries()) {
          await openDemoFirstState(page);
          await button.scrollIntoViewIfNeeded();
          const before = await corner(index);
          await page.route("**/build/**", async (route) => {
            await new Promise((resolve) => setTimeout(resolve, 500));
            await route.continue().catch(() => undefined);
          });
          await button.click();
          await expect(page.locator(".brand-said")).toHaveText("Loading the editor.");
          expect(await corner(index), `button ${String(index)} while loading`).toEqual(before);
          await expect(editor(page)).toHaveCount(1);
          await page.unrouteAll({ behavior: "ignoreErrors" });
        }
      },
    );
  }

  test(
    "draws the saved kit's export and colours without the editor, once the generator has loaded",
    TAG,
    async ({ page }) => {
      await openDemoFirstState(page);
      await exportDisclosure(page).locator("summary").click();
      await expect(page.locator("idg-brand-export")).toBeVisible();
      await coloursDisclosure(page).locator("summary").click();
      await expect(savedSwatches(page)).toBeVisible();
      await expect(editor(page)).toHaveCount(0);
    },
  );
});

failureTest(
  "says honestly, when the browser could not fetch the editor, that a reload is what tries again, and a reload then works",
  TAG,
  async ({ page, problems }) => {
    await openDemoFirstState(page);
    // The browser keeps a module whose fetch failed, so a press cannot fetch it again: only a new page can.
    const loaded = new Set(
      await page.evaluate(() =>
        performance.getEntriesByType("resource").map((entry) => new URL(entry.name).pathname),
      ),
    );
    await page.route("**/build/**", async (route) => {
      const { pathname } = new URL(route.request().url());
      await (loaded.has(pathname) ? route.continue() : route.abort("internetdisconnected"));
    });
    const said = "The editor could not be loaded. Reload the page to try again.";
    await editBrandButton(page).click();
    await expect(page.locator(".brand-said")).toHaveText(said);
    await expect(editor(page)).toHaveCount(0);
    await expect(editBrandButton(page)).not.toHaveAttribute("aria-busy", "true");
    // Pressed again, the page says the same, which is still true, and nothing else has gone wrong.
    await editBrandButton(page).click();
    await expect(page.locator(".brand-said")).toHaveText(said);
    await coloursDisclosure(page).locator("summary").click();
    await expect(page.locator(".brand-said")).toHaveText(
      "The theme of the saved kit could not be loaded. Reload the page to try again.",
    );
    await choose(page, "Design of the preview", otherThanDefault("design"));
    await expect(region(page)).toHaveAttribute("data-design", otherThanDefault("design"));

    await page.unroute("**/build/**");
    await openDemo(page);
    await expect(editorField(page, "Name")).toHaveValue("Harbour Coffee");
    expect(problems).toEqual([]);
  },
);

test.describe("the generated theme on the page", () => {
  for (const scheme of ["light", "dark"] as const) {
    test(
      `keeps every pair of colours the components draw at its contrast in the ${scheme} scheme, whatever primary colour is saved`,
      TAG,
      async ({ page }) => {
        test.setTimeout(90_000);
        await openDemo(page);
        await choose(page, "Colour scheme of the preview", scheme);
        await arrived(page);
        const problems: string[] = [];
        // The example's own page colour, which a kit of another primary colour does not share: if
        // the saved theme did not reach the region, every ratio below would be the example's.
        const example = (await drawnColours(page)).properties.bg;
        for (const primary of EXTREME_PRIMARIES) {
          await saveWithPrimary(page, primary);
          await expect(region(page)).toHaveAttribute("data-scheme", scheme);
          await arrived(page);
          const drawn = await drawnColours(page);
          if (drawn.properties.bg === example)
            problems.push(`${primary}: the region still wears the example's page colour`);
          const pageLight = relativeLuminance(drawn.properties.bg ?? "#000000");
          const text = relativeLuminance(drawn.properties.text ?? "#000000");
          if ((scheme === "dark") !== pageLight < text) {
            problems.push(
              `${primary}: the ${scheme} scheme draws text ${text < pageLight ? "darker" : "lighter"} than its page`,
            );
          }
          const check = (what: string, first: string, second: string, minimum: number) => {
            const ratio = contrastRatio(first, second);
            if (ratio < minimum) {
              problems.push(
                `${primary} ${what}: ${ratio.toFixed(2)}:1 is below ${String(minimum)}:1`,
              );
            }
          };
          for (const [foreground, background] of TEXT_PAIRS) {
            check(
              `${foreground} on ${background}`,
              drawn.properties[foreground] ?? "",
              drawn.properties[background] ?? "",
              4.5,
            );
          }
          for (const [foreground, background] of INDICATOR_PAIRS) {
            check(
              `${foreground} on ${background}`,
              drawn.properties[foreground] ?? "",
              drawn.properties[background] ?? "",
              3,
            );
          }
          check("the region's text on its page", drawn.region.text, drawn.region.background, 4.5);
          check(
            "the primary button's text on its fill",
            drawn.primary.text,
            drawn.primary.background,
            4.5,
          );
        }
        expect(problems).toEqual([]);
      },
    );
  }
});

test.describe("the export of the saved kit", () => {
  test(
    "downloads the stylesheet the package emits for the saved kit, whole, and the same again for the kit as saved after a change",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      const saved = async (): Promise<{ name: string; text: string }> => {
        const download = page.waitForEvent("download");
        await (
          await openExport(page)
        )
          .getByRole("button", { name: /^Download.*(stylesheet|CSS)/i })
          .click();
        const taken = await download;
        const path = await taken.path();
        return { name: taken.suggestedFilename(), text: readFileSync(path, "utf8") };
      };
      const first = await saved();
      expect(first).toEqual({ name: "harbour-coffee.css", text: emitBrandThemeCss(EXAMPLE_THEME) });

      await saveWithPrimary(page, "#7c3aed");
      const changed = parseBrandKit({
        id: EXAMPLE_KIT.id,
        name: EXAMPLE_KIT.name,
        tagline: EXAMPLE_KIT.tagline,
        colors: { primary: "#7c3aed", secondary: "#c2410c" },
        typography: EXAMPLE_KIT.typography,
        corners: EXAMPLE_KIT.corners,
        tone: EXAMPLE_KIT.tone,
      });
      if (!changed.ok) throw new Error("the kit of the test is not a kit");
      expect(await saved()).toEqual({
        name: "harbour-coffee.css",
        text: emitBrandThemeCss(generateBrandTheme(changed.kit)),
      });
    },
  );
});

/** Whether a script the page has fetched so far holds the guide's writer, by a text only it has. */
async function guideWriterFetched(page: import("@playwright/test").Page): Promise<boolean> {
  const scripts = await page.evaluate(() =>
    performance
      .getEntriesByType("resource")
      .map((entry) => entry.name)
      .filter((name) => new URL(name).pathname.endsWith(".js")),
  );
  for (const url of scripts) {
    if ((await (await page.request.get(url)).text()).includes("form-action 'none'")) return true;
  }
  return false;
}

test.describe("the brand guide of the saved kit", () => {
  test(
    "downloads the guide the package writes for the saved kit, whose writer the page fetches only when it is asked for",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      const exported = await openExport(page);
      expect(await guideWriterFetched(page)).toBe(false);
      const download = page.waitForEvent("download");
      await exported.getByRole("button", { name: "Download brand guide", exact: true }).click();
      const taken = await download;
      expect(taken.suggestedFilename()).toBe("harbour-coffee.html");
      expect(readFileSync(await taken.path(), "utf8")).toBe(emitBrandGuide(EXAMPLE_THEME));
      await expect(exported.getByRole("status")).toHaveText(
        "The brand guide was downloaded as harbour-coffee.html.",
      );
      expect(await guideWriterFetched(page)).toBe(true);
    },
  );
});

failureTest(
  "says, when the browser could not fetch the guide's writer, that a reload is what tries again",
  TAG,
  async ({ page, problems }) => {
    await openDemo(page);
    const exported = await openExport(page);
    const loaded = new Set(
      await page.evaluate(() =>
        performance.getEntriesByType("resource").map((entry) => new URL(entry.name).pathname),
      ),
    );
    await page.route("**/build/**", async (route) => {
      const { pathname } = new URL(route.request().url());
      await (loaded.has(pathname) ? route.continue() : route.abort("internetdisconnected"));
    });
    let downloads = 0;
    page.on("download", () => {
      downloads += 1;
    });
    await exported.getByRole("button", { name: "Download brand guide", exact: true }).click();
    await expect(exported.getByRole("status")).toHaveText(
      "The brand guide could not be prepared. Reload the page to try again.",
    );
    // The stylesheet, whose text the page already has, still downloads.
    const download = page.waitForEvent("download");
    await exported.getByRole("button", { name: /^Download.*(stylesheet|CSS)/i }).click();
    expect((await download).suggestedFilename()).toBe("harbour-coffee.css");
    expect(downloads).toBe(1);
    expect(problems).toEqual([]);
  },
);

/** Every request the browser makes from now on, as `METHOD origin+path`, for the whole of a test. */
function recordRequests(context: import("@playwright/test").BrowserContext): string[] {
  const sent: string[] = [];
  context.on("request", (request) => {
    const { origin, pathname } = new URL(request.url());
    sent.push(`${request.method()} ${origin}${pathname}`);
  });
  return sent;
}

/** A request for a file of the site's own: its page, its stylesheets and scripts, and its icon. */
const OWN_FILE =
  /^GET http:\/\/127\.0\.0\.1:\d+(\/sandbox\/brand\/|\/assets\/[\w.-]+|\/build\/[\w.-]+\.js)$/;

/** The package's hostile file with a script in it, which the guide's third step uploads. */
const SCRIPT_LOGO = fileURLToPath(
  new URL("../../../packages/brand/src/__fixtures__/hostile-svg/script-plain.svg", import.meta.url),
);

test.describe("what the demo touches", () => {
  // The guide's whole flow, step by step, with the logo it uploads drawn: no console message of any
  // kind, request, storage, cookie, dialog or address change is allowed.
  test(
    "touches nothing of the page's, from the first script to the last, through the guide's whole flow: no request but its own files, no storage but the variations bootstrap's one read, no cookie, address, dialog or console message of the page's, with the uploaded logo drawn",
    TAG,
    async ({ page, context }) => {
      const messages: string[] = [];
      page.on("console", (message) => {
        messages.push(`${message.type()}: ${message.text().slice(0, 200)}`);
      });
      page.on("dialog", (dialog) => {
        messages.push(`dialog: ${dialog.message()}`);
        void dialog.dismiss();
      });
      test.setTimeout(120_000);
      await watchTouches(page);
      const sent = recordRequests(context);
      await openDemoFirstState(page);
      // 0. The editor, which the page draws and loads on request: its script is the page's own file.
      await editBrandButton(page).click();
      await expect(editor(page).getByRole("button", { name: "Save brand kit" })).toBeVisible();
      // 1. Another primary colour.
      await saveWithPrimary(page, "#7c3aed");
      // 2. A very pale one, and the live guidelines that report what the generator did with it.
      await saveWithPrimary(page, "#fefce8");
      await page.getByRole("button", { name: "Show the live guidelines", exact: true }).click();
      await expect(page.getByRole("article", { name: "Brand guidelines" })).toBeVisible();
      // 3. A logo with a script in it: cleaned, saved, and drawn, inert, by the editor's preview,
      // the live guidelines and the saved kit.
      await uploadLogo(page, SCRIPT_LOGO);
      await expect(
        logoGroup(page, "Logo").getByRole("button", { name: "Remove the logo" }),
      ).toBeVisible();
      await saveKit(page);
      for (const [where, holder, count] of [
        ["the editor's preview", editor(page).locator(".thumbnail"), 1],
        ["the live guidelines", editor(page).locator("idg-brand-guidelines"), 2],
        ["the saved kit", page.locator(".brand-logos"), 1],
      ] as const) {
        await expect
          .poll(() => drawnLogos(holder), { message: where })
          .toEqual({ count, drawn: true });
      }
      // A second kit, and back to the first.
      await startNewKit(page);
      await editorField(page, "Name").fill("Second kit");
      await editorField(page, "Theme id").fill("second-kit");
      await editorField(page, "Primary colour").fill("#aa2244");
      await saveKit(page);
      await page.getByRole("button", { name: /^Edit Harbour Coffee/ }).click();
      // 4. Another design, layout, UX mode and scheme for the preview.
      for (const [control, value] of [
        ["Design of the preview", otherThanDefault("design")],
        ["Layout of the preview", otherThanDefault("layout")],
        ["UX mode of the preview", otherThanDefault("ux")],
        ["Colour scheme of the preview", "dark"],
      ] as const) {
        await choose(page, control, value);
      }
      // 5. The colours, and the download of the theme.
      await coloursDisclosure(page).locator("summary").click();
      await expect(savedSwatches(page)).toBeVisible();
      const download = page.waitForEvent("download");
      await (
        await openExport(page)
      )
        .getByRole("button", { name: /^Download.*(stylesheet|CSS)/i })
        .click();
      await download;
      await page.getByRole("button", { name: "Start again", exact: true }).click();
      await expect(page.locator(".brand-kits li")).toHaveCount(1);

      expect(await uses(page)).toEqual(["get localStorage", "Storage.getItem(idg:variations:v1)"]);
      expect(sent.filter((request) => !OWN_FILE.test(request))).toEqual([]);
      expect(new URL(page.url()).search).toBe("");
      expect(new URL(page.url()).hash).toBe("");
      expect(messages).toEqual([]);
    },
  );
});

// The page's own scripts are held back until the page has been painted and scrolled to the place
// being watched, so that what the script draws is drawn where a visitor could be looking at it.
const PLACES = [
  ["the top", "top"],
  ["the editor", "#brand-editor-title"],
  ["the preview region", ".brand-region"],
  ["the saved kit", "#brand-saved"],
  ["the bottom", "bottom"],
] as const;

/**
 * Opens the page with its script held back, scrolls to `target` and lets the script run. Returns
 * every layout shift of the whole page from that moment, whatever its source, and how far the page
 * was scrolled before and after.
 */
async function shiftsWhenScriptRuns(
  page: import("@playwright/test").Page,
  target: string,
): Promise<{ shifts: unknown[]; before: number; scrolled: number }> {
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
  await expect(page.locator("footer")).toBeAttached();
  await expect(page.locator(".brand-region idg-stat")).toBeAttached();
  await page.evaluate(async (place) => {
    await document.fonts.ready;
    if (place === "top") return;
    if (place === "bottom") window.scrollTo(0, document.documentElement.scrollHeight);
    else document.querySelector(place)?.scrollIntoView({ block: "start" });
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, target);
  const before = await page.evaluate(() => scrollY);
  // The scroll happened, wherever the place is: a place that stays at the top watches nothing.
  if (target === "top") expect(before).toBe(0);
  else expect(before, `the page scrolled to ${target}`).toBeGreaterThan(0);
  await page.evaluate(() => {
    Object.assign(window, { released: performance.now() });
  });
  release();
  await hydrated(page, "site-brand-demo-page");
  await expect(page.locator("idg-button", { hasText: "Edit this brand" })).toHaveClass(/hydrated/, {
    timeout: 15_000,
  });
  await expect(page.locator(".brand-region idg-stat")).toHaveClass(/hydrated/);
  await expect(page.locator(".brand-controls idg-select").first()).toHaveClass(/hydrated/);
  const after = await page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const seen = window as unknown as { shifts: { at: number }[]; released: number };
    return { shifts: seen.shifts.filter((shift) => shift.at >= seen.released), scrolled: scrollY };
  });
  return { shifts: after.shifts, before, scrolled: after.scrolled };
}

// The page is drawn on the server as a new session shows it, and the script takes over from that
// drawing: nothing a visitor is looking at moves when it does, wherever on the page that is. Every
// layout shift of the whole page counts, and a block that was drawn smaller than it ends up is one.
for (const [width, height] of [
  [390, 844],
  [1024, 768],
  [1440, 900],
] as const) {
  for (const [name, target] of PLACES) {
    test(
      `moves nothing when its script runs, at ${String(width)}x${String(height)} with ${name} in view`,
      TAG,
      async ({ page }) => {
        test.setTimeout(60_000);
        await page.setViewportSize({ width, height });
        const { shifts, before, scrolled } = await shiftsWhenScriptRuns(page, target);
        expect(shifts).toEqual([]);
        expect(scrolled).toBe(before);
      },
    );
  }
}
