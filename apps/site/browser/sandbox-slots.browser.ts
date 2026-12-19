import type { Frame, Locator, Page } from "@playwright/test";
import { BUNDLES } from "@identgineer/components/bundles";
import { REGISTRY } from "@identgineer/variations";
import { readDocsFile } from "../src/reference/docs-file";
import { sandboxCatalogue } from "../src/sandbox/catalogue-build";
import { SANDBOX_PROTOCOL, SANDBOX_PROTOCOL_VERSION } from "../src/sandbox/protocol";
import { CONTENT_LIMITS, SLOT_CONTENT, TEXT, type SlotNode } from "../src/sandbox/slot-content";
import { encodeState, startState } from "../src/sandbox/state";
import { expectNoAxeViolations } from "./accessibility";
import { expect, test } from "./fixtures";
import { misfitsOf, settled as fitSettled } from "./misfits";
import { LAYOUTS, hydrated, sidewaysScroll } from "./pages";
import { SANDBOX_SLOTS_TAG } from "./parts";
import {
  capHeight,
  drawn,
  givenHeights,
  measured,
  openSandbox,
  recordStageHeights,
} from "./sandbox-page";

// The sandbox's slot editor: each slot's content a list of blocks, each text or one allowlisted
// element, drawn by the frame from a tree of data (src/sandbox/slot-content.ts). The fixture fails
// any test on a console error, a policy violation or a request to another origin, in the page or in
// the frame.

const CATALOGUE = sandboxCatalogue(readDocsFile(), BUNDLES);
const DESIGNS = REGISTRY.design.variations.map((variation) => variation.id);
const TAG = { tag: SANDBOX_SLOTS_TAG };

/** What the frame draws once it has stopped changing: two reads, a moment apart, that agree. */
async function settledDrawing(frame: Frame): Promise<string> {
  let last = await drawn(frame);
  await expect
    .poll(async () => {
      const now = await drawn(frame);
      const same = now === last;
      last = now;
      return same;
    })
    .toBe(true);
  return last;
}

/** A slot's editor in the Content panel, by the slot's name (the default slot's is empty). */
function slotEditor(page: Page, slot: string): Locator {
  return page.locator(`.sandbox-slot[data-slot="${slot}"]`);
}

/**
 * Adds a block of a kind to a slot, by its choice and its button, as a visitor does, and waits
 * until the editor has drawn it and moved the focus into it. A field found before then may be the
 * one drawn for the slot as it was (an empty slot's text block has the label its first block has
 * after), whose edits reach the block it was drawn for and not the new one.
 */
async function addBlock(page: Page, slot: string, label: string, kind?: string): Promise<void> {
  const editor = slotEditor(page, slot);
  if (kind !== undefined) {
    await editor
      .getByRole("combobox", { name: `Add to the ${label}`, exact: true })
      .selectOption(kind);
  }
  await editor.getByRole("button", { name: new RegExp(`^Add.* to the ${label}$`) }).click();
  await expect
    .poll(() =>
      editor
        .locator(".sandbox-block")
        .last()
        .evaluate((block) => block.matches(":focus-within")),
    )
    .toBe(true);
}

/** A block of a slot's editor, counted from 1. */
function block(page: Page, slot: string, position: number): Locator {
  return slotEditor(page, slot)
    .locator(".sandbox-block")
    .nth(position - 1);
}

/** Opens a block's properties and gives one of its controls, by the control's role and name. */
async function blockControl(
  page: Page,
  slot: string,
  position: number,
  role: "combobox" | "textbox" | "checkbox",
  name: string,
): Promise<Locator> {
  const target = block(page, slot, position);
  const details = target.locator("details");
  if ((await details.getAttribute("open")) === null) await details.locator("summary").click();
  return target.getByRole(role, { name, exact: true });
}

/**
 * Records in the frame, in `window.pageMessages`, the type of each message the page sends it, before
 * the frame's own script hears it.
 */
async function recordPageMessages(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (window.parent === window) return;
    const types: unknown[] = [];
    Object.assign(window, { pageMessages: types });
    window.addEventListener(
      "message",
      (event) => {
        types.push((event.data as { type?: unknown }).type);
      },
      true,
    );
  });
}

function pageMessages(frame: Frame): Promise<unknown[]> {
  return frame.evaluate(() => (window as unknown as { pageMessages: unknown[] }).pageMessages);
}

