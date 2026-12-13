import { TOKEN_NAMES } from "@identgineer/tokens";
import { TOKEN_MANIFEST } from "@identgineer/tokens/manifest";
import { expect, test } from "./fixtures";
import { SANDBOX_INSPECT_TAG } from "./parts";
import {
  CLOSED,
  INSPECTING,
  box,
  disclosure,
  inspectingIn,
  openInspector,
  openPage,
  rows,
  saidLook,
  shownGroups,
  shownValues,
} from "./sandbox-inspect-page";
import { expectedTokens, type Look } from "./token-expectations";

// The sandbox's token inspector: a disclosure under the workbench, closed until opened, that lists
// every token of the tokens package with the value it has in the look the preview is shown in.

const TAG = { tag: SANDBOX_INSPECT_TAG };

/** Looks that differ in every axis, three of them and then some, each in both schemes. */
const LOOKS: readonly Omit<Look, "scheme">[] = [
  { theme: "aurora", design: "flat", layout: "top-bar", ux: "comfortable" },
  { theme: "ember", design: "glass", layout: "bento", ux: "focus" },
  { theme: "graphite", design: "brutalist", layout: "dashboard", ux: "compact" },
  { theme: "paper", design: "editorial", layout: "magazine", ux: "calm" },
  { theme: "terminal", design: "pixel", layout: "side-rail", ux: "power" },
  { theme: "citrus", design: "soft", layout: "split-hero", ux: "playful" },
  { theme: "tidal", design: "elevated", layout: "centered", ux: "spacious" },
  { theme: "orchid", design: "outline", layout: "immersive", ux: "guided" },
];

test.describe("the token inspector's list", () => {
  test(
    "has a heading, and a disclosure that is closed, with no panel in it, until it is opened",
    TAG,
    async ({ page }) => {
      await openPage(page, CLOSED);
      await expect(page.getByRole("heading", { name: "Tokens", exact: true })).toBeVisible();
      await expect(disclosure(page)).not.toHaveAttribute("open", "");
      await expect(page.getByText("Token inspector", { exact: true })).toBeVisible();
      await expect(page.locator("site-sandbox-inspector")).toHaveCount(0);
      await expect(box(page)).toHaveCount(0);
    },
  );

  test(
    "lists every token the tokens package defines, once, in the groups its sources make, and counts them",
    TAG,
    async ({ page }) => {
      await openInspector(page);
      const groups = await shownGroups(page);
      expect(groups).toEqual(
        TOKEN_MANIFEST.map((group) => ({
          label: group.label,
          names: group.tokens.map((token) => token.name),
        })),
      );
      const names = groups.flatMap((group) => group.names);
      expect([...names].sort()).toEqual([...TOKEN_NAMES].sort());
      expect(names.length).toBe(140);
      await expect(
        page.getByText(
          `${String(TOKEN_NAMES.length)} of ${String(TOKEN_NAMES.length)} tokens shown`,
        ),
      ).toBeVisible();
    },
  );

  for (const look of LOOKS) {
    for (const scheme of ["light", "dark"] as const) {
      test(
        `shows the value each token has in ${look.theme}, ${look.design}, ${look.layout}, ${look.ux}, ${scheme}, as the tokens' stylesheets give it`,
        TAG,
        async ({ page }) => {
          const expected = expectedTokens({ ...look, scheme });
          await openInspector(page, inspectingIn({ ...look, scheme }));
          expect(await shownValues(page)).toEqual(
            Object.fromEntries(TOKEN_NAMES.map((name) => [name, expected.get(name)])),
          );
        },
      );
    }
  }
});
