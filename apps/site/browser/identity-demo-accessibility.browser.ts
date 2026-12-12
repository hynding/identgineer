import { REGISTRY } from "@identgineer/variations";
import { expectNoAxeViolations } from "./accessibility";
import { field } from "./account-page";
import { test } from "./fixtures";
import {
  askForCode,
  chooseForm,
  openDemo,
  signInAs,
  signInWithAnotherDevice,
} from "./identity-demo-page";
import { LAYOUTS } from "./pages";
import { IDENTITY_DEMO_TAG } from "./parts";

const DESIGNS = REGISTRY.design.variations.map((variation) => variation.id);
const THEMES = REGISTRY.theme.variations.map((variation) => variation.id);
const UX_MODES = REGISTRY.ux.variations.map((variation) => variation.id);

// The demo in each layout, in a light and a dark scheme, passes axe in each of its states: the
// sign-in form refused, the register form with its errors, a code asked for (the mail, the hint) and
// signed in with two sessions. The design, theme and UX mode turn with the layout.
LAYOUTS.forEach((layout, layoutIndex) => {
  test(
    `the identity demo with ${layout} passes axe in light and dark, in every state`,
    {
      tag: IDENTITY_DEMO_TAG,
    },
    async ({ page }) => {
      test.setTimeout(90_000);
      for (const [schemeIndex, scheme] of (["light", "dark"] as const).entries()) {
        const turn = layoutIndex + schemeIndex;
        const design = DESIGNS[turn % DESIGNS.length] ?? "flat";
        const theme = THEMES[(turn + 3) % THEMES.length] ?? "aurora";
        const ux = UX_MODES[(turn + 5) % UX_MODES.length] ?? "comfortable";
        await openDemo(
          page,
          `?idg-design=${design}&idg-theme=${theme}&idg-layout=${layout}&idg-ux=${ux}&idg-scheme=${scheme}`,
        );
        await expectNoAxeViolations(page);

        await signInAs(page, { email: "demo@example.test", password: "not the password" });
        await page.locator("idg-sign-in idg-alert").waitFor();
        await expectNoAxeViolations(page);

        await chooseForm(page, "Register");
        await field(page, "email").fill("not an address");
        await page.getByRole("button", { name: "Create account" }).click();
        await page.locator("idg-register idg-alert").waitFor();
        await expectNoAxeViolations(page);

        await askForCode(page, "demo@example.test");
        await expectNoAxeViolations(page);

        await signInWithAnotherDevice(page);
        await expectNoAxeViolations(page);
      }
    },
  );
});