test.describe("the sandbox's slot editor", () => {
  test(
    "edits a card's slots block by block, text and elements with their properties, and keeps them in the address",
    TAG,
    async ({ page }) => {
      const frame = await openSandbox(page, "/sandbox/#v=1&component=idg-card&prop.heading=Plans");
      // A slot that takes text starts with a field for it, as the default slot always had.
      await page.getByRole("textbox", { name: "Default slot", exact: true }).fill("Pick one");
      await addBlock(page, "", "default slot", "strong");
      await expect(
        page.getByRole("textbox", { name: "Default slot, block 2", exact: true }),
      ).toBeFocused();
      await page.keyboard.type("today");
      await addBlock(page, "", "default slot", "ul");
      await page
        .getByRole("textbox", { name: "Default slot, block 3", exact: true })
        .fill("Monthly\nYearly");
      await addBlock(page, "header", "header slot", "idg-badge");
      await page.getByRole("textbox", { name: "Header slot", exact: true }).fill("New");
      await (
        await blockControl(page, "header", 1, "combobox", "variant")
      ).selectOption({
        label: "success",
      });
      await addBlock(page, "footer", "footer slot", "idg-link");
      await page.getByRole("textbox", { name: "Footer slot", exact: true }).fill("Compare");
      await (await blockControl(page, "footer", 1, "textbox", "href")).fill("/components/");
      const expected =
        '<idg-card heading="Plans" variant="plain" padding="md">' +
        "Pick one<strong>today</strong><ul><li>Monthly</li><li>Yearly</li></ul>" +
        '<idg-link href="/components/" slot="footer">Compare</idg-link>' +
        '<idg-badge variant="success" slot="header" size="md">New</idg-badge>' +
        "</idg-card>";
      await expect.poll(() => drawn(frame)).toBe(expected);
      const address = new URL(page.url()).hash;
      expect(Object.fromEntries(new URLSearchParams(address.slice(1)))).toEqual({
        v: "1",
        component: "idg-card",
        "prop.heading": "Plans",
        content: '["Pick one",["strong","today"],["ul",["li","Monthly"],["li","Yearly"]]]',
        "content.footer": '[["idg-link",{"href":"/components/"},"Compare"]]',
        "content.header": '[["idg-badge",{"variant":"success"},"New"]]',
      });
      // A link of this state, opened anew, is the same state, in the preview and in the editor.
      const reopened = await openSandbox(page, `/sandbox/${address}`);
      await expect.poll(() => drawn(reopened)).toBe(expected);
      await expect(
        page.getByRole("textbox", { name: "Default slot, block 3", exact: true }),
      ).toHaveValue("Monthly\nYearly");
      await expect(await blockControl(page, "footer", 1, "textbox", "href")).toHaveValue(
        "/components/",
      );
    },
  );

  test(
    "moves and removes blocks with buttons from the keyboard, saying what it did and keeping focus on the block",
    TAG,
    async ({ page }) => {
      const frame = await openSandbox(
        page,
        `/sandbox/#v=1&component=idg-card&content=${encodeURIComponent('["One",["em","Two"],["code","Three"]]')}`,
      );
      const status = slotEditor(page, "").locator("xpath=..").getByRole("status");
      const moveUp = page.getByRole("button", { name: "Move up block 3 of the default slot" });
      await moveUp.focus();
      await page.keyboard.press("Enter");
      await expect.poll(() => drawn(frame)).toContain("One<code>Three</code><em>Two</em>");
      await expect(status).toHaveText("Moved block 3 of the default slot up: it is block 2 now.");
      await expect(
        page.getByRole("button", { name: "Move up block 2 of the default slot" }),
      ).toBeFocused();
      await page.keyboard.press("Enter");
      await expect.poll(() => drawn(frame)).toContain("<code>Three</code>One<em>Two</em>");
      // At the top, the same button stays focused, unavailable.
      const top = page.getByRole("button", { name: "Move up block 1 of the default slot" });
      await expect(top).toBeFocused();
      await expect(top).toHaveAttribute("aria-disabled", "true");
      await page.keyboard.press("Enter");
      await expect.poll(() => drawn(frame)).toContain("<code>Three</code>One<em>Two</em>");
      await page
        .getByRole("button", { name: "Move down block 1 of the default slot" })
        .press("Space");
      await expect.poll(() => drawn(frame)).toContain("One<code>Three</code><em>Two</em>");
      // The editor is drawn again, with its buttons named for the blocks as they are now, when its
      // status says so; the frame can draw before the page does, and a key pressed in between
      // would go to a button of the order before.
      await expect(status).toHaveText("Moved block 1 of the default slot down: it is block 2 now.");
      await page.getByRole("button", { name: "Remove block 2 of the default slot" }).press("Enter");
      await expect.poll(() => drawn(frame)).toContain("One<em>Two</em>");
      await expect(status).toHaveText("Removed block 2 of the default slot, code: 2 blocks left.");
      // Focus goes to the block now in its place.
      await expect(
        page.getByRole("button", { name: "Remove block 2 of the default slot" }),
      ).toBeFocused();
      await page.keyboard.press("Enter");
      await page.getByRole("button", { name: "Remove block 1 of the default slot" }).press("Enter");
      await expect
        .poll(() => drawn(frame))
        .toBe('<idg-card variant="plain" padding="md"></idg-card>');
      // An empty slot that takes text shows a field for it again, and focus is on adding a block.
      await expect(page.getByRole("textbox", { name: "Default slot", exact: true })).toHaveValue(
        "",
      );
      await expect(
        slotEditor(page, "").getByRole("button", { name: "Add to the default slot" }),
      ).toBeFocused();
      expect(new URL(page.url()).hash).toBe("#v=1&component=idg-card");
    },
  );

  test(
    "gives a named slot of a button an icon, whose slot the frame sets",
    TAG,
    async ({ page }) => {
      const frame = await openSandbox(page);
      // A slot that takes one kind of element has a button for it alone.
      await slotEditor(page, "start")
        .getByRole("button", { name: "Add idg-icon to the start slot", exact: true })
        .click();
      await (
        await blockControl(page, "start", 1, "combobox", "name")
      ).selectOption({ label: "check" });
      await expect
        .poll(() => drawn(frame))
        .toBe(
          '<idg-button variant="primary" size="md">Save<idg-icon name="check" slot="start" size="md"></idg-icon></idg-button>',
        );
      expect(new URL(page.url()).hash).toBe(
        `#v=1&component=idg-button&slot=Save&content.start=${encodeURIComponent('[["idg-icon",{"name":"check"}]]')}`,
      );
    },
  );

  test(
    "binds each edit to the block it was made in, even from a control the editor has not drawn again yet",
    TAG,
    async ({ page }) => {
      const content = () => {
        const fragment = new URLSearchParams(new URL(page.url()).hash.slice(1));
        return [fragment.get("content"), fragment.get("content.footer")];
      };
      // Each step below runs in one task, before the page draws its editor again, so each event
      // reaches the handler of the control as it was last drawn, as a fast visitor's or a loaded
      // machine's can.
      await openSandbox(
        page,
        `/sandbox/#v=1&component=idg-card&content=${encodeURIComponent('["A","B"]')}`,
      );
      // A block moved down, then its text typed in the field it had: the text is that block's.
      await page.evaluate(() => {
        const blocks = document.querySelectorAll('.sandbox-slot[data-slot=""] .sandbox-block');
        const first = blocks.item(0);
        first.querySelector<HTMLElement>('[data-action="down"]')?.click();
        first
          .querySelector('[data-action="text"]')
          ?.dispatchEvent(new CustomEvent("idgInput", { detail: { value: "A2" } }));
      });
      await expect.poll(content).toEqual(['["B","A2"]', null]);
      // Two keys typed into an empty slot's field: one block, with both.
      await page.evaluate(() => {
        const field = document.querySelector(
          '.sandbox-slot[data-slot="footer"] .sandbox-block [data-action="text"]',
        );
        for (const value of ["C", "Co"]) {
          field?.dispatchEvent(new CustomEvent("idgInput", { detail: { value } }));
        }
      });
      await expect.poll(content).toEqual(['["B","A2"]', '["Co"]']);
      // The block typed into is drawn as one the slot holds, so it can be removed.
      await expect(
        page.getByRole("button", { name: "Remove block 1 of the footer slot" }),
      ).not.toHaveAttribute("aria-disabled", "true");
      // A kind chosen and added, then text typed into the field of the block that was removed:
      // the block added is of the kind chosen, and the text goes nowhere.
      await page.evaluate(() => {
        const footer = document.querySelector('.sandbox-slot[data-slot="footer"]');
        const field = footer?.querySelector('.sandbox-block [data-action="text"]');
        footer?.querySelector<HTMLElement>('.sandbox-block [data-action="remove"]')?.click();
        footer
          ?.querySelector(".sandbox-add idg-select")
          ?.dispatchEvent(new CustomEvent("idgChange", { detail: { value: "idg-link" } }));
        footer?.querySelector<HTMLElement>(".sandbox-add idg-button")?.click();
        field?.dispatchEvent(new CustomEvent("idgInput", { detail: { value: "Compare" } }));
      });
      await expect.poll(content).toEqual(['["B","A2"]', '[["idg-link"]]']);
      await expect(page.getByRole("textbox", { name: "Footer slot", exact: true })).toHaveValue("");
    },
  );

  test(
    "keeps what the visitor did in the preview through slot edits: a closed accordion item and an unticked checkbox",
    TAG,
    async ({ page }) => {
      await recordPageMessages(page);
      await recordStageHeights(page);
      await page.setViewportSize({ width: 1280, height: 900 });
      const frame = await openSandbox(page, "/sandbox/#component=idg-accordion");
      await measured(page);
      const firstItem = frame.locator("idg-accordion-item").first();
      const openOf = (locator: Locator) =>
        locator.evaluate((element) => (element as HTMLElement & { open: boolean }).open);
      // The example starts with its first item open: the visitor closes it.
      expect(await openOf(firstItem)).toBe(true);
      await firstItem.getByRole("button").click();
      await expect.poll(() => openOf(firstItem)).toBe(false);
      const sent = (await pageMessages(frame)).length;
      const given = (await givenHeights(page)).length;
      // The second item's text: changed in place, and not measured from the most.
      const second = page.getByRole("textbox", { name: "Default slot, block 2", exact: true });
      await second.fill("Only to open, close and more.");
      await expect
        .poll(() => frame.locator("idg-accordion-item").nth(1).textContent())
        .toBe("Only to open, close and more.");
      await measured(page);
      expect(await openOf(firstItem)).toBe(false);
      expect((await pageMessages(frame)).slice(sent)).toEqual(["render"]);
      expect((await givenHeights(page)).slice(given)).not.toContain(await capHeight(page));
      // A block added to the accordion: its slot drawn again, measured, the accordion kept.
      await frame.evaluate(() => {
        Object.assign(document.querySelector("idg-accordion") ?? {}, { drawnBefore: true });
      });
      await addBlock(page, "", "default slot");
      await expect(frame.locator("idg-accordion-item")).toHaveCount(3);
      await measured(page);
      expect(await givenHeights(page)).toContain(await capHeight(page));
      expect(
        await frame.evaluate(
          () => "drawnBefore" in (document.querySelector("idg-accordion") ?? {}),
        ),
      ).toBe(true);

      // A checkbox the visitor unticks stays unticked through a structural edit of its label.
      const checkbox = await openSandbox(page, "/sandbox/#component=idg-checkbox");
      await measured(page);
      const checked = () =>
        checkbox.evaluate(
          () =>
            (document.querySelector("idg-checkbox") as HTMLElement & { checked: boolean }).checked,
        );
      expect(await checked()).toBe(true);
      await checkbox.locator("idg-checkbox").click();
      await expect.poll(checked).toBe(false);
      await addBlock(page, "", "default slot", "strong");
      // The editor moves the focus to the new block once it has drawn it; typed before, the
      // keys would go to the button that added it.
      await expect(
        page.getByRole("textbox", { name: "Default slot, block 2", exact: true }),
      ).toBeFocused();
      await page.keyboard.type("now");
      await expect.poll(() => drawn(checkbox)).toContain("<strong>now</strong></idg-checkbox>");
      expect(await checked()).toBe(false);
    },
  );

  test(
    "restores the example's slot content by Start again, undoing every edit",
    TAG,
    async ({ page }) => {
      const frame = await openSandbox(page, "/sandbox/#component=idg-accordion");
      const before = await settledDrawing(frame);
      await page.getByRole("button", { name: "Remove block 1 of the default slot" }).click();
      await addBlock(page, "", "default slot");
      await page.getByRole("textbox", { name: "Default slot, block 2", exact: true }).fill("Added");
      await expect.poll(() => drawn(frame)).not.toBe(before);
      await page.getByRole("button", { name: "Start again" }).click();
      await expect.poll(() => drawn(frame)).toBe(before);
      await expect(slotEditor(page, "").locator(".sandbox-block")).toHaveCount(2);
      await expect(page.getByRole("textbox", { name: "Default slot", exact: true })).toHaveValue(
        "The components.",
      );
      const accordion = CATALOGUE.components.find((entry) => entry.tag === "idg-accordion");
      if (accordion === undefined) throw new Error("no idg-accordion in the catalogue");
      expect(new URL(page.url()).hash).toBe(`#${encodeState(startState(accordion))}`);
    },
  );

  test(
    "puts the content of every slot editor in its slot of the element",
    TAG,
    async ({ page }) => {
      test.setTimeout(240_000);
      // Shown only in a mode or a state a property sets.
      const showing: Readonly<Record<string, Record<string, string | boolean>>> = {
        "idg-consent-banner": { asking: true },
        "idg-password-reset": { mode: "complete" },
      };
      const unassigned: string[] = [];
      for (const entry of CATALOGUE.components) {
        for (const slot of entry.slots) {
          if (slot.content === undefined) continue;
          const takes = SLOT_CONTENT[slot.content];
          const tag = takes.find((candidate) => candidate !== TEXT);
          const node: SlotNode = takes.includes(TEXT)
            ? "Probe"
            : { tag: tag ?? "", props: {}, children: [] };
          const frame = await openSandbox(
            page,
            `/sandbox/#${encodeState({
              tag: entry.tag,
              props: { ...entry.start.props, ...showing[entry.tag] },
              slots: { ...entry.start.slots, [slot.name]: [node] },
            })}`,
          );
          const assigned = await frame.evaluate(
            async ([name, isText]) => {
              const element = document.querySelector<
                Element & { componentOnReady?: () => Promise<unknown> }
              >(".sandbox-frame-root > *");
              // The frame says it has drawn once the element is in its document; an element whose
              // code is still loading has no shadow root, and so no slot, until its first render.
              if (element !== null) {
                await customElements.whenDefined(element.localName);
                await element.componentOnReady?.();
              }
              const nodes = Array.from(element?.childNodes ?? []);
              const probe = nodes.find((candidate) =>
                name === ""
                  ? candidate instanceof Text
                    ? isText
                    : candidate instanceof Element && !candidate.hasAttribute("slot")
                  : candidate instanceof Element && candidate.getAttribute("slot") === name,
              ) as Element | Text | undefined;
              return probe?.assignedSlot?.getAttribute("name") ?? (probe?.assignedSlot ? "" : null);
            },
            [slot.name, takes.includes(TEXT)] as const,
          );
          if (assigned !== slot.name) unassigned.push(`${entry.tag} ${slot.name || "(default)"}`);
        }
      }
      expect(unassigned).toEqual([]);
    },
  );
});

