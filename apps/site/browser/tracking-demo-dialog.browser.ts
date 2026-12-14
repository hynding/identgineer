import { REGISTRY } from "@identgineer/variations";
import type { Page } from "@playwright/test";
import { expectNoAxeViolations } from "./accessibility";
import { expect, test } from "./fixtures";
import { setBrowserTextSize } from "./identity-demo-page";
import { misfitsOf, settled } from "./misfits";
import { LAYOUTS } from "./pages";
import { TRACKING_DEMO_TAG } from "./parts";
import {
  announced,
  choicesButton,
  click,
  consentButton,
  demoPreferences,
  focusIsInPreferences,
  isFocused,
  key,
  listed,
  openDemo,
  preferencesDialog,
  settle,
  watchAnnouncements,
  whereIsFocus,
} from "./tracking-demo-page";
import { watchPage } from "./watch-page";

const TAG = { tag: TRACKING_DEMO_TAG };

const DESIGNS = REGISTRY.design.variations.map((variation) => variation.id);
const THEMES = REGISTRY.theme.variations.map((variation) => variation.id);
const UX_MODES = REGISTRY.ux.variations.map((variation) => variation.id);

/** The look in the query, turning with the layout's place in the sweep. */
function lookOf(layout: string, turn: number, scheme: "light" | "dark", frozen = true) {
  const design = DESIGNS[turn % DESIGNS.length] ?? "flat";
  const theme = THEMES[(turn + 3) % THEMES.length] ?? "aurora";
  const ux = UX_MODES[(turn + 5) % UX_MODES.length] ?? "comfortable";
  return {
    frozen,
    query: `?idg-design=${design}&idg-theme=${theme}&idg-layout=${layout}&idg-ux=${ux}&idg-scheme=${scheme}`,
  };
}

/** Opens the dialog with the button that is on the page, and waits until it is drawn. */
async function openFrom(page: Page, opener: ReturnType<typeof choicesButton>): Promise<void> {
  await opener.focus();
  await click(page, opener);
  await drawn(page);
}

/** Waits until the dialog and what it holds are drawn: its switch is a component that loads when it is first needed. */
async function drawn(page: Page): Promise<void> {
  await expect(preferencesDialog(page)).toBeVisible();
  await expect(demoPreferences(page).getByRole("switch")).toBeVisible();
}

/** Opens the dialog from the keyboard, so that the pointer's hover does not move the button it came from. */
async function openByKey(page: Page, opener: ReturnType<typeof choicesButton>): Promise<void> {
  await opener.focus();
  await page.keyboard.press("Enter");
  await drawn(page);
}

const save = (page: Page) =>
  demoPreferences(page).getByRole("button", { name: "Save demo preferences", exact: true });
const withdraw = (page: Page) =>
  demoPreferences(page).getByRole("button", { name: "Withdraw and erase demo data", exact: true });
const confirmWithdrawal = (page: Page) =>
  demoPreferences(page).getByRole("button", {
    name: "Yes, withdraw and erase demo data",
    exact: true,
  });
const keepChoice = (page: Page) =>
  demoPreferences(page).getByRole("button", { name: "Keep my demo choice", exact: true });
const closeButton = (page: Page) =>
  demoPreferences(page).getByRole("button", { name: "Close", exact: true });

async function expectFocusOn(
  page: Page,
  target: ReturnType<typeof choicesButton>,
  what: string,
): Promise<void> {
  expect(await isFocused(target), `${what}: focus is on ${await whereIsFocus(page)}`).toBe(true);
}

