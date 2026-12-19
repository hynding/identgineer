import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { hydrated } from "./reflow";

// A control created by script after the page has loaded is painted in its own look from its first
// frame: never first in another look (the default primary button) and then eased into its own by
// the controls' colour transition, which would flash the wrong look and dip the text's contrast.
// Nor is a button that a framework reuses for another one (a list patched without keys, where a
// primary button that goes and a secondary one that comes are one element given a new variant):
// a change of variant is drawn at once, and only the user's hover and press are eased.

interface Sample {
  background: string;
  color: string;
  border: string;
  shadow: string;
}

interface Case {
  name: string;
  tag: string;
  attributes: Readonly<Record<string, string>>;
  /** Text, or the options of a select. */
  text?: string;
  options?: readonly string[];
  /** The control inside the shadow root whose colours are read. */
  selector: string;
}

type How = "attributes" | "properties" | "reused";

/**
 * Creates the control by script in a fresh container, as markup would (attributes) or as a
 * framework does (properties), or creates it without them and gives them to it once it is drawn
 * (reused), then reads the computed colours of its inner control at every frame
 * until none has changed for a while, and returns the frames since the control was first drawn.
 */
function framesOf(page: Page, control: Case, how: How): Promise<Sample[]> {
  return page.evaluate(
    async ({ control, how }) => {
      const holder = document.createElement("div");
      document.body.append(holder);
      const made = document.createElement(control.tag) as HTMLElement & Record<string, unknown>;
      const give = () => {
        for (const [name, value] of Object.entries(control.attributes)) {
          if (how === "attributes") made.setAttribute(name, value);
          else made[name] = value;
        }
      };
      const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      if (how !== "reused") give();
      if (control.text !== undefined) made.textContent = control.text;
      for (const label of control.options ?? []) {
        const option = document.createElement("option");
        option.textContent = label;
        made.append(option);
      }
      holder.append(made);
      if (how === "reused") {
        while (!made.shadowRoot?.querySelector(control.selector)) await nextFrame();
        // Long enough for any transition of the first look to have ended.
        await new Promise((resolve) => setTimeout(resolve, 500));
        give();
      }
      const samples: Sample[] = [];
      let still = 0;
      for (let frame = 0; frame < 600 && still < 20; frame += 1) {
        await nextFrame();
        const inner = made.shadowRoot?.querySelector(control.selector);
        if (!inner) continue;
        const style = getComputedStyle(inner);
        const sample = {
          background: style.backgroundColor,
          color: style.color,
          border: style.borderTopColor,
          shadow: style.boxShadow,
        };
        const last = samples.at(-1);
        still = last && JSON.stringify(last) === JSON.stringify(sample) ? still + 1 : 0;
        samples.push(sample);
      }
      holder.remove();
      return samples;
    },
    { control, how },
  );
}

const CASES: readonly Case[] = [
  ...["primary", "secondary", "ghost", "danger"].map((variant) => ({
    name: `a ${variant} button`,
    tag: "idg-button",
    attributes: { variant },
    text: "Show the live guidelines",
    selector: ".control",
  })),
  {
    name: "a secondary link button",
    tag: "idg-button",
    attributes: { variant: "secondary", href: "#here" },
    text: "Read more",
    selector: ".control",
  },
  { name: "an input", tag: "idg-input", attributes: { label: "Name" }, selector: "input" },
  {
    name: "a select",
    tag: "idg-select",
    attributes: { label: "Plan" },
    options: ["Free", "Team"],
    selector: "select",
  },
  { name: "a textarea", tag: "idg-textarea", attributes: { label: "Notes" }, selector: "textarea" },
];

for (const scheme of ["light", "dark"] as const) {
  for (const how of ["attributes", "properties", "reused"] as const) {
    test.describe(`created by script after load (${how}), ${scheme}`, () => {
      for (const control of CASES) {
        // Only a button has a look to change; the other controls have no variant.
        if (how === "reused" && control.tag !== "idg-button") continue;
        test(`${control.name} is drawn in its own look from its first frame`, async ({ page }) => {
          await page.goto("/fixtures/button.html");
          await page.evaluate((value) => {
            document.documentElement.dataset.scheme = value;
          }, scheme);
          await hydrated(page);
          // Every UX mode's duration is long enough to be seen; the calmest is the longest.
          await page.evaluate(() => {
            document.documentElement.dataset.ux = "calm";
          });
          const samples = await framesOf(page, control, how);
          expect(samples.length).toBeGreaterThan(0);
          const last = samples.at(-1);
          const different = samples.filter(
            (sample) => JSON.stringify(sample) !== JSON.stringify(last),
          );
          expect(different, `frames before ${JSON.stringify(last)}`).toEqual([]);
        });
      }
    });
  }
}