/** The address's settings of slot content, by key. */
function addressContent(page: Page): Record<string, string> {
  const fragment = new URLSearchParams(new URL(page.url()).hash.slice(1));
  return Object.fromEntries(
    [...fragment.entries()].filter(([key]) => key === "slot" || key.startsWith("content")),
  );
}

test.describe("the sandbox's slot editor at its bounds", () => {
  test(
    "does not offer a block there is no room to give text, and says why",
    TAG,
    async ({ page }) => {
      const words = JSON.stringify(Array.from({ length: CONTENT_LIMITS.nodes - 1 }, () => "a"));
      const frame = await openSandbox(
        page,
        `/sandbox/#v=1&component=idg-card&content=${encodeURIComponent(words)}`,
      );
      const editor = slotEditor(page, "");
      const add = editor.getByRole("button", { name: /^Add.* to the default slot$/ });
      await editor
        .getByRole("combobox", { name: "Add to the default slot", exact: true })
        .selectOption("strong");
      await expect(add).toHaveAttribute("aria-disabled", "true");
      const reason =
        "No room to add strong: with its text it takes 2 of the 64 blocks and pieces of text the slots hold, and 1 is left.";
      await expect(editor.locator(".sandbox-add")).toContainText(reason);
      // The reason is the button's own description, heard with it, not only text beside it.
      await expect(add).toHaveAccessibleDescription(reason);
      const before = await drawn(frame);
      await add.click({ force: true });
      await expect(editor.locator(".sandbox-block")).toHaveCount(CONTENT_LIMITS.nodes - 1);
      expect(await drawn(frame)).toBe(before);
      // Text needs one: it is offered, and once added nothing more is.
      await editor
        .getByRole("combobox", { name: "Add to the default slot", exact: true })
        .selectOption(TEXT);
      await expect(add).not.toHaveAttribute("aria-disabled", "true");
      await addBlock(page, "", "default slot");
      await expect(add).toHaveAttribute("aria-disabled", "true");
      await expect(editor.locator(".sandbox-add")).toContainText("No room to add text");
    },
  );

  test(
    "refuses a property's value past the characters' bound whole, shows the value the state holds, and says why",
    TAG,
    async ({ page }) => {
      const body = JSON.stringify(["x".repeat(1_000), "y".repeat(985)]);
      const footer = JSON.stringify([["idg-link", "go"]]);
      const frame = await openSandbox(
        page,
        `/sandbox/#v=1&component=idg-card&content=${encodeURIComponent(body)}&content.footer=${encodeURIComponent(footer)}`,
      );
      const href = await blockControl(page, "footer", 1, "textbox", "href");
      // Pasted whole, past the bound: nothing of it is taken.
      await href.fill("/components/idg-button/");
      const field = block(page, "footer", 1)
        .locator("idg-field")
        .filter({ has: page.getByRole("textbox", { name: "href", exact: true }) });
      await expect(field).toContainText(
        "Not made. The slots hold at most 2000 characters of text and properties, all of them together, and some characters, such as emoji, count as two.",
      );
      await expect(href).toHaveValue("");
      expect(await drawn(frame)).toContain('<idg-link slot="footer">go</idg-link>');
      // Typed key by key: each key is taken while there is room, and the field shows what was.
      await href.fill("");
      await href.pressSequentially("/components/idg-button/");
      await expect(href).toHaveValue("/components/i");
      await expect
        .poll(() => drawn(frame))
        .toContain('<idg-link href="/components/i" slot="footer">go</idg-link>');
      expect(addressContent(page)["content.footer"]).toBe(
        '[["idg-link",{"href":"/components/i"},"go"]]',
      );
      await expect(field).toContainText("Not made.");
      // An edit that is made takes the reason away.
      await href.press("Backspace");
      await expect(field).not.toContainText("Not made.");
    },
  );

  test(
    "refuses text whose address would be longer than a link keeps, so a link to any state it holds opens it",
    TAG,
    async ({ page }) => {
      const russian = "Съешь же ещё этих мягких французских булок, да выпей чаю. ";
      const text = (length: number) => russian.repeat(40).slice(0, length);
      const body = JSON.stringify([["p", text(1_000)]]);
      const frame = await openSandbox(
        page,
        `/sandbox/#v=1&component=idg-card&content=${encodeURIComponent(body)}`,
      );
      const header = page.getByRole("textbox", { name: "Header slot", exact: true });
      await header.click();
      await page.keyboard.insertText(text(990));
      await expect(slotEditor(page, "header")).toContainText(
        "Not made. The address of this state would be longer than the 8000 characters a link keeps",
      );
      await expect(header).toHaveValue("");
      await page.keyboard.insertText(text(40));
      await expect.poll(() => drawn(frame)).toContain('<span slot="header">');
      const hash = new URL(page.url()).hash;
      expect(hash.length).toBeLessThanOrEqual(8_001);
      const before = await settledDrawing(frame);
      const reopened = await openSandbox(page, `/sandbox/${hash}`);
      await expect.poll(() => drawn(reopened)).toBe(before);
      await expect(page.locator(".sandbox-address-note")).toBeHidden();
    },
  );

  test(
    "sets a block's text field back to the text the state holds when its edit is refused, and says why",
    TAG,
    async ({ page }) => {
      const frame = await openSandbox(
        page,
        `/sandbox/#v=1&component=idg-card&content=${encodeURIComponent(JSON.stringify(["a".repeat(999)]))}`,
      );
      const field = page.getByRole("textbox", { name: "Default slot", exact: true });
      await field.click();
      await page.keyboard.press("End");
      await page.keyboard.type("bc");
      await expect(field).toHaveValue(`${"a".repeat(999)}b`);
      await expect(slotEditor(page, "").locator("idg-field").first()).toContainText(
        "Not made. A text holds at most 1000 characters, and some characters, such as emoji, count as two.",
      );
      await expect.poll(() => drawn(frame)).toContain(`${"a".repeat(999)}b<`);
      expect(addressContent(page)).toEqual({ slot: `${"a".repeat(999)}b` });
    },
  );

  test(
    "counts a character such as an emoji as two of a text's characters, and says so when it refuses one",
    TAG,
    async ({ page }) => {
      const emoji = "\u{1F600}";
      const frame = await openSandbox(
        page,
        `/sandbox/#v=1&component=idg-card&slot=${encodeURIComponent(emoji.repeat(499))}`,
      );
      const field = page.getByRole("textbox", { name: "Default slot", exact: true });
      await field.click();
      await page.keyboard.press("End");
      await page.keyboard.insertText(emoji);
      await expect.poll(() => addressContent(page)).toEqual({ slot: emoji.repeat(500) });
      await page.keyboard.insertText(emoji);
      await expect(slotEditor(page, "").locator("idg-field").first()).toContainText(
        "Not made. A text holds at most 1000 characters, and some characters, such as emoji, count as two.",
      );
      await expect(field).toHaveValue(emoji.repeat(500));
      expect(await settledDrawing(frame)).toContain(`${emoji.repeat(500)}<`);
      expect(addressContent(page)).toEqual({ slot: emoji.repeat(500) });
    },
  );

  test(
    "unticks a block's box whose edit is refused, and says why each time, in the same words too",
    TAG,
    async ({ page }) => {
      const body = JSON.stringify(["x".repeat(1_000), "y".repeat(995)]);
      const frame = await openSandbox(
        page,
        `/sandbox/#v=1&component=idg-card&content=${encodeURIComponent(body)}&content.footer=${encodeURIComponent(JSON.stringify([["idg-button", "go"]]))}`,
      );
      const footer = block(page, "footer", 1);
      await footer.locator("summary").click();
      const box = footer.getByRole("checkbox").first();
      const status = slotEditor(page, "").locator("xpath=..").getByRole("status");
      await status.evaluate((region) => {
        const said: string[] = [];
        Object.assign(window, { said });
        new MutationObserver(() => {
          said.push(region.textContent);
        }).observe(region, { childList: true, characterData: true, subtree: true });
      });
      const said = () => page.evaluate(() => (window as unknown as { said: string[] }).said);
      const before = await drawn(frame);
      const words =
        "Not made. The slots hold at most 2000 characters of text and properties, all of them together, and some characters, such as emoji, count as two.";
      await box.click();
      await expect(status).toHaveText(words);
      await expect(box).not.toBeChecked();
      await box.click();
      await expect.poll(said).toEqual([words, words]);
      await expect(box).not.toBeChecked();
      expect(await drawn(frame)).toBe(before);
      expect(addressContent(page)["content.footer"]).toBe('[["idg-button","go"]]');
    },
  );

  test(
    "keeps an empty block beside the text typed away, as nothing was said of its going",
    TAG,
    async ({ page }) => {
      await openSandbox(
        page,
        `/sandbox/#v=1&component=idg-card&content=${encodeURIComponent(JSON.stringify(["hello", ""]))}`,
      );
      await page.getByRole("textbox", { name: "Default slot", exact: true }).fill("");
      await expect(slotEditor(page, "").locator(".sandbox-block")).toHaveCount(2);
      await expect.poll(() => addressContent(page)).toEqual({ content: '["",""]' });
    },
  );

  test("says each block moved or removed, even in words it said before", TAG, async ({ page }) => {
    await openSandbox(
      page,
      `/sandbox/#v=1&component=idg-card&content=${encodeURIComponent('["a","b","c","d"]')}`,
    );
    const status = slotEditor(page, "").locator("xpath=..").getByRole("status");
    await status.evaluate((region) => {
      const said: string[] = [];
      Object.assign(window, { said });
      new MutationObserver(() => {
        said.push(region.textContent);
      }).observe(region, { childList: true, characterData: true, subtree: true });
    });
    const said = () => page.evaluate(() => (window as unknown as { said: string[] }).said);
    const remove = page.getByRole("button", { name: "Remove block 1 of the default slot" });
    for (const left of ["3 blocks left", "2 blocks left", "1 block left"]) {
      await remove.press("Enter");
      await expect(status).toHaveText(`Removed block 1 of the default slot, text: ${left}.`);
    }
    // A move said twice in the same words: two blocks of text, the second moved up, twice.
    await openSandbox(
      page,
      `/sandbox/#v=1&component=idg-card&content=${encodeURIComponent('["a","b"]')}`,
    );
    await status.evaluate((region) => {
      const said: string[] = [];
      Object.assign(window, { said });
      new MutationObserver(() => {
        said.push(region.textContent);
      }).observe(region, { childList: true, characterData: true, subtree: true });
    });
    const up = page.getByRole("button", { name: "Move up block 2 of the default slot" });
    await up.press("Enter");
    await expect.poll(said).toHaveLength(1);
    await page.getByRole("button", { name: "Move up block 2 of the default slot" }).press("Enter");
    await expect
      .poll(said)
      .toEqual([
        "Moved block 2 of the default slot up: it is block 1 now.",
        "Moved block 2 of the default slot up: it is block 1 now.",
      ]);
  });

  test(
    "draws nothing for a named slot whose text is typed away, and leaves it out of the address",
    TAG,
    async ({ page }) => {
      const frame = await openSandbox(page, "/sandbox/#v=1&component=idg-card&prop.heading=Plans");
      const before = await settledDrawing(frame);
      const header = page.getByRole("textbox", { name: "Header slot", exact: true });
      await header.click();
      await page.keyboard.type("a");
      await expect.poll(() => drawn(frame)).toContain('<span slot="header">a</span>');
      await page.keyboard.press("Backspace");
      await expect.poll(() => drawn(frame)).toBe(before);
      expect(addressContent(page)).toEqual({});
      await expect(header).toBeFocused();
      await page.keyboard.type("b");
      await expect.poll(() => drawn(frame)).toContain('<span slot="header">b</span>');
    },
  );

  test("keeps a block's open properties with the block as it moves", TAG, async ({ page }) => {
    const footer = JSON.stringify([
      ["idg-button", "One"],
      ["idg-link", "Two"],
    ]);
    await openSandbox(
      page,
      `/sandbox/#v=1&component=idg-card&content.footer=${encodeURIComponent(footer)}`,
    );
    await blockControl(page, "footer", 1, "combobox", "variant");
    await page.getByRole("button", { name: "Move down block 1 of the footer slot" }).click();
    await expect(block(page, "footer", 2).locator("summary")).toContainText("idg-button");
    await expect(block(page, "footer", 2).locator("details")).toHaveAttribute("open", "");
    await expect(block(page, "footer", 1).locator("details")).not.toHaveAttribute("open", "");
  });

  test(
    "shows the opened address's values, not a value typed before it that was not taken",
    TAG,
    async ({ page }) => {
      const footer = (href?: string) =>
        encodeURIComponent(
          JSON.stringify([["idg-link", ...(href === undefined ? [] : [{ href }]), "go"]]),
        );
      await openSandbox(page, `/sandbox/#v=1&component=idg-card&content.footer=${footer()}`);
      const href = await blockControl(page, "footer", 1, "textbox", "href");
      await href.fill("javascript:alert(1)");
      await expect(href).toHaveValue("javascript:alert(1)");
      await page.evaluate(
        (next) => {
          window.location.hash = next;
        },
        `v=1&component=idg-card&content.footer=${footer("/a/")}`,
      );
      await expect(await blockControl(page, "footer", 1, "textbox", "href")).toHaveValue("/a/");
    },
  );
});