// Focus goes into the dialog when it opens and comes back to what opened it when it closes, by
// Escape, by Save and by a withdrawal and its confirmation, from both of the places that open it.
// Where the opener has gone (the consent question is answered by saving), focus goes to the heading
// of the section that held it, which the page names, and never to the body.
LAYOUTS.forEach((layout, layoutIndex) => {
  test(
    `the tracking demo's preferences with ${layout} take focus when they open and give it back to what opened them when they close`,
    TAG,
    async ({ page }) => {
      test.setTimeout(90_000);
      await openDemo(page, lookOf(layout, layoutIndex, "light"));
      const choose = consentButton(page, "Choose for the demo");

      // The consent question's button: Escape returns to it, as the question is still there.
      await openFrom(page, choose);
      expect(await focusIsInPreferences(page), `on open: ${await whereIsFocus(page)}`).toBe(true);
      await key(page, "Escape");
      await expect(preferencesDialog(page)).toBeHidden();
      await expectFocusOn(page, choose, "after Escape from the question's button");

      // Saving a choice answers the question, so its button is gone: focus goes to the section's heading.
      await openFrom(page, choose);
      await click(page, demoPreferences(page).getByRole("switch"));
      await click(page, save(page));
      await expect(preferencesDialog(page)).toBeHidden();
      await expect(consentButton(page, "Choose for the demo")).toHaveCount(0);
      await expectFocusOn(
        page,
        page.locator("#tracking-consent"),
        "after Save, the opener being gone",
      );

      // The page's own button: Escape, Save, and the withdrawal with its two steps each return to it.
      const choices = choicesButton(page);
      await openFrom(page, choices);
      expect(await focusIsInPreferences(page), `on open: ${await whereIsFocus(page)}`).toBe(true);
      await key(page, "Escape");
      await expect(preferencesDialog(page)).toBeHidden();
      await expectFocusOn(page, choices, "after Escape");

      await openFrom(page, choices);
      await click(page, save(page));
      await expect(preferencesDialog(page)).toBeHidden();
      await expectFocusOn(page, choices, "after Save");

      await openFrom(page, choices);
      await click(page, withdraw(page));
      await expectFocusOn(page, keepChoice(page), "on being asked to confirm");
      await click(page, keepChoice(page));
      await expectFocusOn(page, withdraw(page), "after keeping the choice");
      await key(page, "Escape");
      await expect(preferencesDialog(page)).toBeHidden();
      await expectFocusOn(page, choices, "after Escape from the question about withdrawing");

      await openFrom(page, choices);
      await click(page, withdraw(page));
      await click(page, confirmWithdrawal(page));
      await expect(preferencesDialog(page)).toBeHidden();
      await expectFocusOn(page, choices, "after the withdrawal");
      // What the withdrawal left: the consent question is asked again.
      await expect(consentButton(page, "Choose for the demo")).toBeVisible();

      // The close button of the dialog is a way out that returns focus as well.
      await openFrom(page, choices);
      await click(page, closeButton(page));
      await expect(preferencesDialog(page)).toBeHidden();
      await expectFocusOn(page, choices, "after the close button");
    },
  );
});

