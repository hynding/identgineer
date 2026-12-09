import { BUNDLES } from "@identgineer/components/bundles";
import { readDocsFile } from "../src/reference/docs-file";
import { sandboxCatalogue } from "../src/sandbox/catalogue-build";
import { expect, test } from "./fixtures";
import { SANDBOX_SLOTS_TAG } from "./parts";
import { openSandbox } from "./sandbox-page";

// A boolean the sandbox sets is the element's property in the frame, true or false, whatever the
// component: a component made as a form control reads the attribute "false" as true, so a state of
// false drawn as that attribute would show the property set that the visitor unset.

const CATALOGUE = sandboxCatalogue(readDocsFile(), BUNDLES);
const TAG = { tag: SANDBOX_SLOTS_TAG };

for (const entry of CATALOGUE.components) {
  const booleans = entry.props.filter((prop) => prop.control.kind === "boolean");
  if (booleans.length === 0) continue;
  test(
    `${entry.tag} has each boolean property the state sets, true and false, in the frame`,
    TAG,
    async ({ page }) => {
      test.setTimeout(60_000);
      const read = async (value: boolean) => {
        const settings = booleans
          .filter(
            (prop) =>
              value || prop.control.kind !== "boolean" || prop.control.default !== undefined,
          )
          .map((prop) => `&prop.${prop.name}=${String(value)}`)
          .join("");
        const frame = await openSandbox(page, `/sandbox/#v=1&component=${entry.tag}${settings}`);
        const element = frame.locator(`.sandbox-frame-root ${entry.tag}`).first();
        await expect(element).toBeAttached();
        await page.waitForTimeout(300);
        return element.evaluate(
          (node, names) =>
            Object.fromEntries(
              names.map((name) => [name, (node as unknown as Record<string, unknown>)[name]]),
            ),
          booleans.map((prop) => prop.name),
        );
      };
      const ticked = await read(true);
      for (const prop of booleans) expect(ticked[prop.name], `${prop.name} set`).toBe(true);
      const unticked = await read(false);
      for (const prop of booleans) {
        // A property with no default has no false to be set to: it is left unset.
        const noDefault = prop.control.kind === "boolean" && prop.control.default === undefined;
        expect(unticked[prop.name], `${prop.name} unset`).toBe(noDefault ? undefined : false);
      }
    },
  );
}