test.describe("the sandbox's property fields given half of a character", () => {
  const json = (value: unknown) => encodeURIComponent(JSON.stringify(value));
  const UNPAIRED = "Not made. It holds half of a character, which a link cannot keep.";

  /** Puts a value into a field's native input, as a paste does, and fires its input event. */
  async function paste(field: Locator, value: string) {
    await field.evaluate((input, typed) => {
      (input as HTMLInputElement).value = typed;
      input.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true }));
    }, value);
  }

  test(
    "refuses a component's property whose text holds half of a character whole, keeps its value, and says why",
    TAG,
    async ({ page }) => {
      const frame = await openSandbox(page, "/sandbox/#v=1&component=idg-card&prop.heading=Plan");
      const heading = page.getByRole("textbox", { name: "heading", exact: true });
      await expect(heading).toHaveValue("Plan");
      await paste(heading, "Plan\uD800");
      await expect(page.locator("idg-field").filter({ has: heading })).toContainText(UNPAIRED);
      await expect(heading).toHaveValue("Plan");
      expect(new URL(page.url()).hash).toBe("#v=1&component=idg-card&prop.heading=Plan");
      expect(await settledDrawing(frame)).toContain('heading="Plan"');
    },
  );

  test(
    "refuses a property's text with a control character, whole, keeps its value, and says why",
    TAG,
    async ({ page }) => {
      const CONTROL = "Not made. It holds a control character, which a link cannot keep.";
      const frame = await openSandbox(page, "/sandbox/#v=1&component=idg-card&prop.heading=Plan");
      const heading = page.getByRole("textbox", { name: "heading", exact: true });
      for (const control of ["\u0000", "\u0001", "\u007F"]) {
        await paste(heading, `Plan${control}`);
        await expect(page.locator("idg-field").filter({ has: heading })).toContainText(CONTROL);
        await expect(heading).toHaveValue("Plan");
        expect(new URL(page.url()).hash).toBe("#v=1&component=idg-card&prop.heading=Plan");
      }
      expect(await settledDrawing(frame)).toContain('heading="Plan"');
      // A tab is kept, as a line feed is: in the field, in the address and in the preview, and a
      // link of that address opens it again.
      await paste(heading, "Plan\tTwo");
      await expect(heading).toHaveValue("Plan\tTwo");
      await expect(page.locator("idg-field").filter({ has: heading })).not.toContainText(CONTROL);
      await expect
        .poll(() => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("prop.heading"))
        .toBe("Plan\tTwo");
      expect(await settledDrawing(frame)).toContain('heading="Plan\tTwo"');
      const reopened = await openSandbox(page, `/sandbox/${new URL(page.url()).hash}`);
      expect(await settledDrawing(reopened)).toContain('heading="Plan\tTwo"');
      await expect(heading).toHaveValue("Plan\tTwo");
    },
  );

  test(
    "refuses a block's property whose text holds half of a character whole, keeps its value, and says why",
    TAG,
    async ({ page }) => {
      const content = json([["idg-icon", { name: "check", label: "Star" }]]);
      const footer = json([["idg-link", { href: "/a/" }, "go"]]);
      const frame = await openSandbox(
        page,
        `/sandbox/#v=1&component=idg-card&content=${content}&content.footer=${footer}`,
      );
      const before = await settledDrawing(frame);
      const address = addressContent(page);
      const label = await blockControl(page, "", 1, "textbox", "label");
      await expect(label).toHaveValue("Star");
      await paste(label, "Star\uDC00");
      await expect(
        block(page, "", 1)
          .locator("idg-field")
          .filter({ has: page.getByRole("textbox", { name: "label", exact: true }) }),
      ).toContainText(UNPAIRED);
      await expect(label).toHaveValue("Star");
      const href = await blockControl(page, "footer", 1, "textbox", "href");
      await paste(href, "/a/\uD800");
      await expect(
        block(page, "footer", 1)
          .locator("idg-field")
          .filter({ has: page.getByRole("textbox", { name: "href", exact: true }) }),
      ).toContainText(UNPAIRED);
      await expect(href).toHaveValue("/a/");
      expect(addressContent(page)).toEqual(address);
      expect(await settledDrawing(frame)).toBe(before);
    },
  );
});