// While the dialog is open the page behind it is inert: Tab and Shift+Tab go round the dialog's
// own controls and no others, the browser's accessibility tree has nothing outside it, and nothing
// behind it can be pressed.
LAYOUTS.forEach((layout, layoutIndex) => {
  test(
    `the tracking demo's preferences with ${layout} are the only thing in reach while they are open`,
    TAG,
    async ({ page }) => {
      test.setTimeout(90_000);
      await openDemo(page, lookOf(layout, layoutIndex + 3, "dark"));
      await openFrom(page, choicesButton(page));

      // The dialog says it is the demo's.
      await expect(preferencesDialog(page)).toHaveCount(1);
      await expect(page.getByRole("dialog")).toHaveCount(1);
      expect(await page.evaluate(() => document.querySelectorAll("dialog[open]").length)).toBe(0);

      const reached = new Set<string>();
      const controls = {
        close: closeButton(page),
        switch: demoPreferences(page).getByRole("switch"),
        save: save(page),
        withdraw: withdraw(page),
      };
      // Going past the last control, or before the first, leaves the page for the browser's own
      // controls for one press, which leaves focus on the body; the next press is back in the dialog.
      const outside: string[] = [];
      for (const direction of ["Tab", "Shift+Tab"]) {
        let leftBefore = false;
        for (let press = 0; press < 8; press += 1) {
          await page.keyboard.press(direction);
          const inside = await focusIsInPreferences(page);
          const where = await whereIsFocus(page);
          const left = !inside && where.startsWith("body");
          if (!inside && (!left || leftBefore))
            outside.push(`${direction} ${String(press)}: ${where}`);
          leftBefore = left;
          for (const [name, control] of Object.entries(controls)) {
            if (await isFocused(control)) reached.add(name);
          }
        }
      }
      expect(outside).toEqual([]);
      expect([...reached].sort()).toEqual(["close", "save", "switch", "withdraw"]);

      // The accessibility tree the browser builds exposes nothing but the dialog and what is in it.
      const session = await page.context().newCDPSession(page);
      const { nodes } = (await session.send("Accessibility.getFullAXTree")) as {
        nodes: {
          nodeId: string;
          parentId?: string;
          ignored?: boolean;
          role?: { value: string };
          name?: { value: string };
        }[];
      };
      await session.detach();
      const byId = new Map(nodes.map((node) => [node.nodeId, node]));
      const STRUCTURE = new Set([
        "RootWebArea",
        "generic",
        "none",
        "StaticText",
        "InlineTextBox",
        "LineBreak",
        "paragraph",
        "Section",
      ]);
      const dialogNodes = nodes.filter(
        (node) => node.ignored !== true && node.role?.value === "dialog",
      );
      // A design may set the heading in capitals, which the name follows.
      expect(dialogNodes.map((node) => node.name?.value.toLowerCase())).toEqual(["demo choices"]);
      const inDialog = (id: string | undefined): boolean => {
        for (let node = id === undefined ? undefined : byId.get(id); node;) {
          if (node.role?.value === "dialog") return true;
          node = node.parentId === undefined ? undefined : byId.get(node.parentId);
        }
        return false;
      };
      const exposed = nodes
        .filter((node) => node.ignored !== true && !STRUCTURE.has(node.role?.value ?? ""))
        .filter((node) => !inDialog(node.nodeId))
        .map((node) => `${node.role?.value ?? "?"} "${node.name?.value ?? ""}"`);
      expect(exposed).toEqual([]);

      // The backdrop covers the whole window, so a press anywhere lands on the dialog's own box...
      const hits = await page.evaluate(() => {
        const found: string[] = [];
        for (const x of [2, window.innerWidth / 2, window.innerWidth - 2]) {
          for (const y of [2, window.innerHeight / 2, window.innerHeight - 2]) {
            let element = document.elementFromPoint(x, y);
            while (element?.shadowRoot) {
              const inner = element.shadowRoot.elementFromPoint(x, y);
              if (inner === null || inner === element) break;
              element = inner;
            }
            let host: Node | null = element;
            let inside = false;
            while (host) {
              if (host instanceof Element && host.id === "tracking-preferences") inside = true;
              const root: Node = host.getRootNode();
              host = root instanceof ShadowRoot ? root.host : host.parentNode;
            }
            if (!inside)
              found.push(`${String(x)},${String(y)}: ${element?.localName ?? "nothing"}`);
          }
        }
        return found;
      });
      expect(hits).toEqual([]);

      // ...and a press on the controls behind it, brought into the window, changes nothing.
      for (const name of ["Accept demo analytics", "Decline demo analytics"]) {
        const behind = consentButton(page, name);
        await behind.evaluate((element) => {
          element.scrollIntoView({ block: "center" });
        });
        const box = await behind.boundingBox();
        if (box === null) throw new Error(`${name} has no box`);
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await settle(page);
      }
      await expect(preferencesDialog(page)).toBeVisible();
      await expect(listed(page, "Stored by the tracker")).toContainText("Nothing is stored.");
    },
  );
});

// Axe passes with the dialog open, and with the question about withdrawing in it, in light and dark.
LAYOUTS.forEach((layout, layoutIndex) => {
  test(
    `the tracking demo's preferences with ${layout} pass axe in light and dark, and with the question about withdrawing`,
    TAG,
    async ({ page }) => {
      test.setTimeout(90_000);
      for (const [schemeIndex, scheme] of (["light", "dark"] as const).entries()) {
        // Axe runs timers and animation frames in the page, which a frozen clock would never fire.
        await openDemo(page, lookOf(layout, layoutIndex + schemeIndex, scheme, false));
        await click(page, consentButton(page, "Accept demo analytics"));
        await openFrom(page, choicesButton(page));
        // A dialog still fading in has the page's colours mixed into its own, which is not what is held.
        await atRest(page);
        await expectNoAxeViolations(page);
        await click(page, withdraw(page));
        await expect(confirmWithdrawal(page)).toBeVisible();
        await atRest(page);
        await expectNoAxeViolations(page);
      }
    },
  );
});