test.describe("the sandbox's editor when an address of the same component opens", () => {
  const json = (value: unknown) => encodeURIComponent(JSON.stringify(value));

  /**
   * Opens an address, then types a value into a field in the same task, before the page draws its
   * editor again: the value reaches the field's control as it was drawn for the state before.
   */
  async function openThenType(page: Page, hash: string, field: string, value: string) {
    await page.evaluate(
      ([next, selector, typed]) => {
        history.replaceState(null, "", `#${next}`);
        window.dispatchEvent(new HashChangeEvent("hashchange"));
        document
          .querySelector(selector)
          ?.dispatchEvent(new CustomEvent("idgInput", { detail: { value: typed } }));
      },
      [hash, field, value] as const,
    );
  }

  const FIRST_TEXT = '.sandbox-slot[data-slot=""] .sandbox-block [data-action="text"]';

  test(
    "drops an edit from a field drawn before, even where the block in its place is of the same kind",
    TAG,
    async ({ page }) => {
      const frame = await openSandbox(
        page,
        `/sandbox/#v=1&component=idg-card&content=${json(["a"])}`,
      );
      await openThenType(page, `v=1&component=idg-card&content=${json(["b"])}`, FIRST_TEXT, "a2");
      await expect.poll(() => drawn(frame)).toContain(">b</idg-card>");
      expect(await settledDrawing(frame)).toContain(">b</idg-card>");
      expect(addressContent(page)).toEqual({ slot: "b" });
      await expect(page.getByRole("textbox", { name: "Default slot", exact: true })).toHaveValue(
        "b",
      );
    },
  );

  test("makes an edit from a field drawn after the address opened", TAG, async ({ page }) => {
    await openSandbox(page, `/sandbox/#v=1&component=idg-card&prop.heading=A&slot=a`);
    await page.evaluate(() => {
      window.location.hash = "v=1&component=idg-card&prop.heading=B&slot=b";
    });
    const text = page.getByRole("textbox", { name: "Default slot", exact: true });
    const heading = page.getByRole("textbox", { name: "heading", exact: true });
    await expect(text).toHaveValue("b");
    await expect(heading).toHaveValue("B");
    await text.fill("b2");
    await heading.fill("B2");
    await expect
      .poll(() => new URL(page.url()).hash)
      .toBe("#v=1&component=idg-card&prop.heading=B2&slot=b2");
  });

  test(
    "drops an edit from a component's property field, box or choice drawn before",
    TAG,
    async ({ page }) => {
      const frame = await openSandbox(page, "/sandbox/#v=1&component=idg-card&prop.heading=A");
      const heading = page.getByRole("textbox", { name: "heading", exact: true });
      const box = page.getByRole("checkbox", { name: "interactive", exact: true });
      const padding = page.getByRole("combobox", { name: "padding", exact: true });
      const chosen = await padding.inputValue();
      const options = await padding.evaluate((select) =>
        Array.from((select as HTMLSelectElement).options, (option) => option.value),
      );
      const other = [...options].reverse().find((option) => option !== chosen) ?? "";
      await expect(box).not.toBeChecked();
      for (const [control, name] of [
        [heading, "heading"],
        [box, "box"],
        [padding, "padding"],
      ] as const) {
        await control.evaluate((native, marked) => {
          ((native.getRootNode() as ShadowRoot).host as HTMLElement).dataset.drawnBefore = marked;
        }, name);
      }
      // Each control drawn before fires in the same task as the opening, before the page draws it.
      await page.evaluate(
        ([next, value]) => {
          const fire = (marked: string, type: string, detail: unknown) =>
            document
              .querySelector(`[data-drawn-before="${marked}"]`)
              ?.dispatchEvent(new CustomEvent(type, { detail }));
          history.replaceState(null, "", `#${next}`);
          window.dispatchEvent(new HashChangeEvent("hashchange"));
          fire("heading", "idgInput", { value: "C" });
          fire("box", "idgChange", { checked: true });
          fire("padding", "idgChange", { value });
        },
        ["v=1&component=idg-card&prop.heading=B", other] as const,
      );
      await expect.poll(() => drawn(frame)).toContain('heading="B"');
      expect(await settledDrawing(frame)).toContain('heading="B"');
      expect(new URL(page.url()).hash).toBe("#v=1&component=idg-card&prop.heading=B");
      await expect(heading).toHaveValue("B");
      await expect(box).not.toBeChecked();
      await expect(padding).toHaveValue(chosen);
    },
  );

  test(
    "drops an edit from a block's property field drawn before, even where the block in its place is the same element",
    TAG,
    async ({ page }) => {
      const footer = (href: string) => json([["idg-link", { href }, "go"]]);
      await openSandbox(page, `/sandbox/#v=1&component=idg-card&content.footer=${footer("/a/")}`);
      const href = await blockControl(page, "footer", 1, "textbox", "href");
      await href.evaluate((input) => {
        ((input.getRootNode() as ShadowRoot).host as HTMLElement).dataset.drawnBefore = "href";
      });
      await openThenType(
        page,
        `v=1&component=idg-card&content.footer=${footer("/b/")}`,
        '[data-drawn-before="href"]',
        "/x/",
      );
      await expect(await blockControl(page, "footer", 1, "textbox", "href")).toHaveValue("/b/");
      expect(addressContent(page)["content.footer"]).toBe('[["idg-link",{"href":"/b/"},"go"]]');
    },
  );

  for (const [action, before, opened] of [
    ["remove", [["p", "a", ["strong", "b"]], "keep"], [["p", "kept", ["em", "too"]], "other"]],
    ["up", ["a", "b"], ["x", "y"]],
    ["down", ["a", "b"], ["x", "y"]],
  ] as const) {
    test(
      `drops a press of a block's ${action} button drawn before, even where the blocks in place are of the same kinds`,
      TAG,
      async ({ page }) => {
        const frame = await openSandbox(
          page,
          `/sandbox/#v=1&component=idg-card&content=${json(before)}`,
        );
        // The second block's Move up, the first block's other buttons.
        const position = action === "up" ? 2 : 1;
        await page.evaluate(
          ([next, selector, at]) => {
            const button = document
              .querySelectorAll('.sandbox-slot[data-slot=""] .sandbox-block')
              .item(at - 1)
              .querySelector<HTMLElement>(selector);
            history.replaceState(null, "", `#${next}`);
            window.dispatchEvent(new HashChangeEvent("hashchange"));
            button?.click();
          },
          [
            `v=1&component=idg-card&content=${json(opened)}`,
            `[data-action="${action}"]`,
            position,
          ] as const,
        );
        await expect.poll(() => addressContent(page)).toEqual({ content: JSON.stringify(opened) });
        await settledDrawing(frame);
        expect(addressContent(page)).toEqual({ content: JSON.stringify(opened) });
        await expect(slotEditor(page, "").locator(".sandbox-block")).toHaveCount(2);
      },
    );
  }

  test(
    "drops a press of the Add button drawn before, and a key typed into an empty slot's field drawn before",
    TAG,
    async ({ page }) => {
      const frame = await openSandbox(
        page,
        `/sandbox/#v=1&component=idg-card&content=${json(["a"])}`,
      );
      await page.evaluate(
        (next) => {
          const add = document.querySelector<HTMLElement>(
            '.sandbox-slot[data-slot=""] .sandbox-add idg-button',
          );
          history.replaceState(null, "", `#${next}`);
          window.dispatchEvent(new HashChangeEvent("hashchange"));
          add?.click();
        },
        `v=1&component=idg-card&content=${json(["x", "y"])}`,
      );
      await expect.poll(() => addressContent(page)).toEqual({ content: '["x","y"]' });
      await settledDrawing(frame);
      expect(addressContent(page)).toEqual({ content: '["x","y"]' });
      // The header slot is empty before and after: its field, drawn before, adds no block.
      await openSandbox(page, "/sandbox/#v=1&component=idg-card&prop.heading=A");
      await page.getByRole("textbox", { name: "Header slot", exact: true }).evaluate((input) => {
        ((input.getRootNode() as ShadowRoot).host as HTMLElement).dataset.drawnBefore = "header";
      });
      await openThenType(
        page,
        "v=1&component=idg-card&prop.heading=B",
        '[data-drawn-before="header"]',
        "z",
      );
      await expect
        .poll(() => new URL(page.url()).hash)
        .toBe("#v=1&component=idg-card&prop.heading=B");
      await settledDrawing(frame);
      expect(new URL(page.url()).hash).toBe("#v=1&component=idg-card&prop.heading=B");
      await expect(page.getByRole("textbox", { name: "Header slot", exact: true })).toHaveValue("");
    },
  );

  test(
    "keeps a block's properties open across an opening only where the same element is in its place",
    TAG,
    async ({ page }) => {
      const footer = (tag: string, label: string) => json([[tag, label]]);
      const open = (next: string) =>
        page.evaluate((hash) => {
          window.location.hash = hash;
        }, `v=1&component=idg-card&content.footer=${next}`);
      const field = page.getByRole("textbox", { name: "Footer slot", exact: true });
      const details = block(page, "footer", 1).locator("details");
      await openSandbox(
        page,
        `/sandbox/#v=1&component=idg-card&content.footer=${footer("idg-button", "One")}`,
      );
      await blockControl(page, "footer", 1, "combobox", "variant");
      await open(footer("idg-button", "Two"));
      await expect(field).toHaveValue("Two");
      await expect(details).toHaveAttribute("open", "");
      // Another element in its place: its properties start folded away.
      await open(footer("idg-link", "Three"));
      await expect(field).toHaveValue("Three");
      await expect(block(page, "footer", 1).locator("summary")).toContainText("idg-link");
      await expect(details).not.toHaveAttribute("open", "");
    },
  );

  test(
    "drops an edit from a text field drawn before whose block is now an element with text of its own",
    TAG,
    async ({ page }) => {
      const strong = [["strong", "z"]];
      const frame = await openSandbox(
        page,
        `/sandbox/#v=1&component=idg-card&content=${json(["a"])}`,
      );
      await openThenType(page, `v=1&component=idg-card&content=${json(strong)}`, FIRST_TEXT, "a2");
      await expect.poll(() => drawn(frame)).toContain("<strong>z</strong>");
      expect(await settledDrawing(frame)).toContain("<strong>z</strong>");
      expect(addressContent(page)).toEqual({ content: JSON.stringify(strong) });
      await expect(page.getByRole("textbox", { name: "Default slot", exact: true })).toHaveValue(
        "z",
      );
    },
  );

  test(
    "drops an edit from a text field drawn before whose block is now an element without text",
    TAG,
    async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      const frame = await openSandbox(
        page,
        `/sandbox/#v=1&component=idg-card&content=${json(["a"])}`,
      );
      await openThenType(
        page,
        `v=1&component=idg-card&content=${json([["br"]])}`,
        FIRST_TEXT,
        "a2",
      );
      await expect.poll(() => drawn(frame)).toContain("<br>");
      expect(await settledDrawing(frame)).toContain("<br>");
      expect(addressContent(page).content).toBe('[["br"]]');
      expect(errors).toEqual([]);
    },
  );

  test(
    "drops an edit from a text field drawn before whose block now holds more than text, and keeps that content",
    TAG,
    async ({ page }) => {
      const nested = [["p", "x", ["strong", "y"]]];
      const frame = await openSandbox(
        page,
        `/sandbox/#v=1&component=idg-card&content=${json(["a"])}`,
      );
      await openThenType(page, `v=1&component=idg-card&content=${json(nested)}`, FIRST_TEXT, "a2");
      await expect.poll(() => drawn(frame)).toContain("<strong>y</strong>");
      expect(await settledDrawing(frame)).toContain("<p>x<strong>y</strong></p>");
      expect(addressContent(page).content).toBe(JSON.stringify(nested));
    },
  );

  test(
    "drops an edit from a property drawn before whose block is now another element",
    TAG,
    async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await openSandbox(
        page,
        `/sandbox/#v=1&component=idg-card&content.footer=${json([["idg-link", "go"]])}`,
      );
      const href = await blockControl(page, "footer", 1, "textbox", "href");
      await href.evaluate((input) => {
        ((input.getRootNode() as ShadowRoot).host as HTMLElement).dataset.drawnBefore = "href";
      });
      await openThenType(
        page,
        `v=1&component=idg-card&content.footer=${json([["idg-button", "go"]])}`,
        '[data-drawn-before="href"]',
        "/x/",
      );
      await expect.poll(() => addressContent(page)["content.footer"]).toBe('[["idg-button","go"]]');
      await expect(block(page, "footer", 1).locator("summary")).toContainText("idg-button");
      expect(addressContent(page)["content.footer"]).toBe('[["idg-button","go"]]');
      expect(errors).toEqual([]);
    },
  );
});