/** What the open dialog does at the window it is in: inside it, not scrolling sideways, scrolling inside itself when tall, every control reachable. */
async function fitOf(page: Page, scrolls: boolean): Promise<string[]> {
  return page.evaluate((mustScroll) => {
    const found: string[] = [];
    const host = document.querySelector("#tracking-preferences");
    const outer = host?.shadowRoot?.querySelector("idg-dialog");
    const native = outer?.shadowRoot?.querySelector("dialog");
    const body = outer?.shadowRoot?.querySelector<HTMLElement>(".body");
    const close = outer?.shadowRoot?.querySelector<HTMLElement>(".close");
    if (!host?.shadowRoot || !native || !body || !close) {
      throw new Error("the preferences dialog is not drawn");
    }
    const box = native.getBoundingClientRect();
    const size = (rect: DOMRect) =>
      `${String(Math.round(rect.width))}x${String(Math.round(rect.height))}`;
    if (box.left < -0.5 || box.right > window.innerWidth + 0.5)
      found.push(`the dialog is wider than the window (${size(box)})`);
    if (box.top < -0.5 || box.bottom > window.innerHeight + 0.5)
      found.push(`the dialog is taller than the window (${size(box)})`);
    if (native.scrollWidth > native.clientWidth + 1) found.push("the dialog scrolls sideways");
    if (body.scrollWidth > body.clientWidth + 1) found.push("the dialog's body scrolls sideways");
    // The close button sits above the body, which scrolls, so it stays in the dialog's corner as the body does.
    const edge = close.getBoundingClientRect();
    if (edge.width < 1 || edge.left < box.left || edge.right > box.right || edge.top < box.top)
      found.push(
        `the close button (${[edge.left, edge.top, edge.right, edge.bottom].map(Math.round).join(",")}) is not in the dialog (${[box.left, box.top, box.right, box.bottom].map(Math.round).join(",")})`,
      );
    if (
      body.scrollHeight > body.clientHeight + 1 &&
      !["auto", "scroll"].includes(getComputedStyle(body).overflowY)
    )
      found.push("the body is taller than the dialog and does not scroll");
    const buttons = host.shadowRoot.querySelectorAll<HTMLElement>(
      "idg-button.save, idg-button.erase",
    );
    if (buttons.length !== 2) found.push(`${String(buttons.length)} of the two buttons are drawn`);
    for (const button of buttons) {
      button.scrollIntoView({ block: "nearest" });
      const at = button.getBoundingClientRect();
      const view = body.getBoundingClientRect();
      if (at.bottom > view.bottom + 1 || at.top < view.top - 1)
        found.push(`${button.className.split(" ")[0] ?? "button"} cannot be scrolled into view`);
    }
    body.scrollTop = 0;
    if (mustScroll && body.scrollHeight <= body.clientHeight + 1)
      found.push("the body does not need to scroll, so the window is not short enough to hold it");
    return found;
  }, scrolls);
}

/**
 * Everything held of the open dialog: where it sits, and what is cut, spilled or over another
 * control. The words of the library's own elements are the components' reflow suite's, as the
 * other fit tests of this demo leave them: at 320px with text at 200% a label may break inside
 * a word, which is held there and not here.
 */
async function dialogProblems(page: Page, where: string, scrolls = false): Promise<string[]> {
  const problems = await fitOf(page, scrolls);
  const { cut, spilled, overlapping } = await misfitsOf(
    page,
    "#tracking-preferences",
    "idg-consent-preferences",
  );
  return [
    ...problems.map((problem) => `${where}: ${problem}`),
    ...cut.map((what) => `${where}: ${what} cut`),
    ...spilled.map((what) => `${where}: ${what} spilled`),
    ...overlapping.map((pair) => `${where}: ${pair} overlap`),
  ];
}

/** The dialog opened in the state with the most in it: the question about withdrawing is drawn, the choice made, the time shown. */
async function openFullest(page: Page): Promise<void> {
  await click(page, consentButton(page, "Accept demo analytics"));
  await openFrom(page, choicesButton(page));
  await click(page, withdraw(page));
  await expect(confirmWithdrawal(page)).toBeVisible();
  // The dialog rises and fades in, and is measured where it stands.
  await atRest(page);
}

const NARROW = { width: 320, height: 568 } as const;

// At the smallest phone in common use, with a window not much taller than a phone, the dialog fits
// in every design at 100% and at the browser's text size of 200%, where it is taller than the window
// and scrolls inside itself, with its close button and its two buttons within reach.
DESIGNS.forEach((design, designIndex) => {
  test(
    `the tracking demo's preferences in ${design} fit 320px at 100% and with the browser's text size at 200%: inside the window, scrolling inside themselves, nothing cut, spilled or over another control`,
    TAG,
    async ({ page }) => {
      test.setTimeout(90_000);
      const problems: string[] = [];
      for (const percent of [100, 200]) {
        const layout =
          LAYOUTS[(designIndex + (percent === 200 ? 3 : 0)) % LAYOUTS.length] ?? "top-bar";
        const theme = THEMES[(designIndex * 3) % THEMES.length] ?? "aurora";
        const ux = UX_MODES[(designIndex + percent) % UX_MODES.length] ?? "comfortable";
        await page.setViewportSize(NARROW);
        await openDemo(page, {
          frozen: false,
          query: `?idg-design=${design}&idg-theme=${theme}&idg-layout=${layout}&idg-ux=${ux}&idg-scheme=${designIndex % 2 === 0 ? "light" : "dark"}`,
        });
        if (percent === 200) await setBrowserTextSize(page, 200);
        await openFullest(page);
        await settled(page);
        problems.push(
          ...(await dialogProblems(
            page,
            `${layout}/${theme}/${ux} at ${String(percent)}%`,
            percent === 200,
          )),
        );
      }
      expect(problems).toEqual([]);
    },
  );
});

// Every layout with every UX mode at 320px and 100%, where a mode changes the size of the text and
// the spacing the dialog is drawn with, in a design, theme and scheme that turn with the pair.
LAYOUTS.forEach((layout, layoutIndex) => {
  test(
    `the tracking demo's preferences with ${layout} fit 320px at 100% in every UX mode: inside the window, nothing cut, spilled or over another control`,
    TAG,
    async ({ page }) => {
      test.setTimeout(180_000);
      const problems: string[] = [];
      await page.setViewportSize(NARROW);
      for (const [uxIndex, ux] of UX_MODES.entries()) {
        const pair = layoutIndex * UX_MODES.length + uxIndex;
        const design = DESIGNS[pair % DESIGNS.length] ?? "classic";
        const theme = THEMES[(pair * 3) % THEMES.length] ?? "aurora";
        await openDemo(page, {
          frozen: false,
          query: `?idg-design=${design}&idg-theme=${theme}&idg-layout=${layout}&idg-ux=${ux}&idg-scheme=${pair % 3 === 0 ? "dark" : "light"}`,
        });
        await openFullest(page);
        await settled(page);
        problems.push(...(await dialogProblems(page, `${design}/${theme}/${ux}`)));
      }
      expect(problems).toEqual([]);
    },
  );
});

// A browser that does not focus a button when it is clicked (Safari's) must still get focus back on
// the page's own button when the dialog it opened closes, so the page puts focus on the button
// before it opens the dialog. The click here is the programmatic one, which moves no focus.
test(
  "the tracking demo's preferences give focus back to the page's own button after a click that does not focus it",
  TAG,
  async ({ page }) => {
    await openDemo(page, lookOf("top-bar", 0, "light"));
    const choices = choicesButton(page);
    // The dialog is drawn once the page's script has made the tracker.
    await expect(demoPreferences(page)).toBeAttached();
    await choices.evaluate((button) => {
      (document.activeElement as HTMLElement | null)?.blur();
      (button as HTMLElement).click();
    });
    await settle(page);
    await drawn(page);
    await key(page, "Escape");
    await expect(preferencesDialog(page)).toBeHidden();
    await expectFocusOn(page, choices, "after Escape, the click not having focused the button");
  },
);