test.describe("the sandbox's slot content as untrusted data", () => {
  /** Settings of an address, each a slot's content no editor takes. */
  const HOSTILE: readonly [string, string][] = [
    ["content.header", '[["script","alert(1)"]]'],
    ["content.header", '[["img",{"src":"x","onerror":"alert(1)"}]]'],
    ["content.header", '[["span",{"onclick":"alert(1)"},"x"]]'],
    ["content.header", '[["span",{"style":"position:fixed;inset:0"},"x"]]'],
    ["content.header", '[["span",{"slot":"media"},"x"]]'],
    ["content.header", '[["span",{"class":"x","id":"y"},"x"]]'],
    ["content.header", '[["iframe",{"srcdoc":"<script>alert(1)</script>"}]]'],
    ["content.header", '[["idg-link",{"href":"javascript:alert(1)"},"x"]]'],
    ["content.header", '[["idg-link",{"href":"data:text/html,<script>alert(1)</script>"},"x"]]'],
    ["content.header", '[["idg-link",{"href":"//evil.example/"},"x"]]'],
    ["content.header", '[["blink","x"]]'],
    ["content.header", '[["svg",["script","alert(1)"]]]'],
    ["content.header", `[${'["strong",'.repeat(40)}"deep"${"]".repeat(40)}]`],
    ["content.header", JSON.stringify(["x".repeat(CONTENT_LIMITS.text + 1)])],
    ["content.header", "<img src=x onerror=alert(1)>"],
    ["content.media", '["x"]'],
    ["content.nope", '["x"]'],
  ];

  test(
    "reads a hostile address's slot content as data, draws none of it, and says how much it left out",
    TAG,
    async ({ page }) => {
      let dialogs = 0;
      page.on("dialog", (dialog) => {
        dialogs += 1;
        void dialog.dismiss();
      });
      for (const [key, value] of HOSTILE) {
        const fragment = new URLSearchParams([
          ["v", "1"],
          ["component", "idg-card"],
          ["content.footer", '[["idg-button","Kept"]]'],
          [key, value],
        ]).toString();
        const frame = await openSandbox(page, `/sandbox/#${fragment}`);
        await expect
          .poll(() => drawn(frame), { message: value })
          .toBe(
            '<idg-card variant="plain" padding="md"><idg-button slot="footer" variant="primary" size="md">Kept</idg-button></idg-card>',
          );
        await expect(page.locator(".sandbox-address-note")).toHaveText(
          "1 setting in the address could not be used and was left out.",
        );
        expect(
          await frame.evaluate(
            () =>
              Array.from(
                document.querySelectorAll("script, img, iframe, svg, blink, [onclick], [style]"),
              ).filter((element) => element.closest(".sandbox-frame-root") !== null).length,
          ),
        ).toBe(0);
      }
      expect(dialogs).toBe(0);
    },
  );

  test(
    "ignores hostile messages to the frame that carry trees, and draws a valid one's text as text",
    TAG,
    async ({ page }) => {
      let dialogs = 0;
      page.on("dialog", (dialog) => {
        dialogs += 1;
        void dialog.dismiss();
      });
      const frame = await openSandbox(page, "/sandbox/#component=idg-card");
      const before = await settledDrawing(frame);
      const render = (slots: unknown, version = SANDBOX_PROTOCOL_VERSION) => ({
        protocol: SANDBOX_PROTOCOL,
        version,
        type: "render",
        draw: 1,
        fresh: false,
        variation: {},
        preview: { tag: "idg-card", props: {}, slots },
      });
      const element = (
        tag: string,
        props: Record<string, unknown> = {},
        ...children: unknown[]
      ) => ({
        tag,
        props,
        children,
      });
      let deep: unknown = "deep";
      for (let level = 0; level < 40; level += 1) deep = element("strong", {}, deep);
      const hostile = [
        render({ "": [element("script", {}, "alert(1)")] }),
        render({ "": [element("img", { src: "x", onerror: "alert(1)" })] }),
        render({ "": [element("span", { onclick: "alert(1)" }, "x")] }),
        render({ "": [element("span", { style: "position:fixed" }, "x")] }),
        render({ "": [element("span", { slot: "media" }, "x")] }),
        render({ "": [element("span", { is: "x-y" }, "x")] }),
        render({ "": [element("p", { id: "x", class: "y" }, "x")] }),
        render({ "": [element("iframe", { srcdoc: "<script>alert(1)</script>" })] }),
        render({ "": [element("idg-link", { href: "javascript:alert(1)" }, "x")] }),
        render({
          "": [element("idg-link", { href: "data:text/html,<script>alert(1)</script>" }, "x")],
        }),
        render({ "": [element("blink", {}, "x")] }),
        render({ "": [deep] }),
        render({ "": ["x".repeat(2_000_000)] }),
        render({ "": Array.from({ length: 100_000 }, () => "x") }),
        render({ media: ["x"] }),
        render({ "": "<img src=x onerror=alert(1)>" }),
        render({ "": [{ ...element("strong", {}, "x"), html: "<b>x</b>" }] }),
        render({ "": ["Old"] }, 1),
        {
          ...render({}),
          preview: { tag: "idg-card", props: {}, slot: "<img src=x onerror=alert(1)>" },
        },
      ];
      await page.evaluate((messages) => {
        const target = document.querySelector("iframe")?.contentWindow;
        for (const message of messages) target?.postMessage(message, "*");
      }, hostile);
      await page.waitForTimeout(300);
      await expect.poll(() => drawn(frame)).toBe(before);
      // Markup in a valid tree is text.
      await page.evaluate(
        (message) => {
          document.querySelector("iframe")?.contentWindow?.postMessage(message, "*");
        },
        render({
          "": ["<img src=x onerror=alert(1)>", element("strong", {}, "<script>alert(1)</script>")],
        }),
      );
      await expect
        .poll(() => drawn(frame))
        .toBe(
          '<idg-card variant="plain" padding="md">&lt;img src=x onerror=alert(1)&gt;<strong>&lt;script&gt;alert(1)&lt;/script&gt;</strong></idg-card>',
        );
      // The one script without an address is the page's own import map, in its head, which holds
      // no code; no picture is drawn anywhere, and nothing that could run is drawn in the preview.
      expect(
        await frame.evaluate(() => ({
          inline: Array.from(document.querySelectorAll("script:not([src])"), (script) =>
            [script.parentElement?.localName, script.getAttribute("type")].join(" "),
          ),
          pictures: document.querySelectorAll("img").length,
          drawn: Array.from(
            document.querySelectorAll(
              "script, img, iframe, svg, blink, [onclick], [onerror], [style]",
            ),
          ).filter((element) => element.closest(".sandbox-frame-root") !== null).length,
        })),
      ).toEqual({ inline: ["head importmap"], pictures: 0, drawn: 0 });
      expect(dialogs).toBe(0);
    },
  );
});