/**
 * The pairs of design and UX mode in which the library's own heading breaks "choices" at 320px and
 * 100%, whatever the title says: in the focus mode its type is the largest, and its size and
 * hyphenation are the library's (issue 115 tracks them). With Inter that is pixel and brutalist; on a
 * machine without it, as CI is, the face it falls back to is wider and flat, glass and outline break
 * as well. Every other pair is held whole, which "Demo analytics choices" did not do in any design.
 */
const LIBRARY_HEADING_BREAKS = new Set(
  ["brutalist", "flat", "glass", "outline", "pixel"].map((design) => `${design}/focus`),
);

/** The words of the open dialog's title that sit on more than one line. */
async function brokenTitleWords(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const outer = document
      .querySelector("#tracking-preferences")
      ?.shadowRoot?.querySelector("idg-dialog");
    const heading = outer?.shadowRoot?.querySelector<HTMLElement>("h2.heading");
    if (!heading) throw new Error("the dialog's title is not drawn");
    const broken: string[] = [];
    const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (const word of (node.textContent ?? "").matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        const tops = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top)));
        if (tops.size > 1) broken.push(word[0]);
      }
    }
    return broken;
  });
}

// The title is the dialog's accessible name and is read first, so at the smallest phone, at 100%, in
// every UX mode (which sets the size of the text) it keeps each of its words whole.
DESIGNS.forEach((design, designIndex) => {
  test(
    `the title of the tracking demo's preferences in ${design} keeps its words whole at 320px and 100% in every UX mode`,
    TAG,
    async ({ page }) => {
      test.setTimeout(120_000);
      const problems: string[] = [];
      await page.setViewportSize(NARROW);
      for (const ux of UX_MODES) {
        if (LIBRARY_HEADING_BREAKS.has(`${design}/${ux}`)) continue;
        const layout = LAYOUTS[(designIndex + UX_MODES.indexOf(ux)) % LAYOUTS.length] ?? "top-bar";
        await openDemo(page, {
          frozen: false,
          query: `?idg-design=${design}&idg-layout=${layout}&idg-ux=${ux}`,
        });
        await openFrom(page, choicesButton(page));
        await atRest(page);
        for (const word of await brokenTitleWords(page)) problems.push(`${design}/${ux}: ${word}`);
      }
      expect(problems).toEqual([]);
    },
  );
});

/** Lets the dialog finish rising or fading, in or out, and the page draw. */
async function atRest(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    const native = document
      .querySelector("#tracking-preferences")
      ?.shadowRoot?.querySelector("idg-dialog")
      ?.shadowRoot?.querySelector("dialog");
    if (!native) throw new Error("the preferences dialog is not drawn");
    // A transition starts at the frame after the change that causes it, so frames are waited for until none runs.
    for (let still = 0; still < 3;) {
      await frame();
      const running = native
        .getAnimations({ subtree: true })
        .filter((animation) => animation.playState === "running");
      if (running.length === 0) still += 1;
      else {
        still = 0;
        await Promise.all(running.map((animation) => animation.finished));
      }
    }
  });
}

interface Box {
  readonly path: string;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Every box of the page outside the preferences, shadow trees included, and the page's own scroll and size. */
function geometryOf(page: Page): Promise<{ boxes: Box[]; scroll: number[]; viewport: number[] }> {
  return page.evaluate(() => {
    const boxes: Box[] = [];
    const visit = (root: Document | ShadowRoot) => {
      for (const element of root.querySelectorAll("*")) {
        if (element.id === "tracking-preferences") continue;
        const box = element.getBoundingClientRect();
        const name = typeof element.className === "string" ? element.className.split(" ")[0] : "";
        boxes.push({
          path: `${element.localName}${element.id ? `#${element.id}` : ""}.${name ?? ""}`,
          left: box.left,
          top: box.top,
          width: box.width,
          height: box.height,
        });
        if (element.shadowRoot) visit(element.shadowRoot);
      }
    };
    visit(document);
    const root = document.documentElement;
    return {
      boxes,
      scroll: [window.scrollX, window.scrollY],
      viewport: [
        window.innerWidth,
        window.innerHeight,
        root.clientWidth,
        root.scrollWidth,
        root.scrollHeight,
      ],
    };
  });
}

/**
 * The boxes in the window that moved or changed size by more than a pixel and `relative` of the
 * value itself (a position measured from the top of the document, not the window).
 */
function movedBetween(
  before: Awaited<ReturnType<typeof geometryOf>>,
  after: Awaited<ReturnType<typeof geometryOf>>,
  relative: number,
): string[] {
  if (before.boxes.length !== after.boxes.length) {
    return [`${String(before.boxes.length)} boxes became ${String(after.boxes.length)}`];
  }
  const scrolled = before.scroll[1] ?? 0;
  const windowHeight = before.viewport[1] ?? 0;
  const moved: string[] = [];
  before.boxes.forEach((box, index) => {
    const now = after.boxes[index];
    if (box.path !== now?.path) {
      moved.push(`${box.path} became ${now?.path ?? "nothing"}`);
      return;
    }
    if (box.top + box.height < 0 || box.top > windowHeight) return;
    const changes: [string, number, number][] = [
      ["left", Math.abs(box.left - now.left), box.left],
      ["top", Math.abs(box.top - now.top), box.top + scrolled],
      ["width", Math.abs(box.width - now.width), box.width],
      ["height", Math.abs(box.height - now.height), box.height],
    ];
    for (const [what, change, value] of changes) {
      if (change > 1 + relative * Math.abs(value))
        moved.push(`${box.path} ${what} by ${change.toFixed(2)}px of ${value.toFixed(0)}`);
    }
  });
  return moved;
}

/** Where the open dialog stands in the window, and whether it is the browser's own modal on top of the page. */
function standingOf(page: Page) {
  return page.evaluate(() => {
    const host = document.querySelector("#tracking-preferences");
    const native = host?.shadowRoot
      ?.querySelector("idg-dialog")
      ?.shadowRoot?.querySelector("dialog");
    if (!host || !native) throw new Error("the preferences dialog is not drawn");
    const box = native.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return {
      modal: native.matches(":modal"),
      position: getComputedStyle(native).position,
      hostBoxes: host.getClientRects().length,
      centreOnTop: hit === host,
      left: Math.round(box.left * 100) / 100,
      top: Math.round(box.top * 100) / 100,
      width: box.width,
      height: box.height,
      window: [window.innerWidth, window.innerHeight],
    };
  });
}

// The page's rule for the preferences' host, which takes it out of the section's flow before the
// component has its styles, must not misplace the dialog: it is the browser's modal, in the top
// layer, centred in the window whatever the page has scrolled to, and its host takes no room.
for (const [width, height] of [
  [390, 844],
  [1440, 900],
] as const) {
  test(
    `the tracking demo's preferences stand centred in the window, on top, wherever the page is scrolled, at ${String(width)}px`,
    TAG,
    async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openDemo(page, { frozen: false });
      const choices = choicesButton(page);
      const stood: Awaited<ReturnType<typeof standingOf>>[] = [];
      for (const place of ["end", "start"] as const) {
        await page.evaluate((to) => {
          window.scrollTo(0, to === "end" ? document.documentElement.scrollHeight : 0);
        }, place);
        await openFrom(page, choices);
        await atRest(page);
        stood.push(await standingOf(page));
        await key(page, "Escape");
        await expect(preferencesDialog(page)).toBeHidden();
      }
      const [first, second] = stood;
      if (first === undefined || second === undefined) throw new Error("the dialog did not open");
      for (const now of stood) {
        expect(now.modal).toBe(true);
        expect(now.position).toBe("fixed");
        expect(now.hostBoxes).toBe(0);
        expect(now.centreOnTop).toBe(true);
        expect(now.left).toBeCloseTo((now.window[0] ?? 0) / 2 - now.width / 2, 0);
        // A dialog shorter than the window is centred in it; a taller one is held to its edges.
        if (now.height < (now.window[1] ?? 0) - 1) {
          expect(now.top).toBeCloseTo(((now.window[1] ?? 0) - now.height) / 2, 0);
        }
      }
      expect(second).toEqual(first);
    },
  );
}