test.describe("the sandbox's slot editor in every layout", () => {
  /** A card with a block of each kind in its slots, so every part of the editor is drawn. */
  const FULL = `/sandbox/#v=1&component=idg-card&prop.heading=Plans&${new URLSearchParams([
    ["content", '["Pick one",["strong","today"],["ul",["li","Monthly"],["li","Yearly"]]]'],
    [
      "content.footer",
      '[["idg-button",{"variant":"ghost"},"Buy"],["idg-link",{"href":"/a/"},"Compare"]]',
    ],
    ["content.header", '[["idg-badge",{"variant":"success"},"New"],["p",["em","Nested"]]]'],
  ]).toString()}`;

  for (const [index, layout] of LAYOUTS.entries()) {
    for (const scheme of ["light", "dark"] as const) {
      test(`passes axe with every kind of block in ${layout}, ${scheme}`, TAG, async ({ page }) => {
        test.setTimeout(60_000);
        await openSandbox(page, FULL.replace("#", `?idg-layout=${layout}&idg-scheme=${scheme}#`));
        for (const details of await page.locator(".sandbox-block-props").all()) {
          await details.locator("summary").click();
        }
        await measured(page);
        await expectNoAxeViolations(page);
      });

      test(
        `fits at 320px with every kind of block, and with its text at 200%, in ${layout}, ${scheme}: no sideways scroll, nothing cut or spilled, no controls over each other`,
        TAG,
        async ({ page }) => {
          test.setTimeout(90_000);
          // A design of its own for each layout, so the sweep meets each design once.
          const design = DESIGNS[index % DESIGNS.length];
          await page.setViewportSize({ width: 320, height: 900 });
          await page.goto(
            FULL.replace(
              "#",
              `?idg-layout=${layout}&idg-scheme=${scheme}&idg-design=${design ?? "flat"}#`,
            ),
          );
          await hydrated(page, "site-sandbox-page");
          await expect(page.locator(".sandbox-stage")).toHaveClass(/is-shown/);
          for (const details of await page.locator(".sandbox-block-props").all()) {
            await details.locator("summary").click();
          }
          const problems: string[] = [];
          for (const size of ["100%", "200%"]) {
            await page.evaluate((fontSize) => {
              document.documentElement.style.fontSize = fontSize;
            }, size);
            await fitSettled(page);
            const enlarged = size !== "100%";
            // As in the sandbox's own sweep (sandbox-fit.browser.ts): with the text enlarged only
            // what the sandbox draws is held, and its words break where a phone's line cannot hold
            // them.
            if (!enlarged) {
              const sideways = await sidewaysScroll(page);
              if (sideways > 0) problems.push(`${size}: scrolls ${String(sideways)}px sideways`);
            }
            const { brokenWords, cut, spilled, overlapping } = await misfitsOf(
              page,
              enlarged ? ".sandbox-slot" : ".sandbox",
            );
            if (!enlarged)
              for (const word of brokenWords) problems.push(`${size}: "${word}" broken`);
            for (const what of cut) problems.push(`${size}: ${what} cut`);
            for (const what of spilled) problems.push(`${size}: ${what} spilled`);
            for (const pair of overlapping) problems.push(`${size}: ${pair} overlap`);
          }
          expect(problems).toEqual([]);
        },
      );
    }
  }
});