// Opening the dialog moves nothing of the page: not a box, not the page's scroll or its width.
test(
  "the tracking demo's preferences open and close without moving anything of the page",
  TAG,
  async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 700 });
    await openDemo(page, { frozen: false });
    const choices = choicesButton(page);
    await choices.scrollIntoViewIfNeeded();
    await atRest(page);
    const before = await geometryOf(page);
    await openByKey(page, choices);
    await atRest(page);
    expect(await geometryOf(page)).toEqual(before);
    await key(page, "Escape");
    await expect(preferencesDialog(page)).toBeHidden();
    await atRest(page);
    expect(await geometryOf(page)).toEqual(before);
  },
);

// The same with the scrollbar most desktops show, which Playwright hides. Taking the page's scroll
// away leaves the bar's width to the page, so no box moves sideways, but a size the browser gives
// in `vw` (the type scale's fluid steps) is measured without the bar and so is a bar's width
// smaller while the dialog is open: the page's text is about 0.4% smaller, and a box far down the
// page is a few pixels higher. That is held to half a percent and a pixel, not to nothing.
test(
  "the tracking demo's preferences open and close without moving anything of a page with a scrollbar by more than a pixel and the half percent its fluid type changes by",
  TAG,
  async ({ playwright }, testInfo) => {
    const { launchOptions, baseURL } = testInfo.project.use;
    const browser = await playwright.chromium.launch({
      ...launchOptions,
      ignoreDefaultArgs: ["--hide-scrollbars"],
    });
    try {
      const page = await browser.newPage({
        baseURL: baseURL ?? "",
        viewport: { width: 1280, height: 600 },
      });
      const problems = await watchPage(page, baseURL ?? "http://invalid");
      await openDemo(page, { frozen: false });
      const bar = await page.evaluate(
        () => window.innerWidth - document.documentElement.clientWidth,
      );
      // Without a bar the test would hold nothing.
      expect(bar).toBeGreaterThan(0);
      const choices = choicesButton(page);
      await choices.scrollIntoViewIfNeeded();
      await atRest(page);
      const before = await geometryOf(page);
      await openByKey(page, choices);
      await atRest(page);
      const open = await geometryOf(page);
      expect(open.scroll).toEqual(before.scroll);
      expect(movedBetween(before, open, 0.005)).toEqual([]);
      await key(page, "Escape");
      await expect(preferencesDialog(page)).toBeHidden();
      await atRest(page);
      expect(await geometryOf(page)).toEqual(before);
      expect(problems).toEqual([]);
    } finally {
      await browser.close();
    }
  },
);

const THIS_SITE = /this site|your browser|this browser/i;

// Each change made in the dialog is said once, by one live region, and in the demo's own words.
test(
  "the tracking demo's preferences announce each change made in them exactly once, in the demo's words",
  TAG,
  async ({ page }) => {
    await watchAnnouncements(page);
    await openDemo(page);
    const said: string[] = [];
    const heard = async (...now: string[]) => {
      said.push(...now);
      expect(await announced(page)).toEqual(said);
    };

    // Saving the switch on: one announcement, and none from the consent question that it answers.
    await openFrom(page, consentButton(page, "Choose for the demo"));
    await click(page, demoPreferences(page).getByRole("switch"));
    await heard();
    await click(page, save(page));
    await heard("Demo preferences saved. Analytics are on.");

    // Saving the switch off.
    await openFrom(page, choicesButton(page));
    await click(page, demoPreferences(page).getByRole("switch"));
    await click(page, save(page));
    await heard("Demo preferences saved. Analytics are off.");

    // A change that is not saved is dropped, and says so.
    await openFrom(page, choicesButton(page));
    await click(page, demoPreferences(page).getByRole("switch"));
    await key(page, "Escape");
    await heard("Changes were not saved.");

    // Withdrawing says it once, after its confirmation and not before.
    await openFrom(page, choicesButton(page));
    await click(page, withdraw(page));
    await heard();
    await click(page, confirmWithdrawal(page));
    await heard(
      "Your demo consent is withdrawn and what analytics stored in this demo's memory is erased.",
    );

    for (const text of said) expect(text).not.toMatch(THIS_SITE);
  },
);
